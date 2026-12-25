import type { TargetId } from '@astrolabe/targets';
import { perlinNoise, TERRAIN_HEIGHTMAP_DIM, TERRAIN_MAX_HEIGHT, TERRAIN_TILE_DIM, type WoodsFile } from '@astrolabe/core';

export const EROSION_R = 32;
export const EROSION_TILE_PX = 16;
export const EROSION_TILE = EROSION_R * EROSION_TILE_PX;
export const EROSION_MAGIC = 'ERO1';
export const RIVER_MAGIC = 'RIV1';
export const RIVER_TILE = 128;

const EROSION_HEAD_BYTES = 20;
const RIVER_HEAD_BYTES = 8;
const MAX_MAP_PIXEL_Y = 500;
const BAY_U = 1000 * EROSION_R;
const BAY_V = 501 * EROSION_R;
const BASE_HEIGHT_SCALE = 8;
const SCALED_BEACH_ELEVATION = Math.fround(5.0 * BASE_HEIGHT_SCALE);
const LANDFORM_KNEE = SCALED_BEACH_ELEVATION + 1.5;
const LANDFORM_FLOOR = LANDFORM_KNEE + 0.5;
const LOW_TOP = 127 * BASE_HEIGHT_SCALE;

interface BiomeHillDial {
  readonly low: number;
  readonly high: number;
  readonly upland: number;
  readonly ridgePower: number;
  readonly scale: number;
}

const BIOME_DIALS: Record<string, BiomeHillDial> = {
  ocean: { low: 2, high: 24, upland: 1.6, ridgePower: 1.0, scale: 120 },
  desert: { low: 6, high: 26, upland: 1.3, ridgePower: 1.2, scale: 140 },
  desert2: { low: 6, high: 30, upland: 1.3, ridgePower: 1.3, scale: 130 },
  mountain: { low: 16, high: 112, upland: 1.6, ridgePower: 2.0, scale: 95 },
  rainforest: { low: 8, high: 50, upland: 1.4, ridgePower: 1.15, scale: 110 },
  swamp: { low: 2, high: 6, upland: 1.0, ridgePower: 1.0, scale: 85 },
  subtropical: { low: 6, high: 44, upland: 1.4, ridgePower: 1.1, scale: 135 },
  mountainWoods: { low: 8, high: 56, upland: 1.6, ridgePower: 1.6, scale: 105 },
  woodlands: { low: 4, high: 48, upland: 1.6, ridgePower: 1.0, scale: 130 },
  haunted: { low: 6, high: 40, upland: 1.5, ridgePower: 1.35, scale: 100 },
};

const CLIMATE_TO_BIOME: Record<number, keyof typeof BIOME_DIALS> = {
  223: 'ocean',
  224: 'desert',
  225: 'desert2',
  226: 'mountain',
  227: 'rainforest',
  228: 'swamp',
  229: 'subtropical',
  230: 'mountainWoods',
  231: 'woodlands',
  232: 'haunted',
};

export interface ErosionTileCoord {
  tu: number;
  tv: number;
  fileName: string;
}

export interface RiverReach {
  id: number;
  cls: number;
  down: number;
  pts: Float32Array;
}

export interface RiverLake {
  gx: number;
  gy: number;
  r: number;
  level: number;
  /** Shore polygon as x, y pairs in ground samples. */
  outline: Float32Array;
}

export interface RiverNetIndex {
  reaches: RiverReach[];
  lakes: RiverLake[];
  tiles: Map<number, { segs: number[]; lakes: number[] }>;
}

export interface ForkLiveGroundOptions {
  targetId: TargetId;
  woods: WoodsFile | null;
  px: number;
  py: number;
  worldClimate: number;
  baseHeightmap: Float32Array;
  erosionTiles?: ReadonlyMap<string, Float32Array | null>;
  riverNet?: RiverNetIndex | null;
  forkConnected: boolean;
  hasLandforms: boolean;
}

