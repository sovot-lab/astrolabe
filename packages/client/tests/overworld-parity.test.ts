import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  blendLocationTerrain,
  ClassicBsa,
  createTwoRoomCryptFixture,
  decodeTextureRecordRgba,
  DEFAULT_CLIMATE_PIXELS,
  defaultStageEnvironment,
  generatePixelHeightmap,
  generatePixelTilemap,
  layoutSurroundingNature,
  parseArch3dMesh,
  parseBsaArchive,
  parsePalette,
  parseRmbBlock,
  viewStage,
  WoodsFile,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import { createStageFromClassicRmbBlock } from '@astrolabe/spatial';
import { buildOverworldSurroundings } from '../src/studio/render/overworldTerrain.ts';
import { mapGroundTileUv } from '../src/studio/render/rmbMeshBuilder.ts';

const ARENA2 = process.env.ASTROLABE_ARENA2 ?? '';

describe('Live overworld terrain parity, road UVs, and dungeon slot-in context', () => {
  it('maps ground tile UVs with exact bottom-up parity so diagonal roads connect seamlessly', () => {
    // At s=0, t=1 under rot=true, flip=false -> lay=[1, 1] -> bottom-up top-right corner -> inset v maps to 1 - (1 - inset) = inset.
    const [u0, v0] = mapGroundTileUv(0, 1, true, false, 0);
    expect(u0).toBe(1);
    expect(v0).toBe(0);

    // At s=1, t=0 under rot=true, flip=false -> lay=[0, 0] -> top-down samples bottom row (v=1).
    const [u1, v1] = mapGroundTileUv(1, 0, true, false, 0);
    expect(u1).toBe(0);
    expect(v1).toBe(1);

    if (!ARENA2 || !fs.existsSync(`${ARENA2}\\BLOCKS.BSA`) || !fs.existsSync(`${ARENA2}\\TEXTURE.302`)) return;
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(`${ARENA2}\\BLOCKS.BSA`)));
    const rmb = parseRmbBlock(bsa.record(bsa.findByName('PALAAA01.RMB')!), 'PALAAA01.RMB');
    const pal = parsePalette(new Uint8Array(fs.readFileSync(`${ARENA2}\\PAL.PAL`)));
    const t302 = new Uint8Array(fs.readFileSync(`${ARENA2}\\TEXTURE.302`));
    const rec55 = decodeTextureRecordRgba(t302, 55, { archive: 302, palette: pal, transparentZero: false });
    const tile = rmb.fldHeader.groundData.groundTiles[6]![14]!; // ty=1, tx=6 is 55 rotated=true flipped=false
    expect(tile.textureRecord).toBe(55);

    const sampleIsStone = (s: number, t: number) => {
      const [u, v] = mapGroundTileUv(s, t, tile.isRotated, tile.isFlipped);
      const px = Math.floor(u * rec55.width);
      const py = Math.floor(v * rec55.height);
      const idx = (py * rec55.width + px) * 4;
      const r = rec55.rgba[idx]!;
      const g = rec55.rgba[idx + 1]!;
      const b = rec55.rgba[idx + 2]!;
      return Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r > 75;
    };
    // Diagonal road at (tx=6, ty=1) borders stone on N/E/NE while bottom-left (s=0.1, t=0.1) remains grass.
    expect(sampleIsStone(0.1, 0.1)).toBe(false);
    expect(sampleIsStone(0.9, 0.1)).toBe(true);
    expect(sampleIsStone(0.1, 0.9)).toBe(true);
    expect(sampleIsStone(0.9, 0.9)).toBe(true);
  });

  it('generates leveled WOODS.WLD surroundings and dungeon surface slot-in geometry', () => {
    if (!ARENA2 || !fs.existsSync(`${ARENA2}\\WOODS.WLD`) || !fs.existsSync(`${ARENA2}\\BLOCKS.BSA`)) return;
    const woods = WoodsFile.fromBytes(new Uint8Array(fs.readFileSync(`${ARENA2}\\WOODS.WLD`)));
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(`${ARENA2}\\BLOCKS.BSA`)));
    const archBsa = parseBsaArchive(new Uint8Array(fs.readFileSync(`${ARENA2}\\ARCH3D.BSA`)));
    const getMesh = (id: number) => {
      const rec = archBsa.recordById(id);
      return rec ? parseArch3dMesh(rec, id) : null;
    };
    const rmbCache = new Map<string, ReturnType<typeof parseRmbBlock> | null>();
    const getRmbBlock = (name: string) => {
      const up = name.toUpperCase();
      if (rmbCache.has(up)) return rmbCache.get(up) ?? null;
      const idx = bsa.findByName(up);
      const val = idx !== undefined ? parseRmbBlock(bsa.record(idx), up) : null;
      rmbCache.set(up, val);
      return val;
    };

    const px = DEFAULT_CLIMATE_PIXELS.temperate.pixelX;
    const py = DEFAULT_CLIMATE_PIXELS.temperate.pixelY;
    const hm = generatePixelHeightmap(woods, px, py);
    const avg = hm[64 * 129 + 64]!;
    blendLocationTerrain(hm, avg, { xMin: 54, xMax: 74, yMin: 54, yMax: 74 });
    expect(hm[64 * 129 + 64]).toBeCloseTo(avg, 5);

    const tm = generatePixelTilemap(hm, px, py);
    const nature = layoutSurroundingNature(hm, tm, {
      px,
      py,
      rawWorldHeight: woods.getHeightMapValue(px, py),
      isDesert: false,
      locationRect: { xMin: 54, xMax: 74, yMin: 54, yMax: 74 },
    });
    expect(nature.length).toBeGreaterThan(200);

    // 1. Exterior stage surroundings
    const extStage = createStageFromClassicRmbBlock(bsa, 'PALAAA01.RMB');
    const extProj: AstrolabeProjectV4 = {
      schema: 'astrolabe-doc/4',
      id: 'ext-pala',
      title: 'PALAAA01',
      author: 'Test',
      description: '',
      entryStageId: extStage.id,
      stageOrder: [extStage.id],
      stages: { [extStage.id]: extStage },
      assets: {},
    };
    const extRes = buildOverworldSurroundings({
      doc: viewStage(extProj, extStage.id, 'arena2'),
      stageKind: 'classic_exterior',
      stageEnv: extStage.environment,
      enabled: true,
      assets: { getWoodsFile: () => woods, getRmbBlock, getArch3dMesh: getMesh },
    });
    expect(extRes.chunks.length).toBeGreaterThan(0);
    expect(extRes.billboards.length).toBeGreaterThan(0);
    expect(extRes.spatial.length).toBe(1);

    // 2. Dungeon surface slot-in geometry (Privateer's Hold CUSTAA30.RMB)
    const dngDoc = createTwoRoomCryptFixture();
    dngDoc.stage.pixelX = 109;
    dngDoc.stage.pixelY = 158;
    dngDoc.stage.worldClimate = 231;
    dngDoc.stage.entranceBlock = 'CUSTAA30.RMB';
    const dngRes = buildOverworldSurroundings({
      doc: dngDoc,
      stageKind: 'dungeon',
      stageEnv: defaultStageEnvironment('dungeon'),
      enabled: true,
      assets: { getWoodsFile: () => woods, getRmbBlock, getArch3dMesh: getMesh },
    });
    expect(dngRes.slotInfo).not.toBeNull();
    expect(dngRes.slotInfo!.surfaceY).toBeGreaterThan(4);
    expect(dngRes.chunks.length).toBeGreaterThan(1);
    expect(dngRes.billboards.length).toBeGreaterThan(0);
  });
});
