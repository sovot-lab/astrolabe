import { describe, expect, it } from 'vitest';
import { BlobStore, packAstrolabeProjectV4, ProjectStore, rotationFields, unpackAstrolabeProjectV4, type DocNode, type StageScene } from '@astrolabe/core';
import { applyWorldDataInsert, buildInsertNodesFromWorldDataJson, createDocumentFromWorldDataJson, createStageFromClassicRmbInterior, readRmbJson } from '@astrolabe/spatial';
import { TARGET_PROFILES } from '../src/index.ts';

const NAME = 'MYTOWN01.RMB';
const PATH = `WorldData/${NAME}.json`;
const model = (id: number, x: number, y: number, z: number, extra = {}) => ({ ModelId: String(id), ModelIdNum: id, ObjectType: 0, XPos: x, YPos: y, ZPos: z, XRotation: 0, YRotation: 0, ZRotation: 0, ...extra });
const flat = (archive: number, record: number, x: number, y: number, z: number, extra = {}) => ({ Position: 7, XPos: x, YPos: y, ZPos: z, TextureArchive: archive, TextureRecord: record, FactionID: 0, Flags: 0, ...extra });
const half = (h: object = {}) => ({
  Header: { Num3dObjectRecords: 0, NumFlatObjectRecords: 0, NumSection3Records: 0, NumPeopleRecords: 0, NumDoorRecords: 0 },
  Block3dObjectRecords: [], BlockFlatObjectRecords: [], BlockSection3Records: [], BlockPeopleRecords: [], BlockDoorRecords: [], ...h,
});

export const townJson = (name = NAME) => ({
  Position: 0, Index: 0, Name: name, Type: 'Rmb',
  RmbBlock: {
    FldHeader: {
      BuildingDataList: [
        { NameSeed: 5, FactionId: 852, Sector: 0, LocationId: 29601, BuildingType: 'House6', Quality: 18 },
        { NameSeed: 6, FactionId: 0, Sector: 0, LocationId: 29602, BuildingType: 'Tavern', Quality: 4 },
      ],
      GroundData: {
        Header: [1, 2, 3, 4, 5, 6, 7, 8],
        GroundTiles: Array.from({ length: 256 }, (_v, i) => ({ TileBitfield: i % 56, TextureRecord: i % 56, IsRotated: i % 2 === 1, IsFlipped: false })),
        GroundScenery: Array.from({ length: 256 }, (_v, i) => ({ TextureRecord: i === 35 ? 4 : -1 })),
      },
      AutoMapData: Array.from({ length: 4096 }, (_v, i) => i % 7), Name: name,
    },
    SubRecords: [
      {
        XPos: 1984, ZPos: 768, YRotation: 512,
        Exterior: half({ Block3dObjectRecords: [model(730, 100, -20, 40, { YRotation: 256 })], BlockFlatObjectRecords: [flat(199, 3, 1, 1, 1), flat(210, 1, 30, -8, 12)] }),
        Interior: half({
          Block3dObjectRecords: [model(31000, 0, 0, 0), model(41000, 50, 30, 60, { ObjectType: 3, XRotation: 100, ZRotation: 300, XScale: 1.5 })],
          BlockFlatObjectRecords: [flat(199, 8, 10, 0, 20), flat(210, 6, -30, -40, 5)],
          BlockSection3Records: [{ XPos: 1, YPos: 2, ZPos: 3 }],
          BlockPeopleRecords: [flat(183, 3, 99, -129, -364, { FactionID: 853, Flags: 1 })],
          BlockDoorRecords: [{ Position: 10187, XPos: 199, YPos: -174, ZPos: -297, YRotation: 1536, OpenRotation: 90 }],
        }),
      },
      { XPos: 500, ZPos: 3000, YRotation: 0, Exterior: half({ Block3dObjectRecords: [model(441, 0, 0, 0)] }), Interior: half() },
    ],
    Misc3dObjectRecords: [model(41205, 2000, -10, -1500, { XRotation: 40, YRotation: 900, ZRotation: 1700, YScale: 2 })],
    MiscFlatObjectRecords: [flat(504, 9, 2186, -4, -1272), flat(210, 28, 100, 0, -100)],
  },
});

function open(raw: unknown = townJson(), filename = `${NAME}.json`) {
  const built = createDocumentFromWorldDataJson(raw, filename);
  if (built.kind !== 'rmb') throw new Error('expected an RMB block');
  const store = new ProjectStore(built.project);
  store.blobs.putSyncHash(built.asset.hash, built.asset.bytes);
  return { store, asset: built.asset };
}