export interface ForkLiveGroundResult {
  heightmap: Float32Array;
  classicHeightmap: Float32Array;
  waterMask: Uint8Array | null;
  modeSummary: string;
}

const smooth01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function cubicInterpolate(v0: number, v1: number, v2: number, v3: number, frac: number): number {
  const a = v3 - v2 - (v0 - v1);
  const b = v0 - v1 - a;
  const c = v2 - v0;
  return a * frac * frac * frac + b * frac * frac + c * frac + v1;
}

function reliefLift(low: number): number {
  const capped = low < LOW_TOP ? low : LOW_TOP;
  const e = capped - LANDFORM_KNEE;
  if (e <= 200) return 0;
  return 0.9 * e * smooth01((e - 200) / 700);
}

async function inflateDeflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Decodes a Bunnyfall ERO1 planar-predicted erosion delta tile into scaled world units. */
export async function decodeErosionTileAsync(bytes: Uint8Array): Promise<Float32Array | null> {
  if (!bytes || bytes.byteLength < EROSION_HEAD_BYTES) return null;
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== EROSION_MAGIC.charCodeAt(i)) return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint16(4, true) !== EROSION_R || dv.getUint16(6, true) !== EROSION_TILE) return null;
  const step = dv.getFloat32(12, true);
  const len = dv.getUint32(16, true);
  if (!Number.isFinite(step) || len <= 0 || EROSION_HEAD_BYTES + len > bytes.byteLength) return null;

  let raw: Uint8Array;
  try {
    raw = await inflateDeflateRaw(bytes.subarray(EROSION_HEAD_BYTES, EROSION_HEAD_BYTES + len));
  } catch {
    return null;
  }
  const n = EROSION_TILE + 1;
  if (raw.byteLength !== n * n * 2) return null;

  const p = new Int16Array(raw.buffer, raw.byteOffset, n * n);
  const q = new Int32Array(n * n);
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const a = x > 0 ? q[i - 1]! : 0;
      const b = y > 0 ? q[i - n]! : 0;
      const c = x > 0 && y > 0 ? q[i - n - 1]! : 0;
      q[i] = p[i]! + (a + b - c);
      out[i] = q[i]! * step;
    }
  }
  return out;
}

/** Lists the 1 to 4 ERO1 tile coordinates covering a map pixel. */
export function erosionTileCoordsForPixel(px: number, py: number): ErosionTileCoord[] {
  const u0 = px * EROSION_R;
  const u1 = (px + 1) * EROSION_R;
  const v0 = (MAX_MAP_PIXEL_Y - py) * EROSION_R;
  const v1 = (MAX_MAP_PIXEL_Y - py + 1) * EROSION_R;
  if (u1 < 0 || v1 < 0 || u0 > BAY_U || v0 > BAY_V) return [];

  const tu0 = Math.max(0, Math.floor(u0 / EROSION_TILE));
  const tu1 = Math.max(0, Math.floor(u1 / EROSION_TILE));
  const tv0 = Math.max(0, Math.floor(v0 / EROSION_TILE));
  const tv1 = Math.max(0, Math.floor(v1 / EROSION_TILE));

  const seen = new Set<string>();
  const out: ErosionTileCoord[] = [];
  for (let tu = tu0; tu <= tu1; tu++) {
    for (let tv = tv0; tv <= tv1; tv++) {
      const fileName = `${tu}_${tv}.bin`;
      if (seen.has(fileName)) continue;
      seen.add(fileName);
      out.push({ tu, tv, fileName });
    }
  }
  return out;
}

