import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, createTwoRoomCryptFixture, type AstrolabeDocument, type DocNode } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget, rdbBlockToJson, type CompileResult } from '@astrolabe/targets';
import { rdbBlockFromJson } from '../src/classic/dfuJson.ts';
import { gateEmittedBlocks } from '../src/project/classicEmit.ts';

const decoder = new TextDecoder();
const targets = [['dfu', dfuTarget], ['bunnyfall', bunnyfallTarget]] as const;

function addNode(doc: AstrolabeDocument, node: DocNode): void {
  doc.nodes[node.id] = node;
  if (node.parentId) (doc.children[node.parentId] ??= []).push(node.id);
  else doc.rootOrder.push(node.id);
}

function node(id: string, parentId: string | null, t: [number, number, number], components: DocNode['components'], r: [number, number, number] = [0, 0, 0]): DocNode {
  return { id, parentId, name: id, kind: 'pin', t, r, s: [1, 1, 1], components };
}

function json(res: CompileResult, path: string): any {
  const f = res.files.find((x) => x.path === path);
  expect(f, `missing ${path}`).toBeDefined();
  return JSON.parse(decoder.decode(f!.bytes));
}

function rdbFiles(res: CompileResult): string[] {
  return res.files.map((f) => f.path).filter((p) => /^WorldData\/[^/]+\.RDB\.json$/.test(p));
}

function classicDoc(): AstrolabeDocument {
  const doc = createBlankDungeonDocument({ title: 'Classic Lane' });
  const cell = (id: string, name: string, x: number): DocNode => node(id, null, [x * 51.2, 0, 0], [
    { kind: 'gridCell', x, z: 0, isStartingBlock: x === 0, blockName: name, waterLevel: 10000, castleBlock: false },
  ]);
  for (const [i, n] of ['N0000004.RDB', 'N0000005.RDB', 'B0000007.RDB'].entries()) addNode(doc, cell(`cell${i}`, n, i));
  return doc;
}

describe('C-P0-06 fractional rotations and flat fields', () => {
  for (const [name, target] of targets) {
    it(`${name}: emitted RDB JSON parses through rdbBlockFromJson`, async () => {
      const doc = createBlankDungeonDocument({ title: 'Fractions' });
      addNode(doc, node('arch', null, [3, 0, 3], [{ kind: 'archRef', modelId: 41100, description: 'WAL' }], [0, 1.5, 0]));
      addNode(doc, node('flat', null, [5, 0, 5], [{ kind: 'flat', textureArchive: 199, textureRecord: 10, flags: 70000.5 }]));
      const res = await target.compile(doc);
      const files = rdbFiles(res);
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) expect(() => rdbBlockFromJson(json(res, f)), f).not.toThrow();
      expect(res.summary.zeroSilentDrops).toBe(true);
    });
  }

  it('gate reports an unparseable block and clears zeroSilentDrops', () => {
    const bad = rdbBlockToJson({ width: 1, height: 1, modelRefs: [], roots: [{ offset: 0, objects: [{ position: 0, index: 0, x: 0, y: 0, z: 0, type: 'Flat', flat: { position: 0, textureArchive: 199, textureRecord: 10, flags: 1, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, nextObjectOffset: -1, action: 0 } }] }] }, 'N0000004.RDB');
    (bad.RdbBlock.ObjectRootList[0]!.RdbObjects![0]!.Resources.FlatResource as any).Flags = 1.5;
    const files = [{ path: 'WorldData/N0000004.RDB.json', bytes: new TextEncoder().encode(JSON.stringify(bad)), mediaType: 'application/json' }];
    const diagnostics: any[] = [];
    expect(gateEmittedBlocks(files as any, new Set(['N0000004.RDB']), diagnostics)).toBe(false);
    expect(diagnostics.some((d) => d.code === 'RDB_ROUNDTRIP_FAILED' && d.severity === 'error')).toBe(true);
  });
});

