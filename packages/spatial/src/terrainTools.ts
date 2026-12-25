import { sampleTerrainHeight, type TerrainBlobData, type Vec3 } from '@astrolabe/core';

export interface SplatPresetEntry {
  index: number;
  name: string;
  dfTexture: [number, number];
  tileMeters: number;
  fallbackColor: [number, number, number];
}

export interface NatureScatterPreset {
  id: 'trees' | 'bushes' | 'rocks';
  label: string;
  textureArchive: number;
  textureRecords: readonly number[];
  scaleRange: [number, number];
  minSpacingM: number;
}

export interface ScatterPlacement {
  position: Vec3;
  textureArchive: number;
  textureRecord: number;
  scale: number;
  yawDeg: number;
}

/**
 * Authentic ARENA2 ground splat presets.
 * Archive 302 holds temperate terrain, archive 103 holds mountain winter snow
 * (archive 402 is swamp terrain), and archive 2 holds desert terrain.
 */
export const DEFAULT_SPLAT_PALETTE: readonly SplatPresetEntry[] = [
  { index: 0, name: 'Grass', dfTexture: [302, 2], tileMeters: 4, fallbackColor: [52, 76, 42] },
  { index: 1, name: 'Dirt', dfTexture: [302, 1], tileMeters: 4, fallbackColor: [134, 100, 65] },
  { index: 2, name: 'Road', dfTexture: [302, 46], tileMeters: 4, fallbackColor: [115, 115, 115] },
  { index: 3, name: 'Rock', dfTexture: [302, 3], tileMeters: 4, fallbackColor: [80, 79, 81] },
  { index: 4, name: 'Snow', dfTexture: [103, 2], tileMeters: 4, fallbackColor: [207, 208, 217] },
  { index: 5, name: 'Sand', dfTexture: [2, 1], tileMeters: 4, fallbackColor: [185, 141, 93] },
];

/**
 * Verified non-empty temperate woodland billboard records from ARENA2 TEXTURE.504.
 * Record 0 is a 2x2 empty placeholder and is excluded from all presets.
 */
export const NATURE_SCATTER_PRESETS: readonly NatureScatterPreset[] = [
  {
    id: 'trees',
    label: 'Trees',
    textureArchive: 504,
    textureRecords: [12, 13, 14, 15, 16, 17, 18, 25, 30],
    scaleRange: [0.85, 1.35],
    minSpacingM: 4.5,
  },
  {
    id: 'bushes',
    label: 'Bushes',
    textureArchive: 504,
    textureRecords: [6, 7, 8, 9, 10, 19, 23, 29],
    scaleRange: [0.75, 1.25],
    minSpacingM: 1.8,
  },
  {
    id: 'rocks',
    label: 'Rocks',
    textureArchive: 504,
    textureRecords: [1, 3, 4, 5, 20, 26, 27, 28],
    scaleRange: [0.7, 1.4],
    minSpacingM: 2.2,
  },
];

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paints splat indices within radiusM without mutating the caller's TerrainBlobData. */
export function applyTerrainSplatBrush(
  data: TerrainBlobData,
  worldX: number,
  worldZ: number,
  origin: readonly [number, number],
  opts: { splatIndex: number; radiusM: number },
): { data: TerrainBlobData; modifiedCells: number } {
  const radius = Math.max(0.25, opts.radiusM);
  const rawSplat = Number.isFinite(opts.splatIndex) ? Math.trunc(opts.splatIndex) : 0;
  const splatIndex = Math.max(0, Math.min(15, rawSplat));

  const nextHeights = new Float32Array(data.heights);
  const nextSplats = new Uint8Array(data.splats);
  let modifiedCells = 0;

  const minX = Math.max(0, Math.floor((worldX - radius - origin[0]) / data.cellSize));
  const maxX = Math.min(data.gridX - 1, Math.ceil((worldX + radius - origin[0]) / data.cellSize));
  const minZ = Math.max(0, Math.floor((worldZ - radius - origin[1]) / data.cellSize));
  const maxZ = Math.min(data.gridZ - 1, Math.ceil((worldZ + radius - origin[1]) / data.cellSize));

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const cx = origin[0] + x * data.cellSize;
      const cz = origin[1] + z * data.cellSize;
      if (Math.hypot(cx - worldX, cz - worldZ) > radius) continue;
      const idx = z * data.gridX + x;
      if (nextSplats[idx] !== splatIndex) {
        nextSplats[idx] = splatIndex;
        modifiedCells++;
      }
    }
  }

  return {
    data: {
      gridX: data.gridX,
      gridZ: data.gridZ,
      cellSize: data.cellSize,
      baseY: data.baseY,
      heights: nextHeights,
      splats: nextSplats,
    },
    modifiedCells,
  };
}

/** Deterministically generates spaced billboard placements snapped to terrain height. */
export function generateScatterPlacements(
  data: TerrainBlobData,
  origin: readonly [number, number],
  worldX: number,
  worldZ: number,
  opts: {
    preset: 'trees' | 'bushes' | 'rocks';
    radiusM: number;
    count: number;
    minSpacingM?: number;
    seed?: number;
    textureArchive?: number;
    textureRecords?: number[];
  },
): ScatterPlacement[] {
  const targetCount = Math.max(0, Math.trunc(opts.count));
  if (targetCount === 0) return [];

  const preset =
    NATURE_SCATTER_PRESETS.find((entry) => entry.id === opts.preset) ?? NATURE_SCATTER_PRESETS[0]!;
  const radius = Math.max(0.25, opts.radiusM);
  const minSpacing = Math.max(0, opts.minSpacingM ?? preset.minSpacingM);
  const minSpacingSq = minSpacing * minSpacing;
  const textureArchive = opts.textureArchive ?? preset.textureArchive;
  const textureRecords =
    opts.textureRecords && opts.textureRecords.length > 0 ? opts.textureRecords : preset.textureRecords;
  const [scaleMin, scaleMax] = preset.scaleRange;
  const rng = mulberry32(opts.seed ?? 1337);

  const boundMinX = origin[0];
  const boundMaxX = origin[0] + (data.gridX - 1) * data.cellSize;
  const boundMinZ = origin[1];
  const boundMaxZ = origin[1] + (data.gridZ - 1) * data.cellSize;

  const placements: ScatterPlacement[] = [];
  const maxAttempts = Math.max(targetCount * 16, 64);

  for (let attempt = 0; attempt < maxAttempts && placements.length < targetCount; attempt++) {
    const angle = rng() * Math.PI * 2;
    const dist = Math.sqrt(rng()) * radius;
    const x = Math.max(boundMinX, Math.min(boundMaxX, worldX + Math.cos(angle) * dist));
    const z = Math.max(boundMinZ, Math.min(boundMaxZ, worldZ + Math.sin(angle) * dist));

    if (minSpacing > 0) {
      let tooClose = false;
      for (let i = 0; i < placements.length; i++) {
        const existing = placements[i]!;
        const dx = x - existing.position[0];
        const dz = z - existing.position[2];
        if (dx * dx + dz * dz < minSpacingSq) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
    }

    const recordIdx = Math.floor(rng() * textureRecords.length);
    const textureRecord = textureRecords[recordIdx]!;
    const scale = scaleMin + rng() * (scaleMax - scaleMin);
    const yawDeg = rng() * 360;
    const y = sampleTerrainHeight(data, x, z, origin);

    placements.push({
      position: [x, y, z],
      textureArchive,
      textureRecord,
      scale,
      yawDeg,
    });
  }

  return placements;
}