/** Bilinearly samples loaded ERO1 erosion deltas for a heightmap sample inside pixel (px, py). */
export function sampleErosionTiles(
  tiles: ReadonlyMap<string, Float32Array | null>,
  px: number,
  py: number,
  lx: number,
  ly: number,
): number {
  const span = TERRAIN_HEIGHTMAP_DIM - 1;
  const u = px * EROSION_R + (lx / span) * EROSION_R;
  const v = (MAX_MAP_PIXEL_Y - py) * EROSION_R + (ly / span) * EROSION_R;
  if (!(u >= 0 && v >= 0 && u <= BAY_U && v <= BAY_V)) return 0;

  const tu = Math.floor(u / EROSION_TILE);
  const tv = Math.floor(v / EROSION_TILE);
  const tile = tiles.get(`${tu}_${tv}.bin`) ?? tiles.get(`${tu},${tv}`);
  if (!tile) return 0;

  const xu = Math.max(0, Math.min(EROSION_TILE - 1e-4, u - tu * EROSION_TILE));
  const yv = Math.max(0, Math.min(EROSION_TILE - 1e-4, v - tv * EROSION_TILE));
  const ix = Math.floor(xu);
  const iy = Math.floor(yv);
  const fx = xu - ix;
  const fy = yv - iy;
  const n = EROSION_TILE + 1;
  const i = iy * n + ix;
  const d00 = tile[i] ?? 0;
  const d10 = tile[i + 1] ?? d00;
  const d01 = tile[i + n] ?? d00;
  const d11 = tile[i + n + 1] ?? d10;
  return (d00 * (1 - fx) + d10 * fx) * (1 - fy) + (d01 * (1 - fx) + d11 * fx) * fy;
}

const riverTileKey = (tu: number, tv: number): number => tu * 65536 + tv;

/** Decodes a Bunnyfall RIV1 river network binary into a per-pixel spatial lookup index. */
export async function decodeRiversAsync(bytes: Uint8Array): Promise<RiverNetIndex | null> {
  if (!bytes || bytes.byteLength < RIVER_HEAD_BYTES) return null;
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== RIVER_MAGIC.charCodeAt(i)) return null;
  }
  const hv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const expectedLen = hv.getUint32(4, true);
  if (expectedLen <= 0 || expectedLen > 256 * 1024 * 1024) return null;

  let raw: Uint8Array;
  try {
    raw = await inflateDeflateRaw(bytes.subarray(RIVER_HEAD_BYTES));
  } catch {
    return null;
  }
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  let o = 0;
  const u8 = () => dv.getUint8(o++);
  const u32 = () => {
    const v = dv.getUint32(o, true);
    o += 4;
    return v;
  };
  const i32 = () => {
    const v = dv.getInt32(o, true);
    o += 4;
    return v;
  };
  const f32 = () => {
    const v = dv.getFloat32(o, true);
    o += 4;
    return v;
  };

  const reaches: RiverReach[] = [];
  const nReaches = u32();
  for (let i = 0; i < nReaches; i++) {
    const cls = u8();
    const down = i32();
    const m = u32();
    const pts = new Float32Array(5 * m);
    for (let k = 0; k < pts.length; k++) pts[k] = f32();
    reaches.push({ id: i, cls, down, pts });
  }

  const nFalls = u32();
  o += nFalls * 36;

  const lakes: RiverLake[] = [];
  const nLakes = u32();
  for (let i = 0; i < nLakes; i++) {
    const gx = f32();
    const gy = f32();
    const r = f32();
    const level = f32();
    const m = u32();
    const outline = new Float32Array(2 * m);
    for (let k = 0; k < outline.length; k++) outline[k] = f32();
    lakes.push({ gx, gy, r, level, outline });
  }

  const tiles = new Map<number, { segs: number[]; lakes: number[] }>();
  const ensureCell = (tu: number, tv: number) => {
    const k = riverTileKey(tu, tv);
    let cell = tiles.get(k);
    if (!cell) {
      cell = { segs: [], lakes: [] };
      tiles.set(k, cell);
    }
    return cell;
  };

  const pad = 20;
  for (let ri = 0; ri < reaches.length; ri++) {
    const p = reaches[ri]!.pts;
    const segCount = Math.trunc(p.length / 5) - 1;
    for (let si = 0; si < segCount; si++) {
      const a = 5 * si;
      const b = a + 5;
      const code = (ri << 16) | (si & 0xffff);
      const x0 = Math.floor((Math.min(p[a]!, p[b]!) - pad) / RIVER_TILE);
      const x1 = Math.floor((Math.max(p[a]!, p[b]!) + pad) / RIVER_TILE);
      const y0 = Math.floor((Math.min(p[a + 1]!, p[b + 1]!) - pad) / RIVER_TILE);
      const y1 = Math.floor((Math.max(p[a + 1]!, p[b + 1]!) + pad) / RIVER_TILE);
      for (let tu = x0; tu <= x1; tu++) {
        for (let tv = y0; tv <= y1; tv++) {
          ensureCell(tu, tv).segs.push(code);
        }
      }
    }
  }

  for (let li = 0; li < lakes.length; li++) {
    const l = lakes[li]!;
    const rPad = l.r * 1.5 + pad;
    const x0 = Math.floor((l.gx - rPad) / RIVER_TILE);
    const x1 = Math.floor((l.gx + rPad) / RIVER_TILE);
    const y0 = Math.floor((l.gy - rPad) / RIVER_TILE);
    const y1 = Math.floor((l.gy + rPad) / RIVER_TILE);
    for (let tu = x0; tu <= x1; tu++) {
      for (let tv = y0; tv <= y1; tv++) {
        ensureCell(tu, tv).lakes.push(li);
      }
    }
  }

  return { reaches, lakes, tiles };
}

