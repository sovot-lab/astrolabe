import fs from 'node:fs';
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  blendLocationTerrain,
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  generatePixelHeightmap,
  generatePixelTilemap,
  layoutSurroundingNature,
  TERRAIN_HEIGHTMAP_DIM,
  WoodsFile,
  type AstrolabeDocument,
} from '@astrolabe/core';
import {
  applyForkLiveGround,
  calcWholePixelAvg,
  decodeErosionTileAsync,
  decodeRiversAsync,
  EROSION_MAGIC,
  EROSION_R,
  EROSION_TILE,
  erosionTileCoordsForPixel,
  RIVER_MAGIC,
  sampleErosionTiles,
  sampleRiverPixelEffect,
} from '../src/formats/forkGround.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { buildOverworldSurroundings } from '../src/studio/render/overworldTerrain.ts';

function buildSyntheticErosionTile(tu: number, tv: number, val = 12.5): Uint8Array {
  const n = EROSION_TILE + 1;
  const step = 0.25;
  const q = new Int32Array(n * n);
  const p = new Int16Array(n * n);
  for (let i = 0; i < n * n; i++) q[i] = Math.round(val / step);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const a = x > 0 ? q[i - 1]! : 0;
      const b = y > 0 ? q[i - n]! : 0;
      const c = x > 0 && y > 0 ? q[i - n - 1]! : 0;
      p[i] = q[i]! - (a + b - c);
    }
  }
  const body = deflateRawSync(Buffer.from(p.buffer, p.byteOffset, p.byteLength));
  const out = new Uint8Array(20 + body.length);
  const dv = new DataView(out.buffer);
  for (let k = 0; k < 4; k++) out[k] = EROSION_MAGIC.charCodeAt(k);
  dv.setUint16(4, EROSION_R, true);
  dv.setUint16(6, EROSION_TILE, true);
  dv.setInt16(8, tu, true);
  dv.setInt16(10, tv, true);
  dv.setFloat32(12, step, true);
  dv.setUint32(16, body.length, true);
  out.set(body, 20);
  return out;
}

function buildSyntheticRiverBin(px: number, py: number): Uint8Array {
  const gx0 = px * 128 + 30;
  const gy = (500 - py) * 128 + 64;
  const gx1 = px * 128 + 100;
  const raw = new Uint8Array(128);
  const dv = new DataView(raw.buffer);
  let o = 0;
  const u8 = (v: number) => { dv.setUint8(o++, v); };
  const u32 = (v: number) => { dv.setUint32(o, v, true); o += 4; };
  const i32 = (v: number) => { dv.setInt32(o, v, true); o += 4; };
  const f32 = (v: number) => { dv.setFloat32(o, v, true); o += 4; };

  u32(1); // 1 reach
  u8(1); // cls = river
  i32(-1); // down
  u32(2); // 2 points
  f32(gx0); f32(gy); f32(12); f32(34); f32(36);
  f32(gx1); f32(gy); f32(12); f32(34); f32(36);
  u32(0); // falls
  u32(0); // lakes
  u32(0); // crossings

  const payload = deflateRawSync(raw.subarray(0, o));
  const out = new Uint8Array(8 + payload.length);
  for (let i = 0; i < 4; i++) out[i] = RIVER_MAGIC.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, o, true);
  out.set(payload, 8);
  return out;
}

