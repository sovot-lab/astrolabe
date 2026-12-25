import {
  applyMat3,
  decodePoimBlob,
  decodeTerrainBlob,
  nodeRotationMat3,
  type DocNode,
  type PoimMeshComponent,
  type PoimMeshData,
  type StageGround,
  type TerrainBlobData,
  type Vec3,
} from '@astrolabe/core';
import { computeBounds } from './bvh.ts';
import type { SpatialMeshInstance } from './types.ts';

/** Content-addressed blob lookup (SHA-256 hex to bytes), normally a project BlobStore. */
export type SpatialBlobGetter = (hash: string) => Uint8Array | undefined;

export const LAND_TERRAIN_INSTANCE_ID = '__land_terrain__';

function aabbColliderMesh(min: Vec3, max: Vec3): { positions: Float32Array; indices: Uint32Array } {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const positions = new Float32Array([
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ]);
  // Same winding as the viewport collider: +Y faces report an upward normal to floor queries.
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
    3, 6, 2, 3, 7, 6,
    0, 1, 5, 0, 5, 4,
  ]);
  return { positions, indices };
}

/**
 * Decodes a stage's ALND heightmap blob into one triangle collider, matching the viewport terrain mesh
 * (vertex grid at origin + (x, z) * cellSize, +Y winding). Returns null when the blob is missing or invalid.
 */
export function buildLandTerrainInstance(
  ground: Extract<StageGround, { mode: 'land' }>,
  bytes: Uint8Array | undefined,
  parentBlockId = '__stage_ground__',
): SpatialMeshInstance | null {
  if (!bytes || bytes.byteLength === 0) return null;
  let data: TerrainBlobData;
  try {
    data = decodeTerrainBlob(bytes);
  } catch {
    return null;
  }
  const gx = data.gridX;
  const gz = data.gridZ;
  const ox = Number.isFinite(ground.config.origin?.[0]) ? ground.config.origin[0] : 0;
  const oz = Number.isFinite(ground.config.origin?.[1]) ? ground.config.origin[1] : 0;
  const positions = new Float32Array(gx * gz * 3);
  for (let z = 0; z < gz; z++) {
    for (let x = 0; x < gx; x++) {
      const i = z * gx + x;
      const h = data.heights[i]!;
      positions[i * 3] = ox + x * data.cellSize;
      positions[i * 3 + 1] = Number.isFinite(h) ? h : data.baseY;
      positions[i * 3 + 2] = oz + z * data.cellSize;
    }
  }
  const indices = new Uint32Array((gx - 1) * (gz - 1) * 6);
  let out = 0;
  for (let z = 0; z < gz - 1; z++) {
    for (let x = 0; x < gx - 1; x++) {
      const i00 = z * gx + x;
      const i10 = i00 + 1;
      const i01 = i00 + gx;
      const i11 = i01 + 1;
      indices[out++] = i00;
      indices[out++] = i11;
      indices[out++] = i10;
      indices[out++] = i00;
      indices[out++] = i01;
      indices[out++] = i11;
    }
  }
  return {
    id: LAND_TERRAIN_INSTANCE_ID,
    nodeId: LAND_TERRAIN_INSTANCE_ID,
    parentBlockId,
    positions,
    indices,
    bounds: computeBounds(positions),
    isShellOrCeiling: true,
  };
}

/**
 * Decodes a poimMesh node's POIM blob into a world-space collider honoring physicsShape: 'prim' keeps the exact
 * visible triangles, 'box' and 'convex' use the world AABB, and 'none' adds nothing. Matches the viewport collider.
 */
export function buildPoimColliderInstance(
  node: DocNode,
  comp: PoimMeshComponent,
  bytes: Uint8Array | undefined,
  parentBlockId: string,
): SpatialMeshInstance | null {
  if (comp.physicsShape === 'none' || !bytes || bytes.byteLength === 0) return null;
  let mesh: PoimMeshData;
  try {
    mesh = decodePoimBlob(bytes);
  } catch {
    return null;
  }
  const vCount = Math.floor(mesh.positions.length / 3);
  if (vCount === 0 || mesh.indices.length < 3) return null;
  const rot = nodeRotationMat3(node);
  const world = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const p = applyMat3(rot, [mesh.positions[o]! * node.s[0], mesh.positions[o + 1]! * node.s[1], mesh.positions[o + 2]! * node.s[2]]);
    world[o] = node.t[0] + p[0];
    world[o + 1] = node.t[1] + p[1];
    world[o + 2] = node.t[2] + p[2];
  }
  const hidden = new Set<number>(comp.hiddenFaces ?? []);
  const tris: number[] = [];
  for (let k = 0; k + 2 < mesh.indices.length; k += 3) {
    if (hidden.has(k / 3)) continue;
    const a = mesh.indices[k]!, b = mesh.indices[k + 1]!, c = mesh.indices[k + 2]!;
    if (a >= vCount || b >= vCount || c >= vCount) continue;
    tris.push(a, b, c);
  }
  if (tris.length < 3) return null;
  const bounds = computeBounds(world);
  const base = { id: `${node.id}#poim`, nodeId: node.id, parentBlockId, isShellOrCeiling: false };
  if (comp.physicsShape === 'prim') {
    return { ...base, positions: world, indices: new Uint32Array(tris), bounds };
  }
  const box = aabbColliderMesh(bounds.min, bounds.max);
  return { ...base, positions: box.positions, indices: box.indices, bounds };
}