/** 0 inside the polygon by the even-odd rule, else the distance to its nearest edge. */
function lakeShoreDistance(o: Float32Array, gx: number, gy: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) {
    const xi = o[i]!, yi = o[i + 1]!, ux = o[j]! - xi, uy = o[j + 1]! - yi;
    if ((yi > gy) !== (o[j + 1]! > gy) && gx < (ux * (gy - yi)) / uy + xi) inside = !inside;
    const lenSq = ux * ux + uy * uy;
    const s = lenSq > 0 ? Math.max(0, Math.min(1, ((gx - xi) * ux + (gy - yi) * uy) / lenSq)) : 0;
    best = Math.min(best, Math.hypot(gx - xi - ux * s, gy - yi - uy * s));
  }
  return inside ? 0 : best;
}

/** Evaluates nearest RIV1 channel bed and water mask coverage at sample (lx, ly) of pixel (px, py). */
export function sampleRiverPixelEffect(
  net: RiverNetIndex,
  px: number,
  py: number,
  lx: number,
  ly: number,
): { water: boolean; bedScaled: number; bankWeight: number } {
  const gx = px * RIVER_TILE + lx;
  const gy = (MAX_MAP_PIXEL_Y - py) * RIVER_TILE + ly;
  const cell = net.tiles.get(riverTileKey(Math.floor(gx / RIVER_TILE), Math.floor(gy / RIVER_TILE)));
  if (!cell) return { water: false, bedScaled: 0, bankWeight: 0 };

  let water = false;
  let bestDist = Infinity;
  let bedScaled = 0;
  let bankWeight = 0;

  for (let i = 0; i < cell.segs.length; i++) {
    const code = cell.segs[i]!;
    const p = net.reaches[code >>> 16]!.pts;
    const a = 5 * (code & 0xffff);
    const b = a + 5;
    const ux = p[b]! - p[a]!;
    const uy = p[b + 1]! - p[a + 1]!;
    const lenSq = ux * ux + uy * uy;
    const s = lenSq > 0 ? Math.max(0, Math.min(1, ((gx - p[a]!) * ux + (gy - p[a + 1]!) * uy) / lenSq)) : 0;
    const d = Math.hypot(gx - (p[a]! + ux * s), gy - (p[a + 1]! + uy * s));
    const halfW = (p[a + 2]! + (p[b + 2]! - p[a + 2]!) * s) * 0.5;
    const bed = p[a + 3]! + (p[b + 3]! - p[a + 3]!) * s;
    if (d <= halfW) {
      water = true;
      if (d < bestDist) {
        bestDist = d;
        bedScaled = bed;
        bankWeight = 1;
      }
    } else if (d <= halfW + 5.5 && d < bestDist) {
      bestDist = d;
      bedScaled = bed;
      bankWeight = smooth01(1 - (d - halfW) / 5.5);
    }
  }

  for (let i = 0; i < cell.lakes.length; i++) {
    const l = net.lakes[cell.lakes[i]!]!;
    // Distance outside the shore; 0 inside it.
    const d = lakeShoreDistance(l.outline, gx, gy);
    if (d === 0) {
      water = true;
      bedScaled = bankWeight > 0 ? Math.min(bedScaled, l.level - 1.2) : l.level - 1.2;
      bankWeight = 1;
    } else if (d <= 4.5) {
      const w = smooth01(1 - d / 4.5);
      if (w > bankWeight) {
        bankWeight = w;
        bedScaled = l.level - 1.2;
      }
    }
  }

  return { water, bedScaled, bankWeight };
}

