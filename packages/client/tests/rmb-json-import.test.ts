// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { defaultStageEnvironment, resolvePayloadBlobs, serializeClipboardSubtrees, stageAssetKinds, withPayloadBlobs, type ClassicBsa, type DocNode, type RmbBlockData } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';
import { parseWorldDataRmbJson, readRmbJson, rmbSourceFromAsset } from '@astrolabe/spatial';
import { buildStageGroundChunks } from '../src/studio/render/rmbMeshBuilder.ts';
import { studio as documentStudio } from './support/documentStudio.ts';
import { harness } from './support/classicStageHarness.ts';

const half = (h: object = {}) => ({ Header: {}, Block3dObjectRecords: [], BlockFlatObjectRecords: [], BlockSection3Records: [], BlockPeopleRecords: [], BlockDoorRecords: [], ...h });
const rmbJson = (name = 'MYTOWN01.RMB') => ({
  Name: name,
  RmbBlock: {
    FldHeader: {
      BuildingDataList: [{ NameSeed: 3, FactionId: 0, Sector: 0, LocationId: 1, BuildingType: 'Tavern', Quality: 5 }],
      GroundData: {
        Header: [0, 0, 0, 0, 0, 0, 0, 0],
        GroundTiles: Array.from({ length: 256 }, (_v, i) => ({ TileBitfield: 0, TextureRecord: i === 17 ? 9 : 5, IsRotated: false, IsFlipped: false })),
        GroundScenery: Array.from({ length: 256 }, () => ({ TextureRecord: -1 })),
      },
    },
    SubRecords: [{
      XPos: 400, ZPos: 800, YRotation: 0,
      Exterior: half({ Block3dObjectRecords: [{ ModelId: '730', ModelIdNum: 730, XPos: 0, YPos: 0, ZPos: 0, YRotation: 0 }] }),
      Interior: half({ BlockPeopleRecords: [{ XPos: 1, YPos: 2, ZPos: 3, TextureArchive: 183, TextureRecord: 3, FactionID: 853, Flags: 1 }] }),
    }],
    Misc3dObjectRecords: [], MiscFlatObjectRecords: [],
  },
});

describe('imported .RMB.json blocks', () => {
  it('read ground tiles in file order, building types by name, and row lists as flat lists', () => {
    const { rmb } = parseWorldDataRmbJson(rmbJson());
    expect(rmb.fldHeader.groundData.groundTiles[1]![1]!.textureRecord).toBe(9);
    expect(rmb.fldHeader.groundData.groundTiles[1]![2]!.textureRecord).toBe(5);
    expect(rmb.fldHeader.buildingDataList[0]).toMatchObject({ buildingType: 15, nameSeed: 3, quality: 5 });
    const rows = rmbJson();
    const flatTiles = rows.RmbBlock.FldHeader.GroundData.GroundTiles;
    const columns = Array.from({ length: 16 }, (_x, x) => Array.from({ length: 16 }, (_y, y) => flatTiles[y * 16 + x]));
    Object.assign(rows.RmbBlock.FldHeader.GroundData, { GroundTiles: columns });
    expect(readRmbJson(rows, 'x').hash).toBe(readRmbJson(rmbJson(), 'x').hash);
  });

  it('keep the whole block in the project when opened from the studio', () => {
    const { host, docs, toasts } = documentStudio();
    docs.importWorldDataJson(rmbJson(), 'MYTOWN01.RMB.json', 'new');
    const stage = host.store.currentStage;
    expect(stage.kind).toBe('classic_exterior');
    const [hash] = stageAssetKinds(stage).keys();
    expect(rmbSourceFromAsset(hash, (h) => host.store.blobs.get(h))?.rmb.subRecords).toHaveLength(1);
    expect(toasts.join(' ')).toMatch(/interiors, people, and ground/);
    host.renderer.focusOnNode = () => {};
    docs.importWorldDataJson(rmbJson('OTHER01.RMB'), 'OTHER01.RMB.json', 'insert');
    expect([...stageAssetKinds(host.store.currentStage).values()]).toEqual(['rmb', 'rmb']);
    expect([...stageAssetKinds(host.store.currentStage).keys()].every((h) => host.store.blobs.has(h))).toBe(true);
  });

  it('open a building interior without game files, in the studio and through the tools', async () => {
    const { store, controller } = harness(null as unknown as ClassicBsa);
    const engine = new AstrolabeAgentEngine();
    const made = (await engine.callTool('import_worlddata_json', { json: `\uFEFF${JSON.stringify(rmbJson())}`, filename: 'MYTOWN01.RMB.json', mode: 'new' })) as Record<string, unknown>;
    expect(made).toMatchObject({ ok: true, kind: 'rmb' });
    expect(made.warning).toBeUndefined();

    store.blobs.replaceFromRecord(engine.projectStore.blobs.toRecord());
    store.replaceProject(engine.projectStore.snapshot, 'Open');
    const house = Object.values(store.currentStage.nodes).find((n) => n.meta?.buildingIndex === 0)!;
    expect(controller.openOrCreateBuildingInterior(house.id)).toBe(true);
    expect(await engine.callTool('open_building_interior', { buildingIndex: 0 })).toMatchObject({ ok: true });
    for (const stage of [store.currentStage, engine.projectStore.currentStage]) {
      expect(stage.kind).toBe('classic_rmb_interior');
      expect(Object.values(stage.nodes).some((n) => n.components.some((c) => c.kind === 'flat' && c.textureArchive === 183))).toBe(true);
    }
  });

  it('draw their own ground, not that of a classic block with the same name', () => {
    const { host, docs } = documentStudio();
    docs.importWorldDataJson(rmbJson(), 'MYTOWN01.RMB.json', 'new');
    const asked: Array<string | undefined> = [];
    const read = (_name: string, key?: string): RmbBlockData | null => {
      asked.push(key);
      return rmbSourceFromAsset(key, (h) => host.store.blobs.get(h))?.rmb ?? null;
    };
    const { chunks } = buildStageGroundChunks(host.store.activeDoc, defaultStageEnvironment('classic_exterior'), read);
    expect(asked[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(chunks.map((c) => c.record).sort()).toEqual([5, 9]);
  });

  it('carry the block along when copied into another project', () => {
    const { host, docs } = documentStudio();
    docs.importWorldDataJson(rmbJson(), 'MYTOWN01.RMB.json', 'new');
    const stage = host.store.currentStage;
    const house = (Object.values(stage.nodes) as DocNode[]).find((n) => n.meta?.buildingIndex === 0)!;
    const payload = withPayloadBlobs(serializeClipboardSubtrees(host.store.activeDoc, [house.id], stage.id), host.store.blobs);
    const [hash] = stageAssetKinds(stage).keys();
    expect(resolvePayloadBlobs(payload.nodes, payload.blobs, { get: () => undefined }).map(([h]) => h)).toEqual([hash]);
  });
});
