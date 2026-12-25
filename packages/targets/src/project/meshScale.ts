import type { Vec3 } from '@astrolabe/core';

/** Scales mesh points by a node scale; face normals recomputed from the scaled points are the inverse-transpose normals. */
export function scaleMeshPoints<M extends { points: readonly Vec3[] }>(mesh: M, s: Vec3): M {
  if (s.every((v) => v === 1)) return mesh;
  return { ...mesh, points: mesh.points.map((p): Vec3 => [p[0] * s[0], p[1] * s[1], p[2] * s[2]]) };
}

const FNV_OFFSET = 0x811c9dc5;

/** Returns `base`, or `base` plus a short stable hash of `rawKey` (then a counter) when `base` is already taken. */
export function allocateMeshId(taken: readonly { id?: unknown }[], base: string, rawKey: string): string {
  const used = (id: string) => taken.some((m) => m.id === id);
  if (!used(base)) return base;
  let h = FNV_OFFSET;
  for (let i = 0; i < rawKey.length; i++) h = Math.imul(h ^ rawKey.charCodeAt(i), 0x01000193);
  const hashed = `${base}-${(h >>> 0).toString(16).padStart(8, '0').slice(0, 6)}`;
  let id = hashed;
  for (let n = 2; used(id); n++) id = `${hashed}-${n}`;
  return id;
}
