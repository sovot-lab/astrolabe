import { applyMat3, METRES_PER_UNIT, type Arch3dMesh, type Mat3, type Vec3 } from '@astrolabe/core';

/** World-space triangles that share one texture. */
export interface TriData {
  pos: readonly number[];
  norm: readonly number[];
  uv: ArrayLike<number>;
  idx: readonly number[];
}

export interface TriAccumulator {
  pos: number[];
  norm: number[];
  uv: number[];
  blockIdx: number[];
  tint: number[];
  idx: number[];
}

/** Appends triangles to a chunk, rebasing indices and tagging each vertex with its block and tint. */
export function appendTris(acc: TriAccumulator, data: TriData, blockIdx: number, tint: readonly [number, number, number]): void {
  const vBase = acc.pos.length / 3;
  const vCount = data.pos.length / 3;
  for (let i = 0; i < data.pos.length; i++) acc.pos.push(data.pos[i]!);
  for (let i = 0; i < data.norm.length; i++) acc.norm.push(data.norm[i]!);
  for (let i = 0; i < data.uv.length; i++) acc.uv.push(data.uv[i]!);
  for (let i = 0; i < vCount; i++) {
    acc.blockIdx.push(blockIdx);
    acc.tint.push(tint[0], tint[1], tint[2]);
  }
  for (let i = 0; i < data.idx.length; i++) acc.idx.push(vBase + data.idx[i]!);
}

/** Places an ARCH3D model in the world and calls `push` once per non-empty textured submesh. */
export function forEachArchSubMesh(
  mesh: Arch3dMesh,
  rot: Mat3,
  t: Vec3,
  scale: Vec3,
  push: (sub: Arch3dMesh['subMeshes'][number], data: TriData) => void,
): void {
  const pos: number[] = [];
  const norm: number[] = [];
  const inverse = (s: number) => (Math.abs(s) > 1e-5 ? 1 / s : 1);
  const [isx, isy, isz] = [inverse(scale[0]), inverse(scale[1]), inverse(scale[2])];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const rp = applyMat3(rot, [
      mesh.positions[i]! * METRES_PER_UNIT * scale[0],
      mesh.positions[i + 1]! * METRES_PER_UNIT * scale[1],
      mesh.positions[i + 2]! * METRES_PER_UNIT * scale[2],
    ]);
    pos.push(t[0] + rp[0], t[1] + rp[1], t[2] + rp[2]);
    const snx = mesh.normals[i]! * isx;
    const sny = mesh.normals[i + 1]! * isy;
    const snz = mesh.normals[i + 2]! * isz;
    const snl = Math.hypot(snx, sny, snz) || 1;
    const rn = applyMat3(rot, [snx / snl, sny / snl, snz / snl]);
    norm.push(rn[0], rn[1], rn[2]);
  }
  for (const sub of mesh.subMeshes) {
    const idx = Array.from(mesh.indices.slice(sub.startIndex, sub.startIndex + sub.primitiveCount * 3));
    if (idx.length > 0) push(sub, { pos, norm, uv: mesh.uvs, idx });
  }
}