function sampleBiomeHills(gx: number, gy: number, macro: number, low: number, dial: BiomeHillDial, isDfo: boolean): number {
  const e = macro - LANDFORM_KNEE;
  if (e <= 0) return 0;
  const wx = gx + (perlinNoise(gx / 32 + 5.2, gy / 32 + 1.3) * 2 - 1) * 5.0;
  const wy = gy + (perlinNoise(gx / 32 + 9.7, gy / 32 + 3.1) * 2 - 1) * 5.0;
  const region = smooth01((perlinNoise(gx / 150 + 31.7, gy / 150 + 57.3) - 0.3) / 0.4);
  const up = smooth01((low - LANDFORM_KNEE) / 700);
  const n1 = perlinNoise(wx / (dial.scale * 0.16) + 1.1, wy / (dial.scale * 0.16) + 4.7) * 2 - 1;
  const n2 = perlinNoise(wx / (dial.scale * 0.065) + 8.3, wy / (dial.scale * 0.065) + 2.4) * 2 - 1;
  let raw = n1 * 0.72 + n2 * 0.28;
  if (dial.ridgePower > 1.05) {
    const ridged = 1 - Math.abs(raw);
    raw = (Math.pow(ridged, dial.ridgePower) - 0.38) * (isDfo ? 1.55 : 1.3);
  }
  const amp = (dial.low + (dial.high - dial.low) * region) * (1 + (dial.upland - 1) * up);
  const coastEase = smooth01(e / (1.25 * dial.high * dial.upland));
  return raw * amp * coastEase;
}

/** Computes the exact whole-pixel average across all 129x129 heightmap samples. */
export function calcWholePixelAvg(heightmap: Float32Array): number {
  if (heightmap.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < heightmap.length; i++) {
    sum += heightmap[i]!;
  }
  return sum / heightmap.length;
}

