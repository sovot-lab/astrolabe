import type { StageSkyboxPreset } from '../stageTypes.ts';

export const WOODS_MAP_WIDTH = 1000;
export const WOODS_MAP_HEIGHT = 500;
const WOODS_CELL_COUNT = WOODS_MAP_WIDTH * WOODS_MAP_HEIGHT;

export const TERRAIN_HEIGHTMAP_DIM = 129;
export const TERRAIN_TILE_DIM = 128;
const TILE_DATA_DIM = TERRAIN_TILE_DIM + 1;
export const TERRAIN_MAX_HEIGHT = 1539;
export const TERRAIN_STREAM_SCALE = 1.25;
export const TERRAIN_SIZE_METRES = 32768 * 0.025;
export const TERRAIN_TILE_METRES = TERRAIN_SIZE_METRES / TERRAIN_TILE_DIM;

const BASE_HEIGHT_SCALE = 8;
const NOISE_MAP_SCALE = 4;
const EXTRA_NOISE_SCALE = 10;
const SCALED_OCEAN_ELEVATION = Math.fround(3.4 * BASE_HEIGHT_SCALE);
const SCALED_BEACH_ELEVATION = Math.fround(5.0 * BASE_HEIGHT_SCALE);
const BEACH_JITTER = 1.5;
const TILE_NOISE_SEED = 417028;
const MAX_WORLD_TILE_COORD_Z = 64000;
const MAX_NATURE_STEEPNESS = 50;
const SLOPE_SINK_RATIO = 70;
const NATURE_CLEARANCE = 4;

export interface LocationTileRect {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface TerrainNaturePlacement {
  record: number;
  x: number;
  y: number;
  z: number;
}

/** Scenic Iliac Bay map pixels used when an outdoor stage has unset (0, 0) coordinates. */
export const DEFAULT_CLIMATE_PIXELS: Record<StageSkyboxPreset, { pixelX: number; pixelY: number }> = {
  temperate: { pixelX: 109, pixelY: 158 },
  desert: { pixelX: 397, pixelY: 343 },
  mountain: { pixelX: 958, pixelY: 450 },
  swamp: { pixelX: 566, pixelY: 298 },
  night_stars: { pixelX: 109, pixelY: 158 },
  aurbic: { pixelX: 109, pixelY: 158 },
  abyss_void: { pixelX: 958, pixelY: 450 },
  crimson_storm: { pixelX: 958, pixelY: 450 },
  dungeon_dark: { pixelX: 109, pixelY: 158 },
  custom_dome: { pixelX: 109, pixelY: 158 },
};

const F32_SCRATCH = new Float32Array(1);
const U32_SCRATCH = new Uint32Array(F32_SCRATCH.buffer);

function wangHash(n: number): number {
  let x = ((n ^ 61) ^ (n >>> 16)) >>> 0;
  x = (x * 9) >>> 0;
  x = (x ^ (x >>> 4)) >>> 0;
  x = Math.imul(x, 0x27d4eb2d) >>> 0;
  return (x ^ (x >>> 15)) >>> 0;
}

/** Deterministic Unity.Mathematics-compatible PRNG matching live beach and foliage seeds. */
export class UMRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
    this.nextState();
  }

  static createFromIndex(index: number): UMRandom {
    return new UMRandom(wangHash((index + 62) >>> 0));
  }

  private nextState(): number {
    const t = this.state;
    let s = this.state;
    s = (s ^ (s << 13)) >>> 0;
    s = (s ^ (s >>> 17)) >>> 0;
    s = (s ^ (s << 5)) >>> 0;
    this.state = s;
    return t;
  }

  nextFloat(): number {
    U32_SCRATCH[0] = (0x3f800000 | (this.nextState() >>> 9)) >>> 0;
    return F32_SCRATCH[0]! - 1.0;
  }

  nextFloatRange(min: number, max: number): number {
    return Math.fround(Math.fround(this.nextFloat() * Math.fround(max - min)) + min);
  }

  nextIntRange(min: number, max: number): number {
    const range = BigInt(max - min);
    return Number((BigInt(this.nextState()) * range) >> 32n) + min;
  }
}

