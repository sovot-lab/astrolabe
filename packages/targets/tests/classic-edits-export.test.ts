import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ClassicBsa, ProjectStore, buildRoomFromRdbSnapshot, cloneClipboardIntoStage, createBlankDungeonDocument, createDocumentFromClassicBlock, serializeClipboardSubtrees,
  type AstrolabeDocument, type ClassicObjectSnapshot, type DocComponent, type DocNode,
} from '@astrolabe/core';
import { buildInsertNodesFromWorldDataJson, createDocumentFromWorldDataJson } from '@astrolabe/spatial';
import { bunnyfallTarget, dfuTarget, rdbBlockToJson, snapshotToRdbBlockData, type CompileResult } from '@astrolabe/targets';
import { BLOCKS_BSA_PATH, HAS_BLOCKS_BSA } from './localFixtures.ts';

const NAME = 'N0000004.RDB';
const targets = [['dfu', dfuTarget], ['bunnyfall', bunnyfallTarget]] as const;
type Obj = ClassicObjectSnapshot['roots'][number]['objects'][number];

const model = (position: number, x: number, over: Partial<NonNullable<Obj['model']>> = {}): Obj => ({
  position, index: 0, x, y: 0, z: 400, type: 'Model',
  model: { xRotation: 0, yRotation: 0, zRotation: 0, modelIndex: 0, triggerFlagStartingLock: 0, soundIndex: 0, actionOffset: 0, action: { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset: -1, flags: 0, previousObjectOffset: -1, nextObjectIndex: -1 }, ...over },
});
const flat = (position: number, x: number, record: number): Obj => ({
  position, index: 0, x, y: 0, z: 400, type: 'Flat',
  flat: { position: position + 8, textureArchive: 199, textureRecord: record, flags: 0, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, nextObjectOffset: -1, action: 0 },
});

/** Root 0: bed, lever (chained to the bed), light, start marker. Root 1: one more bed. */
function snapshot(): ClassicObjectSnapshot {
  return {
    width: 1, height: 1, modelRefs: [{ modelId: '41000', modelIdNum: 41000, description: 'BED' }, { modelId: '00000', modelIdNum: 0, description: '   ' }],
    roots: [
      { offset: 100, objects: [
        model(100, 400),
        model(200, 800, { actionOffset: 208, triggerFlagStartingLock: 2, action: { position: 208, axis: 1, duration: 20, magnitude: 40, nextObjectOffset: 100, flags: 1, previousObjectOffset: -1, nextObjectIndex: 0 } }),
        { position: 300, index: 0, x: 600, y: -80, z: 400, type: 'Light', light: { unknown1: 0, unknown2: 0, radius: 200 } },
        flat(400, 1000, 10),
      ] },
      { offset: 500, objects: [model(500, 1200)] },
    ],
  };
}

function open(): { store: ProjectStore; id: (r: number, o: number) => string } {
  const built = buildRoomFromRdbSnapshot(snapshot(), NAME, 4);
  const doc = createBlankDungeonDocument({ title: 'Edits' });
  for (const n of [built.roomNode, ...built.children]) doc.nodes[n.id] = n;
  doc.rootOrder.push(built.roomNode.id);
  doc.children[built.roomNode.id] = built.children.map((c) => c.id);
  doc.blockSnapshots = { [NAME]: built.snapshot };
  return { store: new ProjectStore(doc), id: (r, o) => `${built.roomNode.id}-r${r}-o${o}` };
}

const decode = (res: CompileResult, path: string): any => JSON.parse(new TextDecoder().decode(res.files.find((f) => f.path === path)!.bytes));
const blockFiles = (res: CompileResult): string[] => res.files.map((f) => f.path).filter((p) => /^WorldData(Patches)?\/[^/]+\.RDB(\.patch)?\.json$/.test(p));
const codes = (res: CompileResult): string[] => res.diagnostics.filter((d) => d.severity !== 'info').map((d) => d.code);
const compile = (doc: AstrolabeDocument, target = dfuTarget): Promise<CompileResult> => target.compile(doc);

async function dfuRoots(store: ProjectStore): Promise<any[][]> {
  const res = await compile(store.activeDoc);
  const [file] = blockFiles(res);
  expect(file, 'no edited block was exported').toBeDefined();
  return decode(res, file!).RdbBlock.ObjectRootList.slice(0, 2).map((r: any) => r.RdbObjects);
}
const setComponents = (store: ProjectStore, id: string, fn: (c: DocComponent[]) => DocComponent[]): void => {
  store.updateNode(id, { components: fn(store.activeDoc.nodes[id]!.components) }, 'edit');
};

