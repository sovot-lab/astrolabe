import type { Vec3 } from '@astrolabe/core';

/** Plan-view (XZ) overlap tests between the walking body's disc and mesh triangles. */
export function distToSegmentSqXZ(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-8) {
    const dx = px - ax;
    const dz = pz - az;
    return dx * dx + dz * dz;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return dx * dx + dz * dz;
}

export function pointInTriXZ(px: number, pz: number, x0: number, z0: number, x1: number, z1: number, x2: number, z2: number): boolean {
  const d0 = (px - x1) * (z0 - z1) - (x0 - x1) * (pz - z1);
  const d1 = (px - x2) * (z1 - z2) - (x1 - x2) * (pz - z2);
  const d2 = (px - x0) * (z2 - z0) - (x2 - x0) * (pz - z0);
  const hasNeg = d0 < -0.02 || d1 < -0.02 || d2 < -0.02;
  const hasPos = d0 > 0.02 || d1 > 0.02 || d2 > 0.02;
  return !(hasNeg && hasPos);
}

/** Keeps the part of a convex polygon on one side of the horizontal plane at height `y`. */
function clipAtY(poly: readonly Vec3[], y: number, sign: 1 | -1): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const da = (a[1] - y) * sign;
    const db = (b[1] - y) * sign;
    if (da >= 0) out.push(a);
    if (da * db < 0) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

/** True when the part of the triangle between heights lo and hi lies over the disc. */
export function bandTouchesDiscXZ(px: number, pz: number, r: number, lo: number, hi: number, tri: readonly Vec3[]): boolean {
  const poly = clipAtY(clipAtY(tri, lo, 1), hi, -1);
  let left = 0;
  let right = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    if (distToSegmentSqXZ(px, pz, a[0], a[2], b[0], b[2]) <= r * r) return true;
    // Exact side test: the tolerance in pointInTriXZ accepts far points for the slivers clipping produces.
    const side = (b[0] - a[0]) * (pz - a[2]) - (b[2] - a[2]) * (px - a[0]);
    if (side > 0) left++;
    else if (side < 0) right++;
  }
  return poly.length > 2 && (left === poly.length || right === poly.length);
}