const PERLIN_PERM = new Uint8Array(512);
{
  const perm = [
    151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225,
    140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10, 23, 190, 6, 148,
    247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32,
    57, 177, 33, 88, 237, 149, 56, 87, 174, 20, 125, 136, 171, 168, 68, 175,
    74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122,
    60, 211, 133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54,
    65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208, 89, 18, 169,
    200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64,
    52, 217, 226, 250, 124, 123, 5, 202, 38, 147, 118, 126, 255, 82, 85, 212,
    207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213,
    119, 248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9,
    129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232, 178, 185, 112, 104,
    218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241,
    81, 51, 145, 235, 249, 14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157,
    184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205, 93,
    222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
  ];
  for (let i = 0; i < 256; i++) {
    PERLIN_PERM[i] = perm[i]!;
    PERLIN_PERM[i + 256] = perm[i]!;
  }
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad(hash: number, x: number, y: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : 0;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** Improved 2D Perlin noise remapped to [0, 1]. */
export function perlinNoise(x: number, y: number): number {
  const ix = Math.floor(x) & 255;
  const iy = Math.floor(y) & 255;
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const u = fade(fx);
  const v = fade(fy);
  const a = PERLIN_PERM[ix]! + iy;
  const b = PERLIN_PERM[ix + 1]! + iy;
  const x1 = grad(PERLIN_PERM[a]!, fx, fy) * (1 - u) + grad(PERLIN_PERM[b]!, fx - 1, fy) * u;
  const x2 = grad(PERLIN_PERM[a + 1]!, fx, fy - 1) * (1 - u) + grad(PERLIN_PERM[b + 1]!, fx - 1, fy - 1) * u;
  return (x1 + (x2 - x1) * v + 1) * 0.5;
}

/** Parses ARENA2/WOODS.WLD terrain elevation heightmaps and 5x5 detail blocks. */
export class WoodsFile {
  private readonly bytes: Uint8Array;
  private readonly dataOffsets: Uint32Array;
  private readonly heightMap: Uint8Array;

  private constructor(bytes: Uint8Array, dataOffsets: Uint32Array, heightMap: Uint8Array) {
    this.bytes = bytes;
    this.dataOffsets = dataOffsets;
    this.heightMap = heightMap;
  }

  static fromBytes(bytes: Uint8Array): WoodsFile {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(4, true);
    const height = view.getUint32(8, true);
    if (width * height !== WOODS_CELL_COUNT) {
      throw new Error(`Invalid WOODS.WLD dimensions ${width}x${height}`);
    }
    const heightMapOffset = view.getUint32(28, true);
    const dataOffsets = new Uint32Array(WOODS_CELL_COUNT);
    let pos = 32 + 28 * 4;
    for (let i = 0; i < WOODS_CELL_COUNT; i++, pos += 4) {
      dataOffsets[i] = view.getUint32(pos, true);
    }
    const heightMap = bytes.subarray(heightMapOffset, heightMapOffset + WOODS_CELL_COUNT);
    return new WoodsFile(bytes, dataOffsets, heightMap);
  }

  getHeightMapValue(px: number, py: number): number {
    const x = Math.max(0, Math.min(WOODS_MAP_WIDTH - 1, Math.trunc(px)));
    const y = Math.max(0, Math.min(WOODS_MAP_HEIGHT - 1, Math.trunc(py)));
    return this.heightMap[y * WOODS_MAP_WIDTH + x]!;
  }

  getHeightMapValuesRange1Dim(px: number, py: number, dim: number): Uint8Array {
    const dst = new Uint8Array(dim * dim);
    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        dst[x + y * dim] = this.getHeightMapValue(px + x, py + y);
      }
    }
    return dst;
  }

  private getLargeMapData(px: number, py: number): number[][] {
    const cx = Math.max(0, Math.min(WOODS_MAP_WIDTH - 1, Math.trunc(px)));
    const cy = Math.max(0, Math.min(WOODS_MAP_HEIGHT - 1, Math.trunc(py)));
    const pos = this.dataOffsets[cy * WOODS_MAP_WIDTH + cx]! + 22;
    const data: number[][] = Array.from({ length: 5 }, () => new Array<number>(5).fill(0));
    for (let y = 0; y < 5; y++) {
      for (let x = 0; x < 5; x++) {
        data[x]![y] = this.bytes[pos + y * 5 + x] ?? 0;
      }
    }
    return data;
  }

  getLargeHeightMapValuesRange(px: number, py: number, dim: number): Uint8Array {
    const len = 3;
    const side = dim * len;
    const dst = new Uint8Array(side * side);
    for (let y = 0; y < dim; y++) {
      for (let x = 0; x < dim; x++) {
        const src = this.getLargeMapData(px + x, py - y);
        const startX = x * len;
        const startY = y * len;
        for (let iy = 1; iy < 4; iy++) {
          for (let ix = 1; ix < 4; ix++) {
            dst[(startY + iy - 1) * side + (startX + ix - 1)] = src[ix]![4 - iy]!;
          }
        }
      }
    }
    return dst;
  }
}

