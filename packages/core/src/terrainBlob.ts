/** Binary heightmap codec for StageGround { mode: 'land' } stored in BlobStore. */
export interface TerrainBlobData {
  gridX: number;
  gridZ: number;
  cellSize: number;
  baseY: number;
  heights: Float32Array;
  splats: Uint8Array;
}

export type TerrainBrushMode = 'raise' | 'lower' | 'smooth' | 'flatten';

export interface TerrainBrushSpec {
  mode: TerrainBrushMode;
  radiusM: number;
  strength: number;
  targetHeight?: number;
}

const MAGIC = 0x444e4c41; // 'ALND' little-endian
const HEADER_BYTES = 16;

export function createFlatTerrainData(
  gridX = 33,
  gridZ = 33,
  cellSize = 2,
  baseY = 0,
): TerrainBlobData {
  const gx = Math.max(2, Math.min(257, Math.trunc(gridX)));
  const gz = Math.max(2, Math.min(257, Math.trunc(gridZ)));
  const heights = new Float32Array(gx * gz);
  heights.fill(baseY);
  const splats = new Uint8Array(gx * gz);
  return { gridX: gx, gridZ: gz, cellSize: Math.max(0.25, cellSize), baseY, heights, splats };
}

export function encodeTerrainBlob(data: TerrainBlobData): Uint8Array {
  const count = data.gridX * data.gridZ;
  if (data.heights.length !== count || data.splats.length !== count) {
    throw new Error(`Terrain data length mismatch: expected ${count} cells.`);
  }
  const bytes = new Uint8Array(HEADER_BYTES + count * 4 + count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  view.setUint32(0, MAGIC, true);
  view.setUint16(4, data.gridX, true);
  view.setUint16(6, data.gridZ, true);
  view.setFloat32(8, data.cellSize, true);
  view.setFloat32(12, data.baseY, true);
  for (let i = 0; i < count; i++) {
    view.setFloat32(HEADER_BYTES + i * 4, data.heights[i]!, true);
  }
  bytes.set(data.splats, HEADER_BYTES + count * 4);
  return bytes;
}

export function decodeTerrainBlob(bytes: Uint8Array): TerrainBlobData {
  if (bytes.byteLength < HEADER_BYTES) {
    throw new Error('Terrain blob is truncated.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC) {
    throw new Error('Terrain blob has an invalid ALND header.');
  }
  const gridX = view.getUint16(4, true);
  const gridZ = view.getUint16(6, true);
  const cellSize = view.getFloat32(8, true);
  const baseY = view.getFloat32(12, true);
  const count = gridX * gridZ;
  const expected = HEADER_BYTES + count * 5;
  if (gridX < 2 || gridZ < 2 || bytes.byteLength < expected) {
    throw new Error('Terrain blob payload is invalid or truncated.');
  }
  const heights = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    heights[i] = view.getFloat32(HEADER_BYTES + i * 4, true);
  }
  const splats = new Uint8Array(bytes.subarray(HEADER_BYTES + count * 4, HEADER_BYTES + count * 5));
  return { gridX, gridZ, cellSize, baseY, heights, splats };
}

/** Bilinearly samples terrain height in meters at world (worldX, worldZ). */
export function sampleTerrainHeight(
  data: TerrainBlobData,
  worldX: number,
  worldZ: number,
  origin: readonly [number, number] = [0, 0],
): number {
  const fx = Math.max(0, Math.min(data.gridX - 1.0001, (worldX - origin[0]) / data.cellSize));
  const fz = Math.max(0, Math.min(data.gridZ - 1.0001, (worldZ - origin[1]) / data.cellSize));
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(data.gridX - 1, x0 + 1);
  const z1 = Math.min(data.gridZ - 1, z0 + 1);
  const tx = fx - x0;
  const tz = fz - z0;
  const h00 = data.heights[z0 * data.gridX + x0]!;
  const h10 = data.heights[z0 * data.gridX + x1]!;
  const h01 = data.heights[z1 * data.gridX + x0]!;
  const h11 = data.heights[z1 * data.gridX + x1]!;
  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz;
}

/** Applies one brush stroke cleanly without mutating the caller's TerrainBlobData. */
export function applyTerrainBrush(
  data: TerrainBlobData,
  worldX: number,
  worldZ: number,
  origin: readonly [number, number],
  brush: TerrainBrushSpec,
): { data: TerrainBlobData; modifiedCells: number } {
  const radius = Math.max(0.25, brush.radiusM);
  const strength = Math.max(0.01, Math.min(4.0, brush.strength));
  const nextHeights = new Float32Array(data.heights);
  const nextSplats = new Uint8Array(data.splats);
  let modifiedCells = 0;

  const targetH = brush.targetHeight ?? sampleTerrainHeight(data, worldX, worldZ, origin);
  const minX = Math.max(0, Math.floor((worldX - radius - origin[0]) / data.cellSize));
  const maxX = Math.min(data.gridX - 1, Math.ceil((worldX + radius - origin[0]) / data.cellSize));
  const minZ = Math.max(0, Math.floor((worldZ - radius - origin[1]) / data.cellSize));
  const maxZ = Math.min(data.gridZ - 1, Math.ceil((worldZ + radius - origin[1]) / data.cellSize));

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const cx = origin[0] + x * data.cellSize;
      const cz = origin[1] + z * data.cellSize;
      const dist = Math.hypot(cx - worldX, cz - worldZ);
      if (dist > radius) continue;
      const falloff = Math.cos(((dist / radius) * Math.PI) / 2);
      const w = falloff * falloff;
      const idx = z * data.gridX + x;
      const prev = data.heights[idx]!;
      let next = prev;

      if (brush.mode === 'raise') {
        next = prev + strength * w;
      } else if (brush.mode === 'lower') {
        next = prev - strength * w;
      } else if (brush.mode === 'flatten') {
        const blend = Math.min(1, strength * 0.5 * w);
        next = prev + (targetH - prev) * blend;
      } else if (brush.mode === 'smooth') {
        let sum = 0;
        let count = 0;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= data.gridX || nz >= data.gridZ) continue;
            sum += data.heights[nz * data.gridX + nx]!;
            count++;
          }
        }
        const avg = count > 0 ? sum / count : prev;
        const blend = Math.min(1, strength * 0.5 * w);
        next = prev + (avg - prev) * blend;
      }

      const clamped = Math.max(data.baseY - 64, Math.min(data.baseY + 128, next));
      if (Math.abs(clamped - prev) > 1e-5) {
        nextHeights[idx] = clamped;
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