async function exportBlock(store: ProjectStore, target: 'dfu' | 'bunnyfall' | 'dfo' = 'dfu', stageId?: string) {
  const res = await TARGET_PROFILES[target].compile(store.snapshot, { ...(stageId ? { stageId } : {}), getBlob: (h) => store.blobs.get(h) });
  const file = res.files.filter((f) => f.path.endsWith('.RMB.json'));
  return { res, paths: file.map((f) => f.path), json: file[0] ? JSON.parse(new TextDecoder().decode(file[0].bytes)) : null };
}

const pinned = (stage: StageScene, section: string, list?: string, index = 0): DocNode =>
  Object.values(stage.nodes).find((n) => n.components.some((c) => c.kind === 'classicPin' && c.rmbPath?.section === section
    && (!list || ('list' in c.rmbPath && c.rmbPath.list === list)) && (!('recordIndex' in c.rmbPath) || c.rmbPath.recordIndex === index)))!;

function openInterior(store: ProjectStore, bi = 0) {
  const { source } = readRmbJson(townJson(), `${NAME}.json`);
  const parent = store.currentStageId;
  const built = createStageFromClassicRmbInterior(source, NAME, bi, { parentStageId: parent });
  return store.createStage({ id: built.id, name: built.name, kind: built.kind, interior: built.interior, switchTo: true, content: { nodes: built.nodes, rootOrder: built.rootOrder, children: built.children } });
}