function cubicInterpolate(v0: number, v1: number, v2: number, v3: number, frac: number): number {
  const a = v3 - v2 - (v0 - v1);
  const b = v0 - v1 - a;
  const c = v2 - v0;
  return a * frac * frac * frac + b * frac * frac + c * frac + v1;
}

function getNoise(x: number, y: number, frequency: number, amplitude: number, persistence: number, octaves: number): number {
  let finalValue = 0;
  let freq = frequency;
  let amp = amplitude;
  for (let i = 0; i < octaves; i++) {
    finalValue += perlinNoise(x * freq, y * freq) * amp;
    freq *= 2.0;
    amp *= persistence;
  }
  return Math.min(1, Math.max(0, finalValue));
}

function getNoiseSigned(x: number, y: number, frequency: number, amplitude: number, persistence: number, octaves: number, seed: number): number {
  let finalValue = 0;
  let freq = frequency;
  let amp = amplitude;
  for (let i = 0; i < octaves; i++) {
    finalValue += perlinNoise(seed + x * freq, seed + y * freq) * amp;
    freq *= 2.0;
    amp *= persistence;
  }
  return Math.min(1, Math.max(-1, finalValue));
}

/** Generates the normalized 129x129 heightmap for a world pixel from WOODS.WLD. */
export function generatePixelHeightmap(woods: WoodsFile, px: number, py: number): Float32Array {
  const hDim = TERRAIN_HEIGHTMAP_DIM;
  const div = (hDim - 1) / 3;
  const shm = woods.getHeightMapValuesRange1Dim(px - 2, py - 2, 4);
  const lhm = woods.getLargeHeightMapValuesRange(px - 1, py, 3);
  const shmAt = (r: number, c: number) => shm[r + c * 4]!;
  const lhmAt = (r: number, c: number) => lhm[r + c * 9]!;
  const data = new Float32Array(hDim * hDim);

  for (let x = 0; x < hDim; x++) {
    const sfracx = x / (hDim - 1);
    const ix = Math.floor(x / div);
    const fracx = (x - ix * div) / div;
    for (let y = 0; y < hDim; y++) {
      const sfracy = y / (hDim - 1);
      const bx1 = cubicInterpolate(shmAt(0, 3), shmAt(1, 3), shmAt(2, 3), shmAt(3, 3), sfracx);
      const bx2 = cubicInterpolate(shmAt(0, 2), shmAt(1, 2), shmAt(2, 2), shmAt(3, 2), sfracx);
      const bx3 = cubicInterpolate(shmAt(0, 1), shmAt(1, 1), shmAt(2, 1), shmAt(3, 1), sfracx);
      const bx4 = cubicInterpolate(shmAt(0, 0), shmAt(1, 0), shmAt(2, 0), shmAt(3, 0), sfracx);
      const baseHeight = cubicInterpolate(bx1, bx2, bx3, bx4, sfracy);

      const iy = Math.floor(y / div);
      const fracy = (y - iy * div) / div;
      const nx1 = cubicInterpolate(lhmAt(ix, iy), lhmAt(ix + 1, iy), lhmAt(ix + 2, iy), lhmAt(ix + 3, iy), fracx);
      const nx2 = cubicInterpolate(lhmAt(ix, iy + 1), lhmAt(ix + 1, iy + 1), lhmAt(ix + 2, iy + 1), lhmAt(ix + 3, iy + 1), fracx);
      const nx3 = cubicInterpolate(lhmAt(ix, iy + 2), lhmAt(ix + 1, iy + 2), lhmAt(ix + 2, iy + 2), lhmAt(ix + 3, iy + 2), fracx);
      const nx4 = cubicInterpolate(lhmAt(ix, iy + 3), lhmAt(ix + 1, iy + 3), lhmAt(ix + 2, iy + 3), lhmAt(ix + 3, iy + 3), fracx);
      const noiseHeight = cubicInterpolate(nx1, nx2, nx3, nx4, fracy);

      const noisex = px * (hDim - 1) + x;
      const noisey = (WOODS_MAP_HEIGHT - py) * (hDim - 1) + y;
      const ground = getNoise(noisex, noisey, 0.3, 0.5, 0.5, 1) * getNoise(noisex, noisey, 0.9, 0.5, 0.5, 1) * EXTRA_NOISE_SCALE;

      let scaledHeight = baseHeight * BASE_HEIGHT_SCALE + noiseHeight * NOISE_MAP_SCALE + ground;
      if (scaledHeight < SCALED_OCEAN_ELEVATION) scaledHeight = SCALED_OCEAN_ELEVATION;
      data[x * hDim + y] = Math.min(1, Math.max(0, scaledHeight / TERRAIN_MAX_HEIGHT));
    }
  }
  return data;
}

