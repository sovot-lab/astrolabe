import { decodeTerrainBlob, type AssetMode, type StageGround, type TerrainBlobData } from '@astrolabe/core';
import { computeBounds, DEFAULT_SPLAT_PALETTE, type SpatialMeshInstance } from '@astrolabe/spatial';
import type { StaticChunkData } from './chunkBatcher.ts';

const SPLAT_TINTS: ReadonlyArray<[number, number, number]> = [
  [1.0, 1.0, 1.0],
  [0.92, 0.86, 0.72],
  [0.8, 0.82, 0.86],
  [0.74, 0.86, 0.66],
];

function splatColor(splatIdx: number): [number, number, number] {
  const preset = SPLAT_TINTS[splatIdx];
  if (preset) return preset;
  const shift = ((splatIdx * 29) & 15) / 80;
  return [0.92 - shift, 0.9 - shift * 0.5, 0.84 + shift];
}

function clampSplatIndex(raw: number | undefined): number {
  if (raw === undefined || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(15, Math.floor(raw)));
}

/** Builds per-splat smooth-normal terrain chunks and one unified spatial floor collider from a land heightmap blob. */
export function buildLandTerrainChunks(
  ground: Extract<StageGround, { mode: 'land' }>,
  blobBytes: Uint8Array | undefined,
  opts?: { assetMode?: AssetMode; archive?: number; record?: number; parentBlockId?: string },
): { chunks: StaticChunkData[]; spatial: SpatialMeshInstance[] } {
  if (!blobBytes || blobBytes.byteLength === 0) {
    return { chunks: [], spatial: [] };
  }
  let data: TerrainBlobData;
  try {
    data = decodeTerrainBlob(blobBytes);
  } catch {
    return { chunks: [], spatial: [] };
  }

  const gx = data.gridX;
  const gz = data.gridZ;
  if (gx < 2 || gz < 2) {
    return { chunks: [], spatial: [] };
  }
  const cell = data.cellSize;
  const originX = ground.config.origin?.[0] ?? 0;
  const originZ = ground.config.origin?.[1] ?? 0;
  const mode: AssetMode = opts?.assetMode ?? 'fallback';

  const vCount = gx * gz;
  const allPositions = new Float32Array(vCount * 3);
  const allNormals = new Float32Array(vCount * 3);

  // Compute positions and smooth vertex normals over the full grid so normals match across splat seams.
  for (let z = 0; z < gz; z++) {
    for (let x = 0; x < gx; x++) {
      const idx = z * gx + x;
      allPositions[idx * 3] = originX + x * cell;
      allPositions[idx * 3 + 1] = data.heights[idx]!;
      allPositions[idx * 3 + 2] = originZ + z * cell;

      const hL = data.heights[z * gx + Math.max(0, x - 1)]!;
      const hR = data.heights[z * gx + Math.min(gx - 1, x + 1)]!;
      const hD = data.heights[Math.max(0, z - 1) * gx + x]!;
      const hU = data.heights[Math.min(gz - 1, z + 1) * gx + x]!;
      const dxSpan = x === 0 || x === gx - 1 ? cell : cell * 2;
      const dzSpan = z === 0 || z === gz - 1 ? cell : cell * 2;
      const nx = -(hR - hL) / dxSpan;
      const ny = 1;
      const nz = -(hU - hD) / dzSpan;
      const nl = Math.hypot(nx, ny, nz) || 1;
      allNormals[idx * 3] = nx / nl;
      allNormals[idx * 3 + 1] = ny / nl;
      allNormals[idx * 3 + 2] = nz / nl;
    }
  }

  const cellCount = (gx - 1) * (gz - 1);
  const allIndices = new Uint32Array(cellCount * 6);
  const quadsBySplat = new Map<number, number[]>();
  let out = 0;
  for (let z = 0; z < gz - 1; z++) {
    for (let x = 0; x < gx - 1; x++) {
      const i00 = z * gx + x;
      const i10 = i00 + 1;
      const i01 = i00 + gx;
      const i11 = i01 + 1;
      // Outward +Y winding: front-facing under left-handed projection + gl.frontFace(gl.CW).
      allIndices[out++] = i00;
      allIndices[out++] = i11;
      allIndices[out++] = i10;
      allIndices[out++] = i00;
      allIndices[out++] = i01;
      allIndices[out++] = i11;

      const splatIdx = clampSplatIndex(data.splats[i00]);
      let bucket = quadsBySplat.get(splatIdx);
      if (!bucket) {
        bucket = [];
        quadsBySplat.set(splatIdx, bucket);
      }
      bucket.push(i00, i11, i10, i00, i01, i11);
    }
  }

  const sortedSplats = [...quadsBySplat.keys()].sort((a, b) => a - b);
  const chunks: StaticChunkData[] = [];

  for (const splatIdx of sortedSplats) {
    const quadIndices = quadsBySplat.get(splatIdx)!;
    const configEntry = ground.config.splatPalette?.[splatIdx];
    const presetEntry =
      DEFAULT_SPLAT_PALETTE.find((entry) => entry.index === splatIdx) ?? DEFAULT_SPLAT_PALETTE[splatIdx];
    const archive = configEntry?.dfTexture?.[0] ?? presetEntry?.dfTexture?.[0] ?? opts?.archive ?? 302;
    const record = configEntry?.dfTexture?.[1] ?? presetEntry?.dfTexture?.[1] ?? opts?.record ?? 2;
    const tileMeters = Math.max(0.5, configEntry?.tileMeters ?? presetEntry?.tileMeters ?? 4.0);
    const hasRealTexture = Boolean(configEntry?.dfTexture || presetEntry?.dfTexture);
    const tint: [number, number, number] = hasRealTexture
      ? [1.0, 1.0, 1.0]
      : (presetEntry?.fallbackColor ?? splatColor(splatIdx));

    // Compact vertex buffer in original grid order so single-splat terrains preserve grid indices.
    const usedVerts = new Uint8Array(vCount);
    for (let i = 0; i < quadIndices.length; i++) {
      usedVerts[quadIndices[i]!] = 1;
    }
    const remap = new Int32Array(vCount).fill(-1);
    let localCount = 0;
    for (let i = 0; i < vCount; i++) {
      if (usedVerts[i]) remap[i] = localCount++;
    }

    const positions = new Float32Array(localCount * 3);
    const normals = new Float32Array(localCount * 3);
    const uvs = new Float32Array(localCount * 2);
    const blockIndices = new Float32Array(localCount);
    const tints = new Float32Array(localCount * 3);

    for (let idx = 0; idx < vCount; idx++) {
      const dst = remap[idx]!;
      if (dst < 0) continue;
      const x = idx % gx;
      const z = Math.floor(idx / gx);
      positions[dst * 3] = allPositions[idx * 3]!;
      positions[dst * 3 + 1] = allPositions[idx * 3 + 1]!;
      positions[dst * 3 + 2] = allPositions[idx * 3 + 2]!;
      normals[dst * 3] = allNormals[idx * 3]!;
      normals[dst * 3 + 1] = allNormals[idx * 3 + 1]!;
      normals[dst * 3 + 2] = allNormals[idx * 3 + 2]!;
      uvs[dst * 2] = (x * cell) / tileMeters;
      uvs[dst * 2 + 1] = (z * cell) / tileMeters;
      blockIndices[dst] = 0;
      tints[dst * 3] = tint[0];
      tints[dst * 3 + 1] = tint[1];
      tints[dst * 3 + 2] = tint[2];
    }

    const indices = new Uint32Array(quadIndices.length);
    for (let i = 0; i < quadIndices.length; i++) {
      indices[i] = remap[quadIndices[i]!]!;
    }

    const textureKey = `${mode}:${archive}:${record}`;
    chunks.push({
      key: `land-terrain:${ground.terrainBlobHash}:s${splatIdx}:${textureKey}`,
      textureKey,
      archive,
      record,
      texelUv: false,
      alpha: 1,
      emissive: 0,
      isShellOrCeiling: true,
      editorOnly: false,
      walkOnly: false,
      positions,
      normals,
      uvs,
      blockIndices,
      tints,
      indices,
    });
  }

  const spatial: SpatialMeshInstance = {
    id: '__land_terrain__',
    nodeId: '__land_terrain__',
    parentBlockId: opts?.parentBlockId ?? '__stage_ground__',
    positions: allPositions,
    indices: allIndices,
    bounds: computeBounds(allPositions),
    isShellOrCeiling: true,
  };

  return { chunks, spatial: [spatial] };
}