describe('C-P0-07 and C-P1-32 cell routing', () => {
  it('bunnyfall: a prim inside a classic room lands in that room, not an unreferenced block', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, node('extra-prim', 'room-a-entry', [10, 1, 10], [{ kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 74, textureRecord: 1 }]));
    const res = await bunnyfallTarget.compile(doc);
    const entry = res.ledger.find((l) => l.nodeId === 'extra-prim')!;
    expect(entry.outputPaths.some((p) => p.includes('NBF00001'))).toBe(false);
    expect(entry.outputPaths.some((p) => p.startsWith('WorldDataPatches/'))).toBe(true);
  });

  for (const [name, target] of targets) {
    it(`${name}: a root object outside every editable cell is diagnosed and not emitted into a dead block`, async () => {
      const doc = createTwoRoomCryptFixture();
      addNode(doc, node('far-arch', null, [400, 0, 400], [{ kind: 'archRef', modelId: 41100, description: 'WAL' }]));
      const res = await target.compile(doc);
      const entry = res.ledger.find((l) => l.nodeId === 'far-arch')!;
      expect(entry.disposition).toBe('unsupported');
      expect(res.diagnostics.some((d) => d.nodeId === 'far-arch' && d.code === 'OBJECT_OUTSIDE_CELLS')).toBe(true);
      expect(entry.outputPaths).toEqual([]);
      expect(res.files.some((f) => /unplaced/.test(f.path))).toBe(false);
    });
  }

  it('dfu: a root object inside a cell footprint routes into that cell', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, node('inside-arch', null, [10, 0, 10], [{ kind: 'archRef', modelId: 41100, description: 'WAL' }]));
    const res = await dfuTarget.compile(doc);
    const entry = res.ledger.find((l) => l.nodeId === 'inside-arch')!;
    expect(entry.disposition).toBe('native');
    expect(entry.outputPaths.join()).not.toMatch(/NDFU0001/);
  });
});

describe('C-P1-31 classic block names without snapshots', () => {
  it('dfu keeps classic cell names and bunnyfall agrees', async () => {
    const dfu = await dfuTarget.compile(classicDoc());
    const bf = await bunnyfallTarget.compile(classicDoc());
    const names = (res: CompileResult) => {
      const loc = res.files.find((f) => /^WorldData\/locationnew-/.test(f.path))!;
      return (JSON.parse(decoder.decode(loc.bytes)).Dungeon.Blocks as Array<{ BlockName: string }>).map((b) => b.BlockName);
    };
    expect(names(dfu)).toEqual(['N0000004.RDB', 'N0000005.RDB', 'B0000007.RDB']);
    expect(names(bf)).toEqual(names(dfu));
    const cellLedger = dfu.ledger.filter((l) => l.componentKind === 'gridCell');
    expect(cellLedger.map((l) => l.reason).join()).not.toContain('NDFU0001');
  });
});

describe('C-P1-08 quaternion is authoritative', () => {
  for (const [name, target] of targets) {
    it(`${name}: q wins over stale r`, async () => {
      const doc = createBlankDungeonDocument({ title: 'Quat' });
      const n = node('qarch', null, [3, 0, 3], [{ kind: 'archRef', modelId: 41100, description: 'WAL' }], [0, 0, 0]);
      const half = Math.SQRT1_2;
      n.q = [0, half, 0, half];
      addNode(doc, n);
      const res = await target.compile(doc);
      const f = rdbFiles(res)[0]!;
      const obj = json(res, f).RdbBlock.ObjectRootList[0].RdbObjects.find((o: any) => o.Type === 'Model');
      expect(Math.abs(obj.Resources.ModelResource.YRotation)).toBe(512);
    });
  }
});

describe('C-P2-17 and C-P2-18 location ids and ledger sidecar rows', () => {
  it('bunnyfall falls back to stage.idRange', async () => {
    const a = createTwoRoomCryptFixture();
    const b = createTwoRoomCryptFixture();
    b.stage.idRange = 1;
    const ra = await bunnyfallTarget.compile(a);
    const rb = await bunnyfallTarget.compile(b);
    const loc = (r: CompileResult) => r.files.find((f) => /^WorldData\/locationnew-/.test(f.path))!.path;
    expect(loc(rb)).not.toBe(loc(ra));
  });

  it('dungeon numbers keep MapId a valid int32', async () => {
    const doc = createTwoRoomCryptFixture();
    doc.stage.dungeonNumber = 148;
    for (const [, target] of targets) {
      const res = await target.compile(doc);
      const loc = res.files.find((f) => /^WorldData\/locationnew-/.test(f.path))!;
      expect(JSON.parse(decoder.decode(loc.bytes)).MapTableData.MapId).toBeLessThanOrEqual(2147483647);
      expect(res.diagnostics.some((d) => d.code === 'DUNGEON_NUMBER_OUT_OF_RANGE')).toBe(true);
    }
  });

  it('dungeonOnly encounter row cites the sidecar only when emitted', async () => {
    const doc = createBlankDungeonDocument({ title: 'Plain', authoringMode: 'dungeonOnly' });
    addNode(doc, node('enc', null, [3, 0, 3], [{ kind: 'encounter', enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 2 }]));
    const res = await bunnyfallTarget.compile(doc);
    const emitted = res.files.some((f) => f.path === 'Astrolabe/dungeon-runtime.json');
    const cited = res.ledger.find((l) => l.nodeId === 'enc')!.outputPaths.includes('Astrolabe/dungeon-runtime.json');
    expect(cited).toBe(emitted);
  });
});