/** Levels a location footprint smoothly into the surrounding heightmap. */
export function blendLocationTerrain(
  heightmap: Float32Array,
  avgHeight: number,
  rect: LocationTileRect,
): void {
  const hDim = TERRAIN_HEIGHTMAP_DIM;
  const xMin = rect.xMin / TERRAIN_TILE_DIM;
  const xMax = rect.xMax / TERRAIN_TILE_DIM;
  const yMin = rect.yMin / TERRAIN_TILE_DIM;
  const yMax = rect.yMax / TERRAIN_TILE_DIM;
  const leftScale = 1 / Math.max(1e-4, xMin);
  const rightScale = 1 / Math.max(1e-4, 1 - xMax);
  const topScale = 1 / Math.max(1e-4, yMin);
  const bottomScale = 1 / Math.max(1e-4, 1 - yMax);

  for (let y = 0; y < hDim; y++) {
    const v = y / (hDim - 1);
    const insideY = v >= yMin && v <= yMax;
    for (let x = 0; x < hDim; x++) {
      const u = x / (hDim - 1);
      const insideX = u >= xMin && u <= xMax;
      let strength = 0;
      if (insideX || insideY) {
        if (insideY && u <= xMin) strength = u * leftScale;
        else if (insideY && u >= xMax) strength = (1 - u) * rightScale;
        else if (insideX && v <= yMin) strength = v * topScale;
        else if (insideX && v >= yMax) strength = (1 - v) * bottomScale;
      } else {
        const xs = u <= xMin ? u * leftScale : u >= xMax ? (1 - u) * rightScale : 0;
        const ys = v <= yMin ? v * topScale : v >= yMax ? (1 - v) * bottomScale : 0;
        strength = xs * ys;
      }
      const idx = y + x * hDim;
      const h = heightmap[idx]!;
      heightmap[idx] = insideX && insideY ? avgHeight : h + (avgHeight - h) * strength;
    }
  }
}

function makeTileLookup(index: number, rotate: boolean, flip: boolean): number {
  let out = index;
  if (rotate) out += 64;
  if (flip) out += 128;
  return out;
}