describe('edits to imported classic objects reach the export', () => {
  for (const [name, target] of targets) {
    it(`${name}: an untouched block is not exported again`, async () => {
      const res = await compile(open().store.activeDoc, target);
      expect(blockFiles(res)).toEqual([]);
      expect(codes(res)).toEqual([]);
    });

    const edits: Array<[string, (s: ProjectStore, id: (r: number, o: number) => string) => void]> = [
      ['delete', (s, id) => void s.deleteNodes([id(0, 0)])],
      ['duplicate', (s, id) => void s.duplicateNode(id(0, 0))],
      ['move without a pin change', (s, id) => s.updateNode(id(0, 0), { t: [13, 0, 10] }, 'move')],
      ['rotate', (s, id) => s.updateNode(id(0, 0), { r: [0, 512, 0] }, 'rotate')],
      ['light radius', (s, id) => setComponents(s, id(0, 2), (cs) => cs.map((c) => (c.kind === 'light' ? { ...c, radius: 9 } : c)))],
      ['model swap', (s, id) => setComponents(s, id(0, 0), (cs) => cs.map((c) => (c.kind === 'archRef' ? { ...c, modelId: 41001 } : c)))],
      ['removed action link', (s, id) => setComponents(s, id(0, 1), (cs) => cs.filter((c) => c.kind !== 'actionLink'))],
      ['added encounter', (s, id) => setComponents(s, id(0, 0), (cs) => [...cs, { kind: 'encounter', enemyId: 15, enemyName: 'Skeleton', count: 1 } as DocComponent])],
    ];
    for (const [label, edit] of edits) {
      it(`${name}: ${label} exports a changed block`, async () => {
        const { store, id } = open();
        edit(store, id);
        const res = await compile(store.activeDoc, target);
        expect(blockFiles(res)).toHaveLength(1);
        expect(res.summary.zeroSilentDrops).toBe(true);
      });
    }
  }

  it('a deleted object leaves the dungeon, and a deleted start marker stops being a marker', async () => {
    const { store, id } = open();
    store.deleteNodes([id(0, 0), id(0, 3)]);
    const [root] = await dfuRoots(store);
    expect(root![0].YPos).toBe(-32000);
    expect(root![3].Resources.FlatResource.TextureRecord).not.toBe(10);
    expect(root![1].XPos).toBe(800);
  });

  it('a moved duplicate is a second object, and the original stays in place', async () => {
    const { store, id } = open();
    const copy = store.duplicateNode(id(0, 0))!;
    store.updateNode(copy, { t: [20, 0, 10] }, 'move copy');
    const [root] = await dfuRoots(store);
    expect(root).toHaveLength(5);
    expect(root![0].XPos).toBe(400);
    expect(root![4].XPos).toBe(800);
  });

  it('a pasted object is a second object', async () => {
    const { store, id } = open();
    const payload = serializeClipboardSubtrees(store.activeDoc, [id(0, 0)], store.currentStageId);
    cloneClipboardIntoStage(store, payload, { offset: [4, 0, 0], parentId: store.activeDoc.nodes[id(0, 0)]!.parentId });
    const [root] = await dfuRoots(store);
    expect(root!.map((o) => o.XPos)).toEqual([400, 800, 600, 1000, 560]);
  });

  it('when the original is deleted, its copy takes its place', async () => {
    const { store, id } = open();
    const copy = store.duplicateNode(id(0, 0))!;
    store.deleteNodes([id(0, 0)]);
    const [root] = await dfuRoots(store);
    expect(root).toHaveLength(4);
    expect(root![0].XPos).toBe(Math.round(store.activeDoc.nodes[copy]!.t[0] * 40));
  });

  it('a duplicated room keeps one set of objects and reports that it is off the grid', async () => {
    const { store, id } = open();
    const room = store.activeDoc.nodes[id(0, 0)]!.parentId!;
    store.duplicateNode(room);
    const res = await compile(store.activeDoc);
    expect(blockFiles(res)).toEqual([]);
    expect(codes(res)).toEqual(['CLASSIC_ROOM_OFF_GRID']);
  });

  it('an object moved out of its room in the outline still belongs to its block', async () => {
    const { store, id } = open();
    store.reparentNode(id(0, 0), null);
    const res = await compile(store.activeDoc);
    expect(blockFiles(res)).toEqual([]);
    expect(codes(res)).toEqual([]);
  });

  it('a room with none of its objects keeps the whole block and says so', async () => {
    const { store, id } = open();
    store.deleteNodes([id(0, 0), id(0, 1), id(0, 2), id(0, 3), id(1, 0)]);
    const res = await compile(store.activeDoc);
    expect(blockFiles(res)).toEqual([]);
    expect(codes(res)).toEqual(['CLASSIC_BLOCK_NOT_EXPANDED']);
  });

  it('action links follow a new target in another root or a new object, and clear when removed', async () => {
    const retarget = async (pick: (s: ProjectStore, id: (r: number, o: number) => string) => string | null): Promise<any[][]> => {
      const { store, id } = open();
      const targetNodeId = pick(store, id);
      setComponents(store, id(0, 1), (cs) => (targetNodeId ? cs.map((c) => (c.kind === 'actionLink' ? { ...c, targetNodeId } : c)) : cs.filter((c) => c.kind !== 'actionLink')));
      return dfuRoots(store);
    };
    const action = (roots: any[][]): any => roots[0]![1].Resources.ModelResource.ActionResource;
    const other = await retarget((_s, id) => id(1, 0));
    expect(action(other).NextObjectOffset).toBe(other[1]![0].Position);
    const added = await retarget((s) => {
      const node: DocNode = { id: 'new-door', parentId: null, name: 'New Door', kind: 'pin', t: [5, 0, 5], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 55000, description: 'DOR' }] };
      s.addNode(node);
      return node.id;
    });
    expect(action(added).NextObjectOffset).toBe(added[0]![4].Position);
    const cleared = await retarget(() => null);
    expect(action(cleared).NextObjectOffset).toBe(-1);
    expect(action(cleared).Flags).toBe(0);
  });

  it.runIf(HAS_BLOCKS_BSA)('no untouched block in BLOCKS.BSA is reported as edited', async () => {
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH)));
    const names = bsa.entries.map((e) => e.name).filter((n) => /\.RDB$/i.test(n));
    expect(names.length).toBeGreaterThan(100);
    const bad: string[] = [];
    for (const name of names) {
      const res = await compile(createDocumentFromClassicBlock(bsa, name));
      if (blockFiles(res).length > 0 || codes(res).some((c) => c.startsWith('CLASSIC_') || c.startsWith('MODEL_REF'))) bad.push(name);
    }
    expect(bad).toEqual([]);
  }, 60000);
});