describe('Fork live ground codecs, shapers, and editable-area borders', () => {
  it('decodes synthetic ERO1 tiles and real Bunnyfall erosion tile when present on disk', async () => {
    const coords = erosionTileCoordsForPixel(109, 158);
    expect(coords.length).toBeGreaterThanOrEqual(1);
    const synBytes = buildSyntheticErosionTile(coords[0]!.tu, coords[0]!.tv, 12.5);
    const decoded = await decodeErosionTileAsync(synBytes);
    expect(decoded).not.toBeNull();
    const map = new Map([[coords[0]!.fileName, decoded]]);
    expect(sampleErosionTiles(map, 109, 158, 64, 64)).toBeCloseTo(12.5, 4);

    const bfDir = process.env.ASTROLABE_BUNNYFALL_DIR ?? '';
    const bfTilePath = bfDir ? path.join(bfDir, 'public', 'erosion', '10_18.bin') : '';
    if (bfTilePath && fs.existsSync(bfTilePath)) {
      const realDecoded = await decodeErosionTileAsync(new Uint8Array(fs.readFileSync(bfTilePath)));
      expect(realDecoded).not.toBeNull();
      expect(realDecoded!.length).toBe((EROSION_TILE + 1) * (EROSION_TILE + 1));
    }
  });

  it('decodes RIV1 river binaries and shapes target-fork heightmaps deterministically', async () => {
    const rivBytes = buildSyntheticRiverBin(207, 213);
    const rivNet = await decodeRiversAsync(rivBytes);
    expect(rivNet).not.toBeNull();
    const eff = sampleRiverPixelEffect(rivNet!, 207, 213, 64, 64);
    expect(eff.water).toBe(true);
    expect(eff.bankWeight).toBeCloseTo(1, 4);

    const hDim = TERRAIN_HEIGHTMAP_DIM;
    const base = new Float32Array(hDim * hDim).fill(0.18);
    const arena2Dir = process.env.ASTROLABE_ARENA2 ?? '';
    const woodsPath = arena2Dir ? path.join(arena2Dir, 'WOODS.WLD') : '';
    const woods = woodsPath && fs.existsSync(woodsPath) ? WoodsFile.fromBytes(new Uint8Array(fs.readFileSync(woodsPath))) : null;
    const pixelBase = woods ? generatePixelHeightmap(woods, 207, 213) : base;

    const dfuRes = applyForkLiveGround({
      targetId: 'dfu',
      woods,
      px: 207,
      py: 213,
      worldClimate: 231,
      baseHeightmap: pixelBase,
      forkConnected: true,
      hasLandforms: false,
    });
    const bfUnlinked = applyForkLiveGround({
      targetId: 'bunnyfall',
      woods,
      px: 207,
      py: 213,
      worldClimate: 231,
      baseHeightmap: pixelBase,
      forkConnected: false,
      hasLandforms: false,
    });
    const synTile = await decodeErosionTileAsync(buildSyntheticErosionTile(12, 8, -14.0));
    const bfCoords = erosionTileCoordsForPixel(207, 213);
    const bfErosionMap = new Map(bfCoords.map((c) => [c.fileName, synTile]));

    const bfLive = applyForkLiveGround({
      targetId: 'bunnyfall',
      woods,
      px: 207,
      py: 213,
      worldClimate: 231,
      baseHeightmap: pixelBase,
      erosionTiles: bfErosionMap,
      riverNet: rivNet,
      forkConnected: true,
      hasLandforms: true,
    });
    const dfoLive = applyForkLiveGround({
      targetId: 'dfo',
      woods,
      px: 207,
      py: 213,
      worldClimate: 226,
      baseHeightmap: pixelBase,
      forkConnected: true,
      hasLandforms: true,
    });

    expect(bfUnlinked.heightmap).toEqual(dfuRes.heightmap);
    expect(bfLive.waterMask?.[64 * 128 + 64]).toBe(1);
    let diffBfDfu = 0;
    let diffDfoDfu = 0;
    for (let i = 0; i < pixelBase.length; i++) {
      diffBfDfu += Math.abs(bfLive.heightmap[i]! - dfuRes.heightmap[i]!);
      diffDfoDfu += Math.abs(dfoLive.heightmap[i]! - dfuRes.heightmap[i]!);
    }
    expect(diffBfDfu).toBeGreaterThan(0.5);
    expect(diffDfoDfu).toBeGreaterThan(0.5);
  });

  it('computes editableBounds for above-ground stages even when surroundings are off and emits border vertices', () => {
    const baseDoc: AstrolabeDocument = createTwoRoomCryptFixture();
    const extEnv = defaultStageEnvironment('classic_exterior');
    const parcelEnv = defaultStageEnvironment('outdoor_parcel');
    const mockAssets = {
      getWoodsFile: () => null,
      getRmbBlock: () => null,
      getArch3dMesh: () => null,
    };

    const hiddenExt = buildOverworldSurroundings({
      doc: baseDoc,
      stageKind: 'classic_exterior',
      stageEnv: extEnv,
      enabled: false,
      assets: mockAssets,
      targetId: 'bunnyfall',
    });
    expect(hiddenExt.editableBounds).not.toBeNull();
    expect(hiddenExt.editableBounds!.widthM).toBeCloseTo(102.4, 2);
    expect(hiddenExt.editableBounds!.depthM).toBeCloseTo(102.4, 2);

    const shownParcel = buildOverworldSurroundings({
      doc: baseDoc,
      stageKind: 'outdoor_parcel',
      stageEnv: parcelEnv,
      enabled: true,
      assets: mockAssets,
      targetId: 'dfo',
    });
    expect(shownParcel.editableBounds).not.toBeNull();
    expect(shownParcel.editableBounds!.widthM).toBeCloseTo(128, 2);
    expect(shownParcel.editableBounds!.depthM).toBeCloseTo(128, 2);

    const lineVerts = collectOverlayLineVerts(baseDoc, {
      target: [0, 0, 0],
      playabilityOverlay: false,
      subSelect: 'whole',
      pickedFaceTri: null,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
      editableBounds: shownParcel.editableBounds,
    });
    expect(lineVerts.length).toBeGreaterThan(0);
  });

  it('maintains gap-free, clip-free seams across outdoor_parcel radii 8, 24, 32, 40, and 128', () => {
    const baseDoc: AstrolabeDocument = createTwoRoomCryptFixture();
    const arena2Dir = process.env.ASTROLABE_ARENA2 ?? '';
    const woodsPath = arena2Dir ? path.join(arena2Dir, 'WOODS.WLD') : '';
    const woods = woodsPath && fs.existsSync(woodsPath) ? WoodsFile.fromBytes(new Uint8Array(fs.readFileSync(woodsPath))) : null;
    const mockAssets = {
      getWoodsFile: () => woods,
      getRmbBlock: () => null,
      getArch3dMesh: () => null,
    };

    for (const half of [8, 24, 32, 40, 128]) {
      const env = defaultStageEnvironment('outdoor_parcel');
      env.ground = { mode: 'groundSnap', padHalfExtentM: half, padY: 0, snapObjects: true };
      const res = buildOverworldSurroundings({
        doc: baseDoc,
        stageKind: 'outdoor_parcel',
        stageEnv: env,
        enabled: true,
        assets: mockAssets,
        targetId: 'bunnyfall',
      });
      expect(res.editableBounds).not.toBeNull();
      expect(res.editableBounds!.widthM).toBeCloseTo(half * 2, 2);

      let minSeenX = Infinity;
      let maxSeenX = -Infinity;
      let minSeenZ = Infinity;
      let maxSeenZ = -Infinity;
      let touchesN = false;
      let touchesS = false;
      let touchesE = false;
      let touchesW = false;

      for (const ch of res.chunks) {
        const pos = ch.positions;
        for (let i = 0; i < pos.length; i += 3) {
          const x = pos[i]!;
          const y = pos[i + 1]!;
          const z = pos[i + 2]!;
          if (x < minSeenX) minSeenX = x;
          if (x > maxSeenX) maxSeenX = x;
          if (z < minSeenZ) minSeenZ = z;
          if (z > maxSeenZ) maxSeenZ = z;
          if (x > -half + 0.05 && x < half - 0.05 && z > -half + 0.05 && z < half - 0.05) {
            expect(y).toBeLessThanOrEqual(0.001);
          }
          if (Math.abs(z - half) <= 3.3 && Math.abs(x) <= half + 3.3) touchesN = true;
          if (Math.abs(z + half) <= 3.3 && Math.abs(x) <= half + 3.3) touchesS = true;
          if (Math.abs(x - half) <= 3.3 && Math.abs(z) <= half + 3.3) touchesE = true;
          if (Math.abs(x + half) <= 3.3 && Math.abs(z) <= half + 3.3) touchesW = true;
        }
      }
      expect(touchesN && touchesS && touchesE && touchesW).toBe(true);
      expect(minSeenX).toBeLessThanOrEqual(-half);
      expect(maxSeenX).toBeGreaterThanOrEqual(half);
      expect(minSeenZ).toBeLessThanOrEqual(-half);
      expect(maxSeenZ).toBeGreaterThanOrEqual(half);
    }
  });

  it('keeps DFU texture override caches isolated per targetId and excludes river tiles from nature', async () => {
    const assets = new AssetSource();
    (assets as unknown as { folder: { id: string; name: string; path: string | null } }).folder = {
      id: 'arena2',
      name: 'ARENA2',
      path: null,
    };
    (assets as unknown as { blocksBsa: unknown }).blocksBsa = {};
    (assets as unknown as { arch3dBsa: unknown }).arch3dBsa = {};
    (assets as unknown as { loadTextureArchive: (a: number) => Promise<Uint8Array | null> }).loadTextureArchive = async () => null;

    const dfuImg = { width: 4, height: 4, rgba: new Uint8Array(64).fill(210) };
    const fg = assets.forkGround;
    // Pack reads go through the manager IO; only the DFU fork's legacy loose folder can serve this PNG.
    const io = (assets.texturePacks as unknown as { io: { readFile: unknown; decodePng: unknown } }).io;
    (assets.texturePacks as unknown as { io: unknown }).io = {
      ...io,
      readFile: async (folderId: string, rel: string) =>
        folderId === 'dfu-dir' && rel === 'StreamingAssets/Textures/302_2-0.png' ? new Uint8Array([1]) : null,
      decodePng: async () => dfuImg,
    };
    fg.attachGrantedFolder(
      'dfu',
      { id: 'dfu-dir', name: 'DFU', path: null },
      {
        targetId: 'dfu',
        valid: true,
        hasErosion: false,
        hasRivers: false,
        hasLandforms: false,
        hasTerrainGen: false,
        hasTextures: true,
        erosionRelDir: null,
        riversRelPath: null,
        texturesRelDir: 'StreamingAssets/Textures',
        summary: 'Classic Sampler + Textures',
      },
      'dfu',
    );

    // First query on Bunnyfall caches base fallback, then switching to DFU must load dfuImg (and vice versa).
    assets.activeTargetId = 'bunnyfall';
    const bfFirst = await assets.getTextureRgba(302, 2, 'arena2', false);
    expect(bfFirst).not.toBe(dfuImg);

    assets.activeTargetId = 'dfu';
    const dfuHit = await assets.getTextureRgba(302, 2, 'arena2', false);
    expect(dfuHit).toBe(dfuImg);

    assets.activeTargetId = 'dfo';
    const dfoAfter = await assets.getTextureRgba(302, 2, 'arena2', false);
    expect(dfoAfter).not.toBe(dfuImg);

    // Zero foliage spawned on waterMask tiles.
    const hDim = TERRAIN_HEIGHTMAP_DIM;
    const hm = new Float32Array(hDim * hDim).fill(0.2);
    const rivBytes = buildSyntheticRiverBin(207, 213);
    const rivNet = await decodeRiversAsync(rivBytes);
    const res = applyForkLiveGround({
      targetId: 'bunnyfall',
      woods: null,
      px: 207,
      py: 213,
      worldClimate: 231,
      baseHeightmap: hm,
      riverNet: rivNet,
      forkConnected: true,
      hasLandforms: false,
    });
    const tm = generatePixelTilemap(hm, 207, 213);
    for (let i = 0; i < tm.length; i++) {
      if (res.waterMask?.[i] === 1) tm[i] = 0;
    }
    const nature = layoutSurroundingNature(hm, tm, {
      px: 207,
      py: 213,
      rawWorldHeight: 64,
      isDesert: false,
      locationRect: null,
    });
    for (const f of nature) {
      const tx = Math.max(0, Math.min(127, Math.floor(f.x / 6.4)));
      const ty = Math.max(0, Math.min(127, Math.floor(f.z / 6.4)));
      expect(res.waterMask?.[ty * 128 + tx] ?? 0).toBe(0);
    }
  });

  it('matches Bunnyfall and DFO live terrainGen to <0.001 m via desktop worker and matches DFU whole-pixel avg', async () => {
    const arena2Dir = process.env.ASTROLABE_ARENA2 ?? '';
    const bfDir = process.env.ASTROLABE_BUNNYFALL_DIR ?? '';
    const dfoDir = process.env.ASTROLABE_DFO_DIR ?? '';
    if (
      !arena2Dir || !bfDir || !dfoDir ||
      !fs.existsSync(path.join(arena2Dir, 'WOODS.WLD')) ||
      !fs.existsSync(path.join(bfDir, 'src', 'world', 'terrainGen.js')) ||
      !fs.existsSync(path.join(dfoDir, 'src', 'world', 'terrain', 'terrainGen.js'))
    ) {
      return;
    }

    const workerPath = path.resolve(__dirname, '../../desktop/src/forkTerrainWorker.mjs');
    const worker = new Worker(workerPath);
    const runWorker = (payload: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const onMsg = (msg: Record<string, unknown>) => {
          worker.off('error', onErr);
          resolve(msg);
        };
        const onErr = (err: Error) => {
          worker.off('message', onMsg);
          reject(err);
        };
        worker.once('message', onMsg);
        worker.once('error', onErr);
        worker.postMessage(payload);
      });

    try {
      const woodsBytes = new Uint8Array(fs.readFileSync(`${arena2Dir}\\WOODS.WLD`));
      const bfWoodsMod = await import(pathToFileURL(`${bfDir}\\src\\formats\\woodsFile.js`).href);
      const bfTgMod = await import(pathToFileURL(`${bfDir}\\src\\world\\terrainGen.js`).href);
      const bfEroMod = await import(pathToFileURL(`${bfDir}\\src\\world\\erosionField.js`).href);
      const bfRivMod = await import(pathToFileURL(`${bfDir}\\src\\world\\riverField.js`).href);
      const bfPakMod = await import(pathToFileURL(`${bfDir}\\src\\formats\\pakFile.js`).href);
      const bfLandMod = await import(pathToFileURL(`${bfDir}\\src\\world\\landforms.js`).href);

      const bfWoods = new bfWoodsMod.WoodsFile();
      bfWoods.load(woodsBytes);
      const bfPak = new bfPakMod.PakFile();
      bfPak.load(new Uint8Array(fs.readFileSync(`${arena2Dir}\\CLIMATE.PAK`)));
      const climates = bfLandMod.landformClimates((x: number, y: number) => bfPak.getValue(x, y));
      bfEroMod.setErosionSource((tu: number, tv: number) => {
        const p = `${bfDir}\\public\\erosion\\${tu}_${tv}.bin`;
        return fs.existsSync(p) ? new Uint8Array(fs.readFileSync(p)) : null;
      });
      bfRivMod.setRiverSource(bfRivMod.decodeRivers(new Uint8Array(fs.readFileSync(`${bfDir}\\public\\rivers\\rivers.bin`)), (b: Uint8Array) => new Uint8Array(inflateRawSync(b))));

      // Verify whole-pixel DFU classic avg match (< 0.01 m vs previous 10.58 m error).
      const astroWoods = WoodsFile.fromBytes(woodsBytes);
      const dfuClassicRef = bfTgMod.generatePixelTerrain({
        woods: bfWoods,
        px: 109,
        py: 158,
        stride: 1,
        tilemap: new Uint8Array(128 * 128),
        locationRect: { xMin: 54, xMax: 74, yMin: 54, yMax: 74 },
        hasLocation: true,
        climateType: 231,
        climates,
        landform: false,
      });
      const astroDfuHm = generatePixelHeightmap(astroWoods, 109, 158);
      const astroWholeAvg = calcWholePixelAvg(astroDfuHm);
      expect(Math.abs(astroWholeAvg - dfuClassicRef.avg) * 1539 * 1.25).toBeLessThan(0.01);

      const bfRdDir = path.join(bfDir, 'vendor', 'roads-hazelnut');
      const bfRoads =
        fs.existsSync(path.join(bfRdDir, 'roadData.bytes')) && fs.existsSync(path.join(bfRdDir, 'trackData.bytes'))
          ? {
              roads: new Uint8Array(fs.readFileSync(path.join(bfRdDir, 'roadData.bytes'))),
              tracks: new Uint8Array(fs.readFileSync(path.join(bfRdDir, 'trackData.bytes'))),
              rivers: fs.existsSync(path.join(bfRdDir, 'riverData.bytes'))
                ? new Uint8Array(fs.readFileSync(path.join(bfRdDir, 'riverData.bytes')))
                : null,
              streams: fs.existsSync(path.join(bfRdDir, 'streamData.bytes'))
                ? new Uint8Array(fs.readFileSync(path.join(bfRdDir, 'streamData.bytes')))
                : null,
              water: false,
              smooth: true,
            }
          : null;

      const rect = { xMin: 54, xMax: 74, yMin: 54, yMax: 74 };
      let idSeq = 1;
      for (const [px, py, clim] of [[109, 158, 231], [207, 213, 231], [958, 450, 226]] as const) {
        const wBf = await runWorker({
          id: idSeq++,
          targetId: 'bunnyfall',
          forkRoot: bfDir,
          arena2Root: arena2Dir,
          px,
          py,
          hasLocation: true,
          locationRect: rect,
          climateType: clim,
        });
        expect(wBf.ok).toBe(true);
        if (bfRoads) expect(wBf.hasRoads).toBe(true);
        const refBf = bfTgMod.generatePixelTerrain({
          woods: bfWoods,
          px,
          py,
          stride: 1,
          tilemap: new Uint8Array(128 * 128),
          locationRect: rect,
          hasLocation: true,
          climateType: clim,
          climates,
          roads: bfRoads,
          landform: true,
        });
        const sW = wBf.samples as Float32Array;
        let maxErrM = 0;
        let maxHeightM = 0;
        for (let i = 0; i < sW.length; i++) {
          const d = Math.abs(sW[i]! - refBf.samples[i]!) * 1539 * 1.25;
          if (d > maxErrM) maxErrM = d;
          const hM = sW[i]! * 1539 * 1.25;
          if (hM > maxHeightM) maxHeightM = hM;
        }
        expect(maxErrM).toBeLessThan(0.001);
        if (px === 958) expect(maxHeightM).toBeGreaterThan(1950);
      }

      const dfoTgMod = await import(pathToFileURL(`${dfoDir}\\src\\world\\terrain\\terrainGen.js`).href);
      const dfoWoodsMod = await import(pathToFileURL(`${dfoDir}\\src\\formats\\woodsFile.js`).href);
      const dfoWoods = new dfoWoodsMod.WoodsFile();
      dfoWoods.load(woodsBytes);
      const wDfo = await runWorker({
        id: idSeq++,
        targetId: 'dfo',
        forkRoot: dfoDir,
        arena2Root: arena2Dir,
        px: 958,
        py: 450,
        hasLocation: true,
        locationRect: rect,
        climateType: 226,
      });
      expect(wDfo.ok).toBe(true);
      const refDfo = dfoTgMod.generatePixelTerrain({
        woods: dfoWoods,
        px: 958,
        py: 450,
        stride: 1,
        tilemap: new Uint8Array(128 * 128),
        locationRect: rect,
        hasLocation: true,
        climateType: 226,
        climates,
        landform: true,
      });
      const dS = wDfo.samples as Float32Array;
      let dfoErrM = 0;
      let dfoMaxM = 0;
      for (let i = 0; i < dS.length; i++) {
        dfoErrM = Math.max(dfoErrM, Math.abs(dS[i]! - refDfo.samples[i]!) * 1539 * 1.25);
        dfoMaxM = Math.max(dfoMaxM, dS[i]! * 1539 * 1.25);
      }
      expect(dfoErrM).toBeLessThan(0.001);
      expect(dfoMaxM).toBeGreaterThan(2100);
    } finally {
      await worker.terminate();
    }
  }, 15_000);
});