function fillLookupRange(
  table: Uint8Array,
  baseStart: number,
  baseEnd: number,
  shapeStart: number,
  saddleIndex: number,
  reverse: boolean,
  offset: number,
): void {
  const entries = reverse
    ? [
        [baseStart, false, false], [shapeStart + 2, true, true], [shapeStart + 2, false, false], [shapeStart + 1, true, true],
        [shapeStart + 2, false, true], [shapeStart + 1, false, true], [saddleIndex, true, false], [shapeStart, true, true],
        [shapeStart + 2, true, false], [saddleIndex, false, false], [shapeStart + 1, false, false], [shapeStart, false, false],
        [shapeStart + 1, true, false], [shapeStart, false, true], [shapeStart, true, false], [baseEnd, false, false],
      ]
    : [
        [baseStart, false, false], [shapeStart, true, false], [shapeStart, false, true], [shapeStart + 1, true, false],
        [shapeStart, false, false], [shapeStart + 1, false, false], [saddleIndex, false, false], [shapeStart + 2, true, false],
        [shapeStart, true, true], [saddleIndex, true, false], [shapeStart + 1, false, true], [shapeStart + 2, false, true],
        [shapeStart + 1, true, true], [shapeStart + 2, false, false], [shapeStart + 2, true, true], [baseEnd, false, false],
      ];
  for (let i = 0; i < 16; i++) {
    const [idx, rot, flip] = entries[i] as [number, boolean, boolean];
    table[offset + i] = makeTileLookup(idx, rot, flip);
  }
}

const MARCH_LOOKUP = (() => {
  const t = new Uint8Array(64);
  fillLookupRange(t, 0, 1, 5, 48, false, 0);
  fillLookupRange(t, 2, 1, 10, 51, true, 16);
  fillLookupRange(t, 2, 3, 15, 53, false, 32);
  fillLookupRange(t, 3, 3, 15, 53, true, 48);
  return t;
})();

/** Runs the classic remake's marching squares over the terrain heightmap to fill tile indices and rot/flip flags. */
export function generatePixelTilemap(
  heightmap: Float32Array,
  px: number,
  py: number,
  tilemap = new Uint8Array(TERRAIN_TILE_DIM * TERRAIN_TILE_DIM),
): Uint8Array {
  const hDim = TERRAIN_HEIGHTMAP_DIM;
  const tdDim = TILE_DATA_DIM;
  const tDim = TERRAIN_TILE_DIM;
  const tileData = new Uint8Array(tdDim * tdDim);

  for (let i = 0; i < tileData.length; i++) {
    const x = i % tdDim;
    const y = Math.trunc(i / tdDim);
    const hx = Math.min(hDim - 1, Math.max(0, Math.trunc(hDim * (x / tdDim))));
    const hy = Math.min(hDim - 1, Math.max(0, Math.trunc(hDim * (y / tdDim))));
    const height = Math.fround(heightmap[hy + hx * hDim]! * TERRAIN_MAX_HEIGHT);
    if (height <= SCALED_OCEAN_ELEVATION) {
      tileData[i] = 0;
      continue;
    }
    const jitter = UMRandom.createFromIndex(i).nextFloatRange(-BEACH_JITTER, BEACH_JITTER);
    if (height <= Math.fround(SCALED_BEACH_ELEVATION + jitter)) {
      tileData[i] = 1;
      continue;
    }
    const lat = px * tDim + x;
    const lon = MAX_WORLD_TILE_COORD_Z - py * tDim + y;
    const w = getNoiseSigned(lat, lon, 0.05, 0.9, 0.4, 3, TILE_NOISE_SEED);
    tileData[i] = w < 0.5 ? 1 : w > 0.95 ? 3 : 2;
  }

  for (let i = 0; i < tDim * tDim; i++) {
    if (tilemap[i] !== 0) continue;
    const x = i % tDim;
    const y = Math.trunc(i / tDim);
    const tdIdx = x + y * tdDim;
    const b0 = tileData[tdIdx]!;
    const b1 = tileData[tdIdx + 1]!;
    const b2 = tileData[tdIdx + tdDim]!;
    const b3 = tileData[tdIdx + tdDim + 1]!;
    const shape = (b0 & 1) | ((b1 & 1) << 1) | ((b2 & 1) << 2) | ((b3 & 1) << 3);
    const ring = (b0 + b1 + b2 + b3) >> 2;
    tilemap[i] = MARCH_LOOKUP[shape | (ring << 4)]!;
  }
  return tilemap;
}

