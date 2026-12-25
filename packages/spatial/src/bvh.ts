import type { Vec3 } from '@astrolabe/core';
import type { Aabb3 } from './types.ts';

interface BvhNode {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  left: number;
  right: number;
  start: number;
  count: number;
}

export interface BvhTriHit {
  t: number;
  triIndex: number;
  point: Vec3;
  normal: Vec3;
  tri: [Vec3, Vec3, Vec3];
}

const MAX_LEAF_TRIS = 8;

function rayIntersectsAabbBounds(
  origin: Vec3,
  dir: Vec3,
  minX: number, minY: number, minZ: number,
  maxX: number, maxY: number, maxZ: number,
  maxDist: number,
): boolean {
  let tmin = 0;
  let tmax = maxDist;
  const mins = [minX, minY, minZ];
  const maxs = [maxX, maxY, maxZ];
  for (let axis = 0; axis < 3; axis++) {
    const o = origin[axis]!;
    const d = dir[axis]!;
    const lo = mins[axis]!;
    const hi = maxs[axis]!;
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return false;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return false;
  }
  return tmax >= 0;
}

export function intersectTriangle(
  origin: Vec3,
  dir: Vec3,
  v0: Vec3,
  v1: Vec3,
  v2: Vec3,
  cullBackfaces = false,
): { t: number; normal: Vec3 } | null {
  const e1x = v1[0] - v0[0];
  const e1y = v1[1] - v0[1];
  const e1z = v1[2] - v0[2];
  const e2x = v2[0] - v0[0];
  const e2y = v2[1] - v0[1];
  const e2z = v2[2] - v0[2];

  const px = dir[1] * e2z - dir[2] * e2y;
  const py = dir[2] * e2x - dir[0] * e2z;
  const pz = dir[0] * e2y - dir[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (cullBackfaces ? det <= 1e-7 : Math.abs(det) < 1e-7) return null;

  const invDet = 1 / det;
  const tx = origin[0] - v0[0];
  const ty = origin[1] - v0[1];
  const tz = origin[2] - v0[2];
  const u = (tx * px + ty * py + tz * pz) * invDet;
  if (u < -1e-4 || u > 1 + 1e-4) return null;

  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * invDet;
  if (v < -1e-4 || u + v > 1 + 1e-4) return null;

  const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
  if (t <= 0.001) return null;

  const nx = e1y * e2z - e1z * e2y;
  const ny = e1z * e2x - e1x * e2z;
  const nz = e1x * e2y - e1y * e2x;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return { t, normal: [nx / nl, ny / nl, nz / nl] };
}

export function computeBounds(positions: Float32Array): Aabb3 {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i]!;
    const y = positions[i + 1]!;
    const z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/** Indexed triangle BVH supporting fast sliced raycasts and vertical column queries. */
export class TriangleBvh {
  readonly positions: Float32Array;
  readonly indices: Uint32Array;
  readonly triCount: number;
  private readonly order: Uint32Array;
  private readonly centroids: Float32Array;
  private readonly nodes: BvhNode[] = [];

  constructor(positions: Float32Array, indices: Uint32Array) {
    this.positions = positions;
    this.indices = indices;
    this.triCount = Math.floor(indices.length / 3);
    this.order = new Uint32Array(this.triCount);
    this.centroids = new Float32Array(this.triCount * 3);
    for (let t = 0; t < this.triCount; t++) {
      this.order[t] = t;
      const i0 = indices[t * 3]! * 3;
      const i1 = indices[t * 3 + 1]! * 3;
      const i2 = indices[t * 3 + 2]! * 3;
      this.centroids[t * 3] = (positions[i0]! + positions[i1]! + positions[i2]!) / 3;
      this.centroids[t * 3 + 1] = (positions[i0 + 1]! + positions[i1 + 1]! + positions[i2 + 1]!) / 3;
      this.centroids[t * 3 + 2] = (positions[i0 + 2]! + positions[i1 + 2]! + positions[i2 + 2]!) / 3;
    }
    if (this.triCount > 0) {
      this.buildNode(0, this.triCount);
    }
  }

  private buildNode(start: number, count: number): number {
    const nodeIdx = this.nodes.length;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let k = start; k < start + count; k++) {
      const t = this.order[k]!;
      const cx = this.centroids[t * 3]!;
      const cy = this.centroids[t * 3 + 1]!;
      const cz = this.centroids[t * 3 + 2]!;
      if (cx < cMinX) cMinX = cx;
      if (cy < cMinY) cMinY = cy;
      if (cz < cMinZ) cMinZ = cz;
      if (cx > cMaxX) cMaxX = cx;
      if (cy > cMaxY) cMaxY = cy;
      if (cz > cMaxZ) cMaxZ = cz;

      for (let v = 0; v < 3; v++) {
        const vi = this.indices[t * 3 + v]! * 3;
        const px = this.positions[vi]!;
        const py = this.positions[vi + 1]!;
        const pz = this.positions[vi + 2]!;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (pz < minZ) minZ = pz;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        if (pz > maxZ) maxZ = pz;
      }
    }

    const node: BvhNode = {
      minX, minY, minZ, maxX, maxY, maxZ,
      left: -1, right: -1, start, count,
    };
    this.nodes.push(node);
    if (count <= MAX_LEAF_TRIS) return nodeIdx;

    const spanX = cMaxX - cMinX;
    const spanY = cMaxY - cMinY;
    const spanZ = cMaxZ - cMinZ;
    const axis = spanX >= spanY && spanX >= spanZ ? 0 : spanY >= spanZ ? 1 : 2;
    const mid = (axis === 0 ? cMinX + cMaxX : axis === 1 ? cMinY + cMaxY : cMinZ + cMaxZ) * 0.5;

    let leftEnd = start;
    for (let k = start; k < start + count; k++) {
      const t = this.order[k]!;
      if (this.centroids[t * 3 + axis]! <= mid) {
        const tmp = this.order[leftEnd]!;
        this.order[leftEnd] = t;
        this.order[k] = tmp;
        leftEnd++;
      }
    }
    const split = leftEnd === start || leftEnd === start + count ? start + (count >> 1) : leftEnd;
    node.left = this.buildNode(start, split - start);
    node.right = this.buildNode(split, start + count - split);
    return nodeIdx;
  }

  raycast(
    origin: Vec3,
    dir: Vec3,
    opts?: { maxDist?: number; maxY?: number; minY?: number; cullBackfaces?: boolean },
  ): BvhTriHit | null {
    if (this.nodes.length === 0) return null;
    const maxDist = opts?.maxDist ?? Infinity;
    const maxY = opts?.maxY ?? Infinity;
    const minY = opts?.minY ?? -Infinity;
    const cullBackfaces = opts?.cullBackfaces ?? false;
    let bestT = maxDist;
    let best: BvhTriHit | null = null;
    const stack: number[] = [0];

    while (stack.length > 0) {
      const node = this.nodes[stack.pop()!]!;
      if (node.minY > maxY || node.maxY < minY) continue;
      if (
        !rayIntersectsAabbBounds(
          origin,
          dir,
          node.minX, node.minY, node.minZ,
          node.maxX, Math.min(node.maxY, maxY), node.maxZ,
          bestT,
        )
      ) {
        continue;
      }

      if (node.left < 0) {
        for (let k = node.start; k < node.start + node.count; k++) {
          const tIdx = this.order[k]!;
          const i0 = this.indices[tIdx * 3]! * 3;
          const i1 = this.indices[tIdx * 3 + 1]! * 3;
          const i2 = this.indices[tIdx * 3 + 2]! * 3;
          const v0: Vec3 = [this.positions[i0]!, this.positions[i0 + 1]!, this.positions[i0 + 2]!];
          const v1: Vec3 = [this.positions[i1]!, this.positions[i1 + 1]!, this.positions[i1 + 2]!];
          const v2: Vec3 = [this.positions[i2]!, this.positions[i2 + 1]!, this.positions[i2 + 2]!];
          const hit = intersectTriangle(origin, dir, v0, v1, v2, cullBackfaces);
          if (!hit || hit.t >= bestT) continue;
          const pt: Vec3 = [
            origin[0] + dir[0] * hit.t,
            origin[1] + dir[1] * hit.t,
            origin[2] + dir[2] * hit.t,
          ];
          if (pt[1] > maxY || pt[1] < minY) continue;
          bestT = hit.t;
          best = { t: hit.t, triIndex: tIdx, point: pt, normal: hit.normal, tri: [v0, v1, v2] };
        }
      } else {
        stack.push(node.right, node.left);
      }
    }
    return best;
  }

  queryAabb(min: Vec3, max: Vec3, visitor: (triIndex: number) => void): void {
    if (this.nodes.length === 0) return;
    const stack: number[] = [0];
    while (stack.length > 0) {
      const node = this.nodes[stack.pop()!]!;
      if (
        node.maxX < min[0] || node.minX > max[0] ||
        node.maxY < min[1] || node.minY > max[1] ||
        node.maxZ < min[2] || node.minZ > max[2]
      ) {
        continue;
      }
      if (node.left < 0) {
        for (let k = node.start; k < node.start + node.count; k++) {
          visitor(this.order[k]!);
        }
      } else {
        stack.push(node.right, node.left);
      }
    }
  }
}
