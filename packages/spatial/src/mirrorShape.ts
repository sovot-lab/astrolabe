import {
  buildPrimMesh,
  type DocComponent,
  type MeshComponent,
  type PrimComponent,
  type Vec3,
} from '@astrolabe/core';

/** The local plane a shape is reflected in before the node is turned to its mirrored heading. */
export type LocalMirrorAxis = 'x' | 'z';

const MIN_SLICE_DEG = (0.25 * 180) / Math.PI;

function isSliced(prim: PrimComponent): boolean {
  const [a, b] = prim.slice ?? [0, 360];
  return Math.abs(b - a) < 359.5 && prim.shape !== 'box' && prim.shape !== 'wedge' && prim.shape !== 'archway';
}

/** A wedge and a sliced round prim can only be reflected along local Z; the other prims use local X. */
export function primMirrorAxis(prim: PrimComponent): LocalMirrorAxis {
  return prim.shape === 'wedge' || isSliced(prim) ? 'z' : 'x';
}

function centroid(points: Vec3[], face: { points: number[] }): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  for (const i of face.points) for (let k = 0; k < 3; k++) sum[k as 0] += points[i]![k as 0] / face.points.length;
  return sum;
}

/** Moves per-face overrides to the faces that now sit where the mirrored originals were. */
function remapFaces(before: PrimComponent, after: PrimComponent, axis: LocalMirrorAxis): PrimComponent {
  if (!before.faceTextures && !before.faceUvs) return after;
  const src = buildPrimMesh(before);
  const dst = buildPrimMesh(after);
  const targets = dst.faces.map((f) => centroid(dst.points, f));
  const faceMap = src.faces.map((f) => {
    const c = centroid(src.points, f);
    c[axis === 'x' ? 0 : 2] *= -1;
    const distances = targets.map((t) => Math.hypot(t[0] - c[0], t[1] - c[1], t[2] - c[2]));
    return distances.indexOf(Math.min(...distances));
  });
  const move = <T>(rec: Record<number, T> | undefined): Record<number, T> | undefined =>
    rec && Object.fromEntries(Object.entries(rec).map(([i, v]) => [faceMap[Number(i)] ?? Number(i), v]));
  return {
    ...after,
    ...(before.faceTextures ? { faceTextures: move(before.faceTextures) } : {}),
    ...(before.faceUvs ? { faceUvs: move(before.faceUvs) } : {}),
  };
}

/** Reflects a prim's own shape: twist changes hand, and shear and slice follow the reflected axis. */
export function mirrorPrim(prim: PrimComponent): PrimComponent {
  const axis = primMirrorAxis(prim);
  const next: PrimComponent = { ...prim };
  if (prim.twist) next.twist = -prim.twist;
  if (prim.shear) next.shear = axis === 'x' ? [0 - prim.shear[0], prim.shear[1]] : [prim.shear[0], 0 - prim.shear[1]];
  if (isSliced(prim)) {
    const [a, b] = prim.slice!;
    const end = 360 - Math.min(a, b);
    next.slice = [end - Math.max(Math.abs(b - a), MIN_SLICE_DEG), end];
  }
  return remapFaces(prim, next, axis);
}

function mirrorMesh(mesh: MeshComponent): MeshComponent {
  return {
    ...mesh,
    points: mesh.points.map((p): Vec3 => [0 - p[0], p[1], p[2]]),
    faces: mesh.faces.map((f) => ({ ...f, points: [...f.points].reverse() })),
  };
}

export function mirrorShapeComponent(c: DocComponent): DocComponent {
  if (c.kind === 'prim') return mirrorPrim(c);
  if (c.kind === 'mesh') return mirrorMesh(c);
  return c;
}

/** True for a node whose geometry is stored elsewhere and so can only be turned, not reflected. */
export function cannotMirrorShape(components: readonly DocComponent[]): boolean {
  return components.some((c) => c.kind === 'archRef' || c.kind === 'poimMesh' || c.kind === 'rmbBlockRef');
}