describe('blocks imported from a file are always exported', () => {
  const raw = (x = 400): any => {
    const snap = snapshot();
    snap.roots[0]!.objects[0]!.x = x;
    return JSON.parse(JSON.stringify(rdbBlockToJson(snapshotToRdbBlockData(snap), NAME, 4, 0)));
  };

  for (const [name, target] of targets) {
    it(`${name}: a block opened from a file ships as a full block`, async () => {
      const res = await compile(createDocumentFromWorldDataJson(raw(), `${NAME}.json`).doc, target);
      const files = blockFiles(res);
      expect(files).toEqual([expect.stringMatching(/^WorldData\/AST[0-9A-F]{6}00001\.RDB\.json$/)]);
      expect(decode(res, files[0]!).RdbBlock.ObjectRootList[0].RdbObjects).toHaveLength(4);
      const location = res.files.find((f) => /^WorldData\/location/.test(f.path))!;
      expect(new TextDecoder().decode(location.bytes)).toMatch(/AST[0-9A-F]{6}00001\.RDB/);
    });
  }

  it('inserting a block with a name already in use keeps both blocks and earlier edits', async () => {
    const { store, id } = open();
    store.updateNode(id(0, 0), { t: [13, 0, 10] }, 'move');
    const ins = buildInsertNodesFromWorldDataJson(raw(480), `${NAME}.json`, store.activeDoc);
    if (ins.kind !== 'rdb') throw new Error('expected an RDB block');
    store.transact('Insert', (doc) => {
      for (const n of [ins.rootNode, ...ins.children]) doc.nodes[n.id] = n;
      doc.rootOrder.push(ins.rootNode.id);
      doc.children[ins.rootNode.id] = ins.children.map((c) => c.id);
      doc.blockSnapshots = { ...doc.blockSnapshots, [ins.snapshotKey]: ins.snapshot };
    });
    const res = await compile(store.activeDoc);
    const xs = blockFiles(res).map((f) => decode(res, f).RdbBlock.ObjectRootList[0].RdbObjects[0].XPos);
    expect(xs.sort()).toEqual([480, 520]);
  });

  it('a new model fits in an imported block with a short model table', async () => {
    const json = raw();
    json.RdbBlock.ModelReferenceList = json.RdbBlock.ModelReferenceList.slice(0, 1);
    const doc = createDocumentFromWorldDataJson(json, `${NAME}.json`).doc;
    const store = new ProjectStore(doc);
    store.addNode({ id: 'added', parentId: 'classic-root', name: 'Added', kind: 'pin', t: [5, 0, 5], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 41001, description: 'BED' }] });
    expect(codes(await compile(store.activeDoc))).toEqual([]);
  });
});

