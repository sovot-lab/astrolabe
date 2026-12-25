import { ClassicBsa, parseArch3dRaw, type RawArch3dPoint, type RawArch3dRecord } from '@astrolabe/core';
import type { Arch3dMeshData } from './types.ts';

const POINT_DIVISOR = 256.0;
const CORNER_ANGLE = 0.001;

function cornerPointIndices(pts: readonly RawArch3dPoint[]): number[] {
  const n = pts.length;
  if (n < 3) return [];
  const corners: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    const c = pts[(i + 2) % n]!;
    const corner = (i + 1) % n;
    const l0x = b.x - a.x;
    const l0y = b.y - a.y;
    const l0z = b.z - a.z;
    const l1x = c.x - a.x;
    const l1y = c.y - a.y;
    const l1z = c.z - a.z;
    const m0 = Math.hypot(l0x, l0y, l0z);
    const m1 = Math.hypot(l1x, l1y, l1z);
    if (m0 === 0 || m1 === 0) continue;
    const cosAngle = Math.max(-1, Math.min(1, (l0x * l1x + l0y * l1y + l0z * l1z) / (m0 * m1)));
    if (Math.acos(cosAngle) > CORNER_ANGLE) {
      corners.push(corner);
    }
  }
  return corners.length >= 3 ? corners : pts.map((_, idx) => idx);
}

/** Triangulates ARCH3D record bytes for collision; the binary record is read by the core ARCH3D reader. */
export function parseArch3dSpatialMesh(bytes: Uint8Array, modelId: number): Arch3dMeshData | null {
  let raw: RawArch3dRecord;
  try {
    raw = parseArch3dRaw(bytes, modelId);
  } catch {
    return null;
  }
  const positions: number[] = [];
  const indices: number[] = [];
  for (const plane of raw.planes) {
    const polyPts = plane.vertices.map((v) => raw.points[v.point]!);
    if (polyPts.length < 3) continue;
    const corners = polyPts.length === 3 ? [0, 1, 2] : cornerPointIndices(polyPts);
    if (corners.length < 3) continue;

    const firstVert = positions.length / 3;
    for (const cIdx of corners) {
      const pt = polyPts[cIdx]!;
      positions.push(pt.x / POINT_DIVISOR, -pt.y / POINT_DIVISOR, pt.z / POINT_DIVISOR);
    }
    for (let k = 1; k + 1 < corners.length; k++) {
      indices.push(firstVert, firstVert + k + 1, firstVert + k);
    }
  }

  if (positions.length === 0 || indices.length === 0) return null;
  return { modelId, positions, indices };
}

/** Builds a cached ARCH3D.BSA model lookup function for headless SpatialWorld queries. */
export function createArch3dMeshLookup(
  arch3dBsaBytes: Uint8Array,
): (modelId: number) => Arch3dMeshData | null {
  let bsa: ClassicBsa | null = null;
  try {
    bsa = ClassicBsa.fromBytes(arch3dBsaBytes);
  } catch {
    bsa = null;
  }

  const cache = new Map<number, Arch3dMeshData | null>();
  return (modelId: number): Arch3dMeshData | null => {
    const cached = cache.get(modelId);
    if (cached !== undefined) return cached;
    const record = bsa?.recordById(modelId);
    const mesh = record ? parseArch3dSpatialMesh(record, modelId) : null;
    cache.set(modelId, mesh);
    return mesh;
  };
}
