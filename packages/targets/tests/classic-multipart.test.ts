import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOCKS_BSA_PATH, HAS_BLOCKS_BSA, HAS_BUNNYFALL, HAS_WOODCROFT, importBunnyfall, WOODCROFT_ARCHIVE } from './localFixtures.ts';
import {
  canonicalJsonSha256,
  ClassicBsa,
  createDocumentFromClassicDungeon,
  listAllNodes,
  unpackAstrolabeProjectV4,
  viewStage,
} from '@astrolabe/core';
import { bunnyfallTarget, dfoTarget, dfuTarget } from '@astrolabe/targets';

const decoder = new TextDecoder();

describe('Classic multi-part ARENA2 dungeon compilation', () => {
  it.skipIf(!HAS_BLOCKS_BSA)('injects child monsters, treasure, props, lights, and same-block actionLinks directly into parent classic blocks', async () => {
    const bsaBytes = new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH));
    const bsa = ClassicBsa.fromBytes(bsaBytes);
    const doc = createDocumentFromClassicDungeon(
      bsa,
      { name: 'Woodcroft Test', regionIndex: 17, locationIndex: 18776 },
      [
        { x: 0, z: 0, blockName: 'N0000004.RDB', isStartingBlock: true },
        { x: 1, z: 0, blockName: 'N0000078.RDB', isStartingBlock: false },
        { x: 1, z: 1, blockName: 'W0000011.RDB', isStartingBlock: false },
      ],
    );
    expect(doc.stage.entranceBlock).toBe('N0000004.RDB');

    const wing3Id = 'cell-2-w0000011';
    const add = (id: string, node: (typeof doc.nodes)[string]) => {
      doc.nodes[id] = node;
      doc.children[wing3Id]!.push(id);
      doc.children[id] = [];
    };

    add('test-lich', {
      id: 'test-lich',
      parentId: wing3Id,
      name: 'Ancient Lich',
      kind: 'encounter',
      t: [67.7, 0.0, 72.83],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'encounter', enemyId: 33, enemyName: 'Ancient Lich', count: 1, levelTier: 8, hp: 210 }],
    });
    add('test-coffer', {
      id: 'test-coffer',
      parentId: wing3Id,
      name: 'Reliquary Coffer',
      kind: 'loot',
      t: [73.4, 25.6, 68.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'loot', containerName: 'Reliquary Coffer', lootTable: 'artifact', lockLevel: 2 }],
    });
    add('test-door', {
      id: 'test-door',
      parentId: wing3Id,
      name: 'Iron Door',
      kind: 'pin',
      t: [74.4, 25.6, 68.0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 55003, description: 'DOR' }],
    });
    add('test-lever', {
      id: 'test-lever',
      parentId: wing3Id,
      name: 'Sanctum Lever',
      kind: 'pin',
      t: [71.8, 26.1, 66.6],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'archRef', modelId: 41118, description: 'LVG' },
        {
          kind: 'actionLink',
          triggerFlag: 1,
          actionFlag: 0x08,
          axis: 2,
          duration: 24,
          magnitude: 90,
          targetNodeId: 'test-door',
        },
      ],
    });

    const prims = listAllNodes(doc).filter((n) => n.components.some((c) => c.kind === 'prim' || c.kind === 'mesh'));
    expect(prims.length).toBe(0);

    const bf = await bunnyfallTarget.compile(doc, { versionGate: 'main' });
    expect(bf.summary.zeroSilentDrops).toBe(true);
    expect(bf.summary.unsupportedCount).toBe(0);
    expect(bf.files.some((f) => f.path.startsWith('Models/7'))).toBe(false);
    expect(bf.files.some((f) => f.path === 'WorldData/NBF00001.RDB.json')).toBe(false);

    // Mutated W0000011.RDB cell forks to AST00001.RDB while untouched N0000004/N0000078 stay vanilla.
    expect(bf.files.some((f) => f.path === 'WorldDataPatches/W0000011.RDB.patch.json')).toBe(false);
    const forkedPatchFile = bf.files.find((f) => /^WorldDataPatches\/AST[0-9A-F]{6}00001\.RDB\.patch\.json$/.test(f.path));
    expect(forkedPatchFile).toBeDefined();

    const bfLocFile = bf.files.find((f) => f.path.includes('locationnew-bunnyfall-'))!;
    const bfLoc = JSON.parse(decoder.decode(bfLocFile.bytes));
    expect(bfLoc.Dungeon.Blocks.map((b: { BlockName: string }) => b.BlockName)).toEqual([
      'N0000004.RDB',
      'N0000078.RDB',
      expect.stringMatching(/^AST[0-9A-F]{6}00001\.RDB$/),
    ]);

    if (HAS_BUNNYFALL) {
      const { BlocksFile } = await importBunnyfall('src/formats/blocksFile.js');
      const { rebuildWorldDataPatch: bfRebuildWorldDataPatch } = await importBunnyfall('src/formats/worldDataPatch.js');
      const bfBlocksFile = new BlocksFile();
      expect(bfBlocksFile.load(bsaBytes)).toBe(true);
      const w11Patch = JSON.parse(decoder.decode(forkedPatchFile!.bytes));
      const w11Rebuilt = bfRebuildWorldDataPatch(w11Patch, bfBlocksFile);
      expect(await canonicalJsonSha256(w11Rebuilt)).toBe(w11Patch.sha256);

      const w11Objs = w11Rebuilt.RdbBlock.ObjectRootList[0].RdbObjects as Array<{
        Type: string;
        Resources?: {
          ModelResource?: { ActionResource?: { NextObjectIndex: number; Flags: number } };
          FlatResource?: { TextureArchive: number; TextureRecord: number; FactionOrMobileId: number };
        };
      }>;
      expect(
        w11Objs.some(
          (o) =>
            o.Type === 'Flat' &&
            o.Resources?.FlatResource?.TextureArchive === 199 &&
            o.Resources?.FlatResource?.TextureRecord === 16 &&
            o.Resources?.FlatResource?.FactionOrMobileId === 33,
        ),
      ).toBe(true);
      expect(
        w11Objs.some((o) => o.Type === 'Model' && (o.Resources?.ModelResource?.ActionResource?.NextObjectIndex ?? -1) >= 0),
      ).toBe(true);
    }

    const dfu = await dfuTarget.compile(doc);
    expect(dfu.summary.zeroSilentDrops).toBe(true);
    expect(dfu.manifest.dfmodPackagerGenerated).toBe(false);
    expect(dfu.files.some((f) => f.path.endsWith('.obj') || f.path === 'Handoff/dfmod-packager.json')).toBe(false);
    expect(dfu.files.some((f) => /^WorldData\/NDFU[0-9A-F]{6}0001\.RDB\.json$/.test(f.path))).toBe(false);
    expect(dfu.files.some((f) => /^WorldData\/AST[0-9A-F]{6}00001\.RDB\.json$/.test(f.path))).toBe(true);
    expect(dfu.files.some((f) => f.path === 'WorldData/W0000011.RDB.json')).toBe(false);

    const dfo = await dfoTarget.compile(doc);
    expect(dfo.summary.zeroSilentDrops).toBe(true);

  }, 20000);

  it.skipIf(!HAS_WOODCROFT)('reads the v4 Woodcroft classic archive with block snapshots and no prims', async () => {
    const { project } = await unpackAstrolabeProjectV4(new Uint8Array(fs.readFileSync(WOODCROFT_ARCHIVE)));
    expect(project.schema).toBe('astrolabe-doc/4');
    expect('assetMode' in project).toBe(false);
    const doc = viewStage(project);
    expect(Object.keys(doc.blockSnapshots ?? {}).length).toBeGreaterThanOrEqual(3);
    expect(
      listAllNodes(doc).some((n) => n.components.some((c) => c.kind === 'prim' || c.kind === 'mesh')),
    ).toBe(false);
  });
});