describe('exporting an imported .RMB.json block', () => {
  it('writes an unedited block back with the same data, on every target', async () => {
    for (const target of ['dfu', 'bunnyfall', 'dfo'] as const) {
      const { store } = open();
      openInterior(store);
      const { res, paths, json } = await exportBlock(store, target);
      expect(paths).toEqual([target === 'dfo' ? `dfo/${PATH}` : PATH]);
      expect(json).toEqual(townJson());
      expect(res.diagnostics.filter((d) => /RMB/.test(d.code))).toEqual([]);
      expect(res.ledger.filter((e) => e.componentKind === 'assets')).toEqual([]);
      expect(res.summary.zeroSilentDrops).toBe(true);
    }
  });

  it('keeps the exterior out of the dungeon block', async () => {
    const { res } = await exportBlock(open().store);
    const dungeon = res.files.filter((f) => f.path.endsWith('.RDB.json')).map((f) => new TextDecoder().decode(f.bytes)).join('');
    expect(dungeon).not.toContain('41205');
    expect(res.ledger.find((e) => e.componentKind === 'rmbBlockRef')).toMatchObject({ disposition: 'native', outputPaths: [PATH] });
  });

  it('writes moved, turned, scaled, swapped, deleted, and added exterior objects', async () => {
    const { store } = open();
    const stage = store.currentStage;
    const wall = pinned(stage, 'buildingExterior', 'models');
    store.updateNode(wall.id, { t: [wall.t[0] + 2.5, wall.t[1] + 1, wall.t[2]] });
    const prop = pinned(stage, 'miscModel');
    store.updateNode(prop.id, { ...rotationFields([0, 512, 0]), s: [1, 1, 3], components: prop.components.map((c) => (c.kind === 'archRef' ? { ...c, modelId: 41206 } : c)) });
    store.deleteNode(pinned(stage, 'miscFlat', undefined, 1).id);
    const plant = pinned(stage, 'groundScenery');
    store.updateNode(plant.id, { t: [plant.t[0] + 1, plant.t[1], plant.t[2]] });
    store.addNode({ id: 'crate', parentId: stage.rootOrder[0]!, name: 'Crate', kind: 'mesh', t: [10, 0, 20], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 41800 }] });
    const { json, res } = await exportBlock(store);
    const block = json.RmbBlock;
    const base = townJson().RmbBlock;
    // The building is turned a quarter turn, so a world X move is a Z move in its own axes.
    const rec = block.SubRecords[0].Exterior.Block3dObjectRecords[0];
    expect([rec.XPos, rec.YPos, Math.abs(rec.ZPos - 40)]).toEqual([100, -60, 100]);
    expect(rec.YRotation).toBe(256);
    expect(block.SubRecords[0].Interior).toEqual(base.SubRecords[0]!.Interior);
    expect(block.Misc3dObjectRecords).toEqual([
      { ...base.Misc3dObjectRecords[0], ModelId: '41206', ModelIdNum: 41206, XRotation: 0, YRotation: 512, ZRotation: 0, YScale: 1, ZScale: 3 },
      { ModelId: '41800', ModelIdNum: 41800, ObjectType: 0, XPos: 400, YPos: -4, ZPos: 800 - 4096, XRotation: 0, YRotation: 0, ZRotation: 0 },
    ]);
    expect(block.MiscFlatObjectRecords.map((f: { TextureRecord: number }) => f.TextureRecord)).toEqual([9, 4]);
    expect(block.FldHeader.GroundData.GroundScenery.every((s: { TextureRecord: number }) => s.TextureRecord === -1)).toBe(true);
    expect(res.summary.zeroSilentDrops).toBe(true);
  });

  it('gives back the same objects when an exported block is imported again', async () => {
    const { store } = open();
    const stage = store.currentStage;
    for (const n of Object.values(stage.nodes).filter((m) => m.components.some((c) => c.kind === 'archRef'))) {
      store.updateNode(n.id, { t: [n.t[0] + 3, n.t[1] + 0.5, n.t[2] - 2], ...rotationFields([64, 320, 1900]) });
    }
    const again = open((await exportBlock(store)).json).store.currentStage;
    for (const before of Object.values(store.currentStage.nodes)) {
      const after = again.nodes[before.id]!;
      before.t.forEach((v, i) => expect(Math.abs(after.t[i]! - v)).toBeLessThan(0.03));
      const dot = (before.q ?? [0, 0, 0, 1]).reduce((sum, v, i) => sum + v * (after.q ?? [0, 0, 0, 1])[i]!, 0);
      expect(Math.abs(dot)).toBeGreaterThan(0.9999);
    }
  });

  it('writes a moved building, a deleted building, and a copied building', async () => {
    const shift = async (edit: (store: ProjectStore, houses: DocNode[]) => void) => {
      const { store } = open();
      edit(store, Object.values(store.currentStage.nodes).filter((n) => typeof n.meta?.buildingIndex === 'number'));
      return (await exportBlock(store)).json.RmbBlock;
    };
    const base = townJson().RmbBlock;
    const movedBlock = await shift((store, [house]) => store.transactStage('Move', (d) => {
      for (const id of [house!.id, ...(d.children[house!.id] ?? [])]) d.nodes[id]!.t = [d.nodes[id]!.t[0] + 5, d.nodes[id]!.t[1], d.nodes[id]!.t[2] + 2.5];
    }));
    expect(movedBlock.SubRecords[0]).toEqual({ ...base.SubRecords[0], XPos: 2184, ZPos: 668 });

    const fewer = await shift((store, [house]) => store.deleteNode(house!.id));
    expect(fewer.SubRecords).toEqual([base.SubRecords[1]]);
    expect(fewer.FldHeader.BuildingDataList).toEqual([base.FldHeader.BuildingDataList[1]]);

    const more = await shift((store, [house]) => store.transactStage('Copy', (d) => {
      const ids = [house!.id, ...(d.children[house!.id] ?? [])];
      for (const id of ids) {
        const n = structuredClone(d.nodes[id]!);
        d.nodes[`${id}-copy`] = { ...n, id: `${id}-copy`, parentId: id === house!.id ? n.parentId : `${house!.id}-copy`, t: [n.t[0] + 10, n.t[1], n.t[2]] };
      }
      d.children[`${house!.id}-copy`] = ids.slice(1).map((id) => `${id}-copy`);
      d.children[house!.parentId!]!.push(`${house!.id}-copy`);
    }));
    expect(more.SubRecords).toEqual([...base.SubRecords, { ...base.SubRecords[0], XPos: 2384 }]);
    expect(more.FldHeader.BuildingDataList[2]).toEqual(base.FldHeader.BuildingDataList[0]);
    expect(more.Misc3dObjectRecords).toHaveLength(1);
  });

  it('writes interior edits from the interior stage, whichever stage is exported', async () => {
    const { store } = open();
    const parent = store.currentStageId;
    const interior = openInterior(store);
    const prop = pinned(store.currentStage, 'buildingInterior', 'models', 1);
    store.updateNode(prop.id, { t: [prop.t[0], prop.t[1] + 1, prop.t[2]] });
    store.deleteNode(pinned(store.currentStage, 'buildingInterior', 'people').id);
    const enter = pinned(store.currentStage, 'buildingInterior', 'flats', 0);
    store.updateNode(enter.id, { t: [enter.t[0] + 1, enter.t[1], enter.t[2]] });
    store.addNode({ id: 'chair', parentId: null, name: 'Chair', kind: 'mesh', t: [1, 2, 3], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 41100 }] });
    for (const stageId of [undefined, parent, interior.id]) {
      const { json, paths } = await exportBlock(store, 'dfu', stageId);
      expect(paths).toEqual([PATH]);
      const inside = json.RmbBlock.SubRecords[0].Interior;
      // Furniture heights count up in the file, everything else counts down.
      expect(inside.Block3dObjectRecords[1]).toEqual({ ...townJson().RmbBlock.SubRecords[0]!.Interior.Block3dObjectRecords[1] as object, YPos: 70 });
      expect(inside.Block3dObjectRecords[2]).toMatchObject({ ModelIdNum: 41100, XPos: 40, YPos: -80, ZPos: 120 });
      expect(inside.BlockPeopleRecords).toEqual([]);
      expect(inside.BlockFlatObjectRecords[0]).toMatchObject({ TextureArchive: 199, TextureRecord: 8, XPos: 50 });
      expect(inside.BlockSection3Records).toHaveLength(1);
    }
  });

  it('survives save and load, and says so when the stored block is gone', async () => {
    const { store, asset } = open();
    const { project, blobs } = await unpackAstrolabeProjectV4(await packAstrolabeProjectV4(store.snapshot, store.blobs));
    expect(project.assets[asset.hash]).toMatchObject({ kind: 'rmb' });
    const reopened = new ProjectStore(project);
    reopened.blobs.replaceFromRecord(blobs instanceof BlobStore ? blobs.toRecord() : blobs);
    expect((await exportBlock(reopened)).json).toEqual(townJson());

    const { res, paths } = await exportBlock(new ProjectStore(project));
    expect(paths).toEqual([]);
    expect(res.diagnostics.map((d) => d.code)).toContain('DFU_RMB_SOURCE_MISSING');
    expect(res.ledger.find((e) => e.componentKind === 'rmbBlockRef')?.disposition).toBe('unsupported');
  });

  it('exports an inserted block and warns that the location does not place it', async () => {
    const { store } = open();
    const ins = buildInsertNodesFromWorldDataJson(townJson('OTHER01.RMB'), 'OTHER01.RMB.json', store.activeDoc);
    if (ins.kind !== 'rmb') throw new Error('expected an RMB block');
    store.blobs.putSyncHash(ins.asset.hash, ins.asset.bytes);
    store.transact('Insert', (doc) => applyWorldDataInsert(doc, ins));
    const { res, paths } = await exportBlock(store);
    expect(paths.sort()).toEqual([PATH, 'WorldData/OTHER01.RMB.json']);
    const files = Object.fromEntries(res.files.map((f) => [f.path, new TextDecoder().decode(f.bytes)]));
    expect(JSON.parse(files['WorldData/OTHER01.RMB.json']!)).toEqual(townJson('OTHER01.RMB'));
    expect(res.diagnostics.map((d) => d.code)).toContain('DFU_RMB_BLOCK_NOT_PLACED');
  });

  it('keeps objects that are only hidden in the editor, and reports them once', async () => {
    const { store } = open();
    const before = (await exportBlock(store)).json;
    store.updateNode(pinned(store.currentStage, 'miscModel').id, { visible: false });
    for (const target of ['dfu', 'bunnyfall', 'dfo'] as const) {
      const { res, json } = await exportBlock(store, target);
      expect(json).toEqual(before);
      expect(res.diagnostics.filter((d) => d.code === 'HIDDEN_OBJECTS_EXPORTED').map((d) => d.message)).toEqual([expect.stringMatching(/^1 hidden object is exported/)]);
    }
  });

  it('exports pasted interior objects outdoors, leaves hidden ones out, and warns when two placements differ', async () => {
    const { store } = open();
    const interior = createStageFromClassicRmbInterior(readRmbJson(townJson(), NAME).source, NAME, 0);
    const lamp = structuredClone(pinned(interior, 'buildingInterior', 'flats', 1));
    store.addNode({ ...lamp, id: 'pasted', parentId: store.currentStage.rootOrder[0]!, t: [5, 0, 5] });
    const tree = pinned(store.currentStage, 'miscFlat');
    store.updateNode(tree.id, { components: tree.components.map((c) => (c.kind === 'classicPin' ? { ...c, mode: 'hide' as const } : c)) });
    const ins = buildInsertNodesFromWorldDataJson(townJson(), `${NAME}.json`, store.activeDoc);
    store.transact('Insert', (doc) => applyWorldDataInsert(doc, ins));
    const { json, res, paths } = await exportBlock(store);
    expect(paths).toEqual([PATH]);
    expect(json.RmbBlock.MiscFlatObjectRecords.map((f: { TextureRecord: number }) => f.TextureRecord)).toEqual([28, 6]);
    expect(res.diagnostics.map((d) => d.code)).toContain('DFU_RMB_EDITS_DIFFER');
    expect(res.summary.zeroSilentDrops).toBe(true);
  });
});
