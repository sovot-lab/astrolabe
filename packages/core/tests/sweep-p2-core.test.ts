import { describe, expect, it } from 'vitest';
import {
  applyTerrainBrush,
  BlobStore,
  createBlankProjectV4,
  createFlatTerrainData,
  packAstrolabeProjectV4,
  projectAssetHashes,
  ProjectStore,
  readStoredArchiveZip,
  sha256Hex,
  unpackAstrolabeProjectV4,
  writeStoredArchiveZip,
  type AssetManifestEntry,
} from '@astrolabe/core';

const bytesOf = (text: string) => new TextEncoder().encode(text);

describe('archive asset pruning', () => {
  async function declared(text: string, extra: Partial<AssetManifestEntry>) {
    const data = bytesOf(text);
    const hash = await sha256Hex(data);
    return { hash, data, entry: { hash, kind: 'binary', byteLength: data.byteLength, ...extra } as AssetManifestEntry };
  }

  it('drops unreferenced terrain, mesh, and image blobs and keeps declared and referenced ones', async () => {
    const orphanLand = await declared('old land', { kind: 'land' });
    const orphanMesh = await declared('old mesh', { kind: 'poim' });
    const orphanImage = await declared('old image', { kind: 'image' });
    const music = await declared('song', { label: 'music/theme.ogg' });
    const namedImage = await declared('named picture', { kind: 'image', label: 'banner.png' });
    const sky = await declared('sky', { kind: 'image' });
    const inMeta = await declared('card art', { kind: 'image' });
    const all = [orphanLand, orphanMesh, orphanImage, music, namedImage, sky, inMeta];
    const project = createBlankProjectV4();
    project.assets = Object.fromEntries(all.map((a) => [a.hash, a.entry]));
    const stage = project.stages[project.entryStageId]!;
    stage.environment.atmosphere.customSkyTexSha = sky.hash;
    stage.metadata = { ...stage.metadata, name: `art blob:${inMeta.hash}` };
    const blobs = Object.fromEntries(all.map((a) => [a.hash, a.data]));
    const kept = [music, namedImage, sky, inMeta].map((a) => a.hash).sort();

    expect(projectAssetHashes(project)).toEqual(kept);
    const opened = await unpackAstrolabeProjectV4(await packAstrolabeProjectV4(project, BlobStore.fromRecord(blobs)));
    expect(Object.keys(opened.project.assets).sort()).toEqual(kept);
    expect(opened.blobs.keys()).toEqual(kept);
  });
});

describe('project field undo across stages', () => {
  it('leaves a newer title from another stage in place', () => {
    const store = new ProjectStore(createBlankProjectV4());
    const first = store.currentStageId;
    const second = store.createStage({ name: 'Second', kind: 'dungeon', switchTo: false }).id;
    store.setProjectMeta({ title: 'T1' });
    store.switchStage(second);
    store.setProjectMeta({ title: 'T2' });
    store.switchStage(first);
    store.undo();
    expect(store.snapshot.title).toBe('T2');
    store.redo();
    expect(store.snapshot.title).toBe('T2');
    store.undo(second);
    expect(store.snapshot.title).toBe('T1');
    store.undo(first);
    expect(store.snapshot.title).not.toBe('T1');
  });
});

describe('terrain brush limits', () => {
  it('follows the base height of the land', () => {
    for (const baseY of [200, -100]) {
      const land = createFlatTerrainData(5, 5, 2, baseY);
      const mode = baseY > 0 ? 'raise' : 'lower';
      const out = applyTerrainBrush(land, 4, 4, [0, 0], { mode, radiusM: 2, strength: 1 });
      expect(out.data.heights[12]).toBe(baseY > 0 ? 201 : -101);
    }
  });
});

describe('archive reader bounds', () => {
  it('rejects entries that share one payload', () => {
    const zip = writeStoredArchiveZip([{ name: 'a', data: bytesOf('payload') }, { name: 'b', data: bytesOf('payload') }]);
    const view = new DataView(zip.buffer);
    const central = view.getUint32(zip.length - 22 + 16, true);
    view.setUint32(central + 47 + 42, 0, true);
    expect(() => readStoredArchiveZip(zip)).toThrow(/overlap/);
  });
});

describe('reserved stage ids', () => {
  it('renames a stage called __proto__ so the archive reopens', async () => {
    const store = new ProjectStore(createBlankProjectV4());
    const stage = store.createStage({ name: '__proto__', kind: 'dungeon' });
    expect(stage.id).not.toBe('__proto__');
    const opened = await unpackAstrolabeProjectV4(await packAstrolabeProjectV4(store.snapshot));
    expect(opened.project.stageOrder).toContain(stage.id);
  });
});