/** Deterministic classic-remake wilderness tree and rock scatter outside the location rectangle. */
export function layoutSurroundingNature(
  heightmap: Float32Array,
  tilemap: Uint8Array,
  opts: {
    px: number;
    py: number;
    rawWorldHeight: number;
    isDesert: boolean;
    locationRect: LocationTileRect | null;
  },
): TerrainNaturePlacement[] {
  const hDim = TERRAIN_HEIGHTMAP_DIM;
  const tDim = TERRAIN_TILE_DIM;
  const worldHeight = TERRAIN_MAX_HEIGHT * TERRAIN_STREAM_SCALE;
  const cell = TERRAIN_SIZE_METRES / (hDim - 1);
  const at = (x: number, y: number) => heightmap[x * hDim + y]! * worldHeight;

  const rect = opts.locationRect
    ? {
        xMin: opts.locationRect.xMin - NATURE_CLEARANCE,
        xMax: opts.locationRect.xMax + NATURE_CLEARANCE,
        yMin: opts.locationRect.yMin - NATURE_CLEARANCE,
        yMax: opts.locationRect.yMax + NATURE_CLEARANCE,
      }
    : null;

  const elevScale = Math.min(1.0, Math.max(0.4, opts.rawWorldHeight / 128));
  const climateScale = opts.isDesert ? 0.25 : 1.0;
  const chanceDirt = 0.2 * elevScale * climateScale;
  const chanceGrass = 0.9 * elevScale * climateScale;
  const chanceStone = 0.05 * elevScale * climateScale;

  const key = ((((opts.py << 16) >> 16) << 16) + ((opts.px << 16) >> 16)) >>> 0;
  const rng = new UMRandom(key === 0 ? 0x6e624eb7 : key);
  const flats: TerrainNaturePlacement[] = [];

  for (let y = 0; y < tDim; y++) {
    for (let x = 0; x < tDim; x++) {
      const hl = at(Math.max(0, x - 1), y);
      const hr = at(Math.min(hDim - 1, x + 1), y);
      const hd = at(x, Math.max(0, y - 1));
      const hu = at(x, Math.min(hDim - 1, y + 1));
      const steepness = Math.atan(Math.hypot((hr - hl) / (2 * cell), (hu - hd) / (2 * cell))) * (180 / Math.PI);
      if (steepness > MAX_NATURE_STEEPNESS) continue;
      if (rect && rect.xMin > 0 && rect.yMin > 0 && x >= rect.xMin && x < rect.xMax && y >= rect.yMin && y < rect.yMax) {
        continue;
      }
      const tile = tilemap[y * tDim + x]! & 0x3f;
      const roll = rng.nextFloatRange(0, 1);
      if (tile === 1) {
        if (roll > chanceDirt) continue;
      } else if (tile === 2) {
        if (roll > chanceGrass) continue;
      } else if (tile === 3) {
        if (roll > chanceStone) continue;
      } else {
        continue;
      }
      const hx = Math.min(hDim - 1, Math.max(0, Math.trunc(hDim * (x / tDim))));
      const hy = Math.min(hDim - 1, Math.max(0, Math.trunc(hDim * (y / tDim))));
      const sample = Math.fround(heightmap[hy + hx * hDim]! * TERRAIN_MAX_HEIGHT);
      if (sample < SCALED_BEACH_ELEVATION) continue;

      flats.push({
        record: rng.nextIntRange(1, 32),
        x: x * TERRAIN_TILE_METRES,
        y: at(x, y) - steepness / SLOPE_SINK_RATIO,
        z: y * TERRAIN_TILE_METRES,
      });
    }
  }
  return flats;
}
