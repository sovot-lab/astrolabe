import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { unpackAstrolabeProjectV4 } from '@astrolabe/core';
import { bunnyfallTarget } from '@astrolabe/targets';
import { dfuBlockToClassic } from './dfuClassicHelper.ts';
import { HAS_BUNNYFALL, importBunnyfall } from './localFixtures.ts';

const ARCHIVE_PATH = path.resolve(__dirname, '../../../exports/live-runtime-smoke/runtime-smoke.astrolabe');
const decoder = new TextDecoder();

const stubModel = () => ({
  positions: new Float32Array([0, 0, 0]),
  normals: new Float32Array([0, 1, 0]),
  uvs: new Float32Array([0, 0]),
  indices: new Uint32Array([0, 0, 0]),
  subMeshes: [],
  doors: [],
});

describe.skipIf(!HAS_BUNNYFALL)('runtime-smoke.astrolabe in Bunnyfall layoutDungeon', () => {
  it('lays out both blocks, treasure markers, encounter, and cross-block action links', async () => {
    const { layoutDungeon } = await importBunnyfall('src/world/dungeonLayout.js');
    const raw = new Uint8Array(fs.readFileSync(ARCHIVE_PATH));
    const { project } = await unpackAstrolabeProjectV4(raw);
    const res = await bunnyfallTarget.compile(project);

    expect(res.summary.zeroSilentDrops).toBe(true);
    const locFile = res.files.find((f) => f.path.includes('locationnew-bunnyfall-'));
    expect(locFile).toBeDefined();
    const locRaw = JSON.parse(decoder.decode(locFile!.bytes));
    const blocksByName = new Map<string, ReturnType<typeof dfuBlockToClassic>>();
    for (const f of res.files) {
      if (!/^WorldData\/.*\.RDB\.json$/i.test(f.path)) continue;
      const name = path.basename(f.path).replace(/\.json$/i, '');
      blocksByName.set(name, dfuBlockToClassic(JSON.parse(decoder.decode(f.bytes))));
    }
    const blockNames = [...blocksByName.keys()];
    const blocksFile = {
      getBlockIndex: (name: string) => blockNames.indexOf(name),
      getBlock: (idx: number) => blocksByName.get(blockNames[idx]!)!,
    };
    const dfLocation = {
      name: locRaw.Name,
      hasDungeon: locRaw.HasDungeon,
      mapTableData: { mapId: locRaw.MapTableData.MapId },
      climate: { worldClimate: locRaw.Climate.WorldClimate },
      dungeon: {
        recordElement: { header: { locationId: locRaw.Dungeon.RecordElement.Header.LocationId } },
        blocks: locRaw.Dungeon.Blocks.map((b: { X: number; Z: number; IsStartingBlock: boolean; BlockName: string }) => ({
          x: b.X,
          z: b.Z,
          isStartingBlock: b.IsStartingBlock,
          blockName: b.BlockName,
        })),
      },
    };

    const laidOut = layoutDungeon(dfLocation, blocksFile, stubModel);
    expect(laidOut.blocks).toHaveLength(2);
    expect(laidOut.startMarker).not.toBeNull();

    for (const blk of laidOut.blocks) {
      const campfires = blk.layout.flats.filter((f: { archive: number }) => f.archive === 210);
      expect(campfires, blk.name).toEqual([]);
    }

    const vault = laidOut.blocks.find((b: { name: string }) => b.name === 'NBF00002.RDB')!;
    const markers = vault.layout.markers as Array<{ archive?: number; record: number; factionOrMobileId?: number }>;
    expect(markers.filter((m) => m.archive === 216 && m.record === 0)).toHaveLength(1);
    expect(markers.filter((m) => !m.archive && m.record === 19)).toHaveLength(1);
    expect(markers.filter((m) => !m.archive && m.record === 16 && m.factionOrMobileId === 4)).toHaveLength(1);

    const startBlk = laidOut.blocks.find((b: { name: string }) => b.name === 'NBF00001.RDB')!;
    for (const blk of [startBlk, vault]) {
      const links = [...blk.layout.actionLinks.values()] as Array<{ action?: { actionFlag: number; axisRaw: number; duration: number; magnitude: number } }>;
      const active = links.filter((l) => l.action?.actionFlag === 1);
      expect(active.length, blk.name).toBeGreaterThanOrEqual(1);
      expect(active[0]!.action).toMatchObject({ actionFlag: 1, axisRaw: 2, duration: 20, magnitude: 64 });
    }
  });

  it('keeps enemy and loot markers in dungeonOnly mode with lost-key warning', async () => {
    const raw = new Uint8Array(fs.readFileSync(ARCHIVE_PATH));
    const { project } = await unpackAstrolabeProjectV4(raw);
    const dungeonOnly = { ...project, authoringMode: 'dungeonOnly' as const };
    const res = await bunnyfallTarget.compile(dungeonOnly);
    expect(res.summary.zeroSilentDrops).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'LOOT_SETTINGS_DROPPED' && d.message.includes('coffer-key'))).toBe(true);
    const objects = res.files
      .filter((f) => /^WorldData\/.*\.RDB\.json$/i.test(f.path))
      .flatMap((f) => {
        const json = JSON.parse(decoder.decode(f.bytes));
        return json.RdbBlock.ObjectRootList.flatMap((r: { RdbObjects: unknown[] }) => r.RdbObjects);
      }) as Array<{ Resources?: { FlatResource?: { TextureArchive: number; TextureRecord: number } } }>;
    const flats = objects.flatMap((o) => (o.Resources?.FlatResource ? [o.Resources.FlatResource] : []));
    expect(flats.filter((f) => f.TextureArchive === 199 && f.TextureRecord === 16)).toHaveLength(1);
    expect(flats.filter((f) => f.TextureArchive === 216 && f.TextureRecord === 0)).toHaveLength(1);
    expect(flats.filter((f) => f.TextureArchive === 199 && f.TextureRecord === 19)).toHaveLength(1);
    expect(flats.filter((f) => f.TextureArchive === 210)).toEqual([]);
  });
});