describe('custom rooms', () => {
  const room = (id: string, x: number, blockName: string, models: number): DocNode[] => [
    { id, parentId: null, name: id, kind: 'block', t: [x * 51.2, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'gridCell', x, z: 0, isStartingBlock: x === 0, blockName }] },
    ...Array.from({ length: models }, (_, i): DocNode => ({ id: `${id}-m${i}`, parentId: id, name: 'Chair', kind: 'pin', t: [x * 51.2 + 5 + i, 0, 5], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 41100, description: 'CHR' }] })),
  ];

  it('Bunnyfall gives each room its own block when authored names repeat', async () => {
    const store = new ProjectStore(createBlankDungeonDocument({ title: 'Rooms' }));
    for (const n of [...room('a', 0, 'NBF00001.RDB', 1), ...room('b', 1, 'NBF00001.RDB', 2), ...room('c', 2, 'NBF00002.RDB', 3)]) store.addNode(n);
    const res = await compile(store.activeDoc, bunnyfallTarget);
    expect(Object.fromEntries(blockFiles(res).map((f) => [f, decode(res, f).RdbBlock.ObjectRootList[0].RdbObjects.length]))).toEqual({
      'WorldData/NBF00001.RDB.json': 1, 'WorldData/NBF00003.RDB.json': 2, 'WorldData/NBF00002.RDB.json': 3,
    });
  });

  for (const [name, target] of targets) {
    it(`${name}: the exit door is a dungeon exit, even when a prop placed the model first`, async () => {
      const store = new ProjectStore(createBlankDungeonDocument({ title: 'Exit' }));
      store.addNode({ id: 'prop', parentId: null, name: 'Prop', kind: 'pin', t: [4, 0, 4], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 70300, description: 'DOR' }] });
      store.addNode({ id: 'exit', parentId: null, name: 'Exit', kind: 'exit', t: [6, 0, 6], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'exit', tag: 'exit' }] });
      const res = await compile(store.activeDoc, target);
      const refs = decode(res, blockFiles(res)[0]!).RdbBlock.ModelReferenceList.filter((m: any) => m.ModelIdNum === 70300);
      expect(refs.map((m: any) => m.Description)).toEqual(['EXT']);
    });

    it(`${name}: a cell saved with a room name instead of a block name still ships its room`, async () => {
      const store = new ProjectStore(createBlankDungeonDocument({ title: 'Named' }));
      for (const n of room('a', 2, 'Flooded Vault', 1)) store.addNode(n);
      const res = await compile(store.activeDoc, target);
      expect(blockFiles(res)).toHaveLength(1);
      expect(codes(res)).toEqual([]);
    });
  }
});

describe('scaled models of an imported block', () => {
  it('dfu: become separate objects, and a model with its own action keeps it', async () => {
    const { store, id } = open();
    store.updateNode(id(0, 0), { s: [2, 2, 2] }, 'edit');
    store.updateNode(id(0, 1), { s: [2, 2, 2] }, 'edit');
    const [first, second] = await dfuRoots(store);
    const flags = (o: any): number => o.Resources.ModelResource.ActionResource.Flags;
    expect(flags(first![0])).toBe(0x7f);
    expect(flags(first![1])).toBe(1);
    expect(flags(second![0])).toBe(0);
  });

  it('bunnyfall: the marker value is not written', async () => {
    const { store, id } = open();
    store.updateNode(id(0, 0), { s: [2, 2, 2] }, 'edit');
    const res = await compile(store.activeDoc, bunnyfallTarget);
    expect(res.files.some((f) => /"Flags":\s*127/.test(new TextDecoder().decode(f.bytes)))).toBe(false);
  });
});