/** Applies target-fork live terrain shaping and river/erosion overlays onto a pixel heightmap. */
export function applyForkLiveGround(opts: ForkLiveGroundOptions): ForkLiveGroundResult {
  const { targetId, woods, px, py, worldClimate, baseHeightmap, erosionTiles, riverNet, forkConnected, hasLandforms } = opts;
  const hDim = TERRAIN_HEIGHTMAP_DIM;
  const classicHeightmap = new Float32Array(baseHeightmap);

  if (targetId === 'dfu') {
    return {
      heightmap: new Float32Array(baseHeightmap),
      classicHeightmap,
      waterMask: null,
      modeSummary: forkConnected ? 'DFU Live Ground' : 'DFU (ARENA2 Classic Base)',
    };
  }

  if (!forkConnected) {
    const label = targetId === 'bunnyfall' ? 'Bunnyfall Not Linked (ARENA2 Base)' : 'DFO Not Linked (ARENA2 Base)';
    return {
      heightmap: new Float32Array(baseHeightmap),
      classicHeightmap,
      waterMask: null,
      modeSummary: label,
    };
  }

  const out = new Float32Array(baseHeightmap.length);
  const waterSamples = riverNet ? new Uint8Array(hDim * hDim) : null;
  const shm = woods ? woods.getHeightMapValuesRange1Dim(px - 2, py - 2, 4) : null;
  const shmAt = (r: number, c: number) => (shm ? shm[r + c * 4]! : 0);
  const dial = BIOME_DIALS[CLIMATE_TO_BIOME[worldClimate] ?? 'woodlands'] ?? BIOME_DIALS.woodlands!;
  const hasErosion = Boolean(erosionTiles && erosionTiles.size > 0);
  const useHills = hasLandforms || targetId === 'dfo';
  const span = hDim - 1;
  const ox = px * span;
  const oy = (MAX_MAP_PIXEL_Y - py) * span;

  for (let x = 0; x < hDim; x++) {
    const sfracx = x / span;
    for (let y = 0; y < hDim; y++) {
      const idx = x * hDim + y;
      const macro = baseHeightmap[idx]! * TERRAIN_MAX_HEIGHT;
      if (!(macro > LANDFORM_KNEE)) {
        out[idx] = baseHeightmap[idx]!;
        continue;
      }

      let low = macro * 0.72;
      if (shm) {
        const sfracy = y / span;
        const bx1 = cubicInterpolate(shmAt(0, 3), shmAt(1, 3), shmAt(2, 3), shmAt(3, 3), sfracx);
        const bx2 = cubicInterpolate(shmAt(0, 2), shmAt(1, 2), shmAt(2, 2), shmAt(3, 2), sfracx);
        const bx3 = cubicInterpolate(shmAt(0, 1), shmAt(1, 1), shmAt(2, 1), shmAt(3, 1), sfracx);
        const bx4 = cubicInterpolate(shmAt(0, 0), shmAt(1, 0), shmAt(2, 0), shmAt(3, 0), sfracx);
        low = cubicInterpolate(bx1, bx2, bx3, bx4, sfracy) * BASE_HEIGHT_SCALE;
      }

      const gx = ox + x;
      const gy = oy + y;
      let shaped = macro + (useHills ? reliefLift(low) + sampleBiomeHills(gx, gy, macro, low, dial, targetId === 'dfo') : 0);
      if (hasErosion && erosionTiles) {
        shaped += sampleErosionTiles(erosionTiles, px, py, x, y);
      }
      if (riverNet && waterSamples) {
        const riv = sampleRiverPixelEffect(riverNet, px, py, x, y);
        if (riv.bankWeight > 0) {
          shaped += (riv.bedScaled - shaped) * riv.bankWeight;
        }
        if (riv.water) {
          waterSamples[idx] = 1;
        }
      }
      const floorH = Math.min(macro + reliefLift(low), LANDFORM_FLOOR);
      if (shaped < floorH) shaped = floorH;
      out[idx] = Math.max(0, shaped / TERRAIN_MAX_HEIGHT);
    }
  }

  let waterMask: Uint8Array | null = null;
  if (waterSamples) {
    waterMask = new Uint8Array(TERRAIN_TILE_DIM * TERRAIN_TILE_DIM);
    for (let ty = 0; ty < TERRAIN_TILE_DIM; ty++) {
      for (let tx = 0; tx < TERRAIN_TILE_DIM; tx++) {
        const w =
          waterSamples[tx * hDim + ty]! |
          waterSamples[(tx + 1) * hDim + ty]! |
          waterSamples[tx * hDim + ty + 1]! |
          waterSamples[(tx + 1) * hDim + ty + 1]!;
        if (w) waterMask[ty * TERRAIN_TILE_DIM + tx] = 1;
      }
    }
  }

  const feats: string[] = [];
  if (hasErosion) feats.push('Erosion');
  if (riverNet) feats.push('Rivers');
  if (useHills) feats.push('Landforms');
  const name = targetId === 'bunnyfall' ? 'Bunnyfall' : 'DFO';
  return {
    heightmap: out,
    classicHeightmap,
    waterMask,
    modeSummary: `${name} Live Ground${feats.length > 0 ? ` (${feats.join(' + ')})` : ''}`,
  };
}
