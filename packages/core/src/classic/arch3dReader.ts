/**
 * Daggerfall ARCH3D.BSA 3D Mesh Reader and Polygon Decomposer.
 * Ports arch3d.cpp and geometry/model_mesh.cpp (v2.5, v2.6, v2.7 records,
 * UV unpacking for modelId < 905, FaceUVTool UV matrix solver, and corner fan triangulation).
 */

import type { Arch3dFaceTriRange, Arch3dMesh, Arch3dSubMesh } from './arena2Types.ts';
import { ByteReader } from './bsaReader.ts';

export type Arch3dVersion = 'v2.5' | 'v2.6' | 'v2.7';

export interface RawArch3dPoint {
  x: number;
  y: number;
  z: number;
}

export interface RawArch3dPlaneVertex {
  point: number;
  u: number;
  v: number;
}

export interface RawArch3dPlane {
  texture: number;
  textureArchive: number;
  textureRecord: number;
  unknown1: number;
  unknown2: number;
  nx: number;
  ny: number;
  nz: number;
  vertices: RawArch3dPlaneVertex[];
}

export interface RawArch3dRecord {
  id: number;
  version: Arch3dVersion;
  radius: number;
  points: RawArch3dPoint[];
  planes: RawArch3dPlane[];
  bounds: {
    min: RawArch3dPoint;
    max: RawArch3dPoint;
  };
}

const POINT_SIZE = 12;
const NORMAL_SIZE = 12;
const PLANE_HEADER_SIZE = 8;
const PLANE_VERTEX_SIZE = 8;
const MAX_POINTS = 1 << 20;
const MAX_PLANES = 1 << 20;

const PACKED_UV_BELOW_ID = 905;
const POINT_DIVISOR = 256.0;
const TEXTURE_DIVISOR = 16.0;
const CORNER_ANGLE = 0.001;

export function parseArch3dRaw(bytes: Uint8Array, modelId: number): RawArch3dRecord {
  const v = new ByteReader(bytes);
  const versionStr = v.fixedString(0, 4);
  if (versionStr !== 'v2.7' && versionStr !== 'v2.6' && versionStr !== 'v2.5') {
    throw new Error(`ARCH3D model ${modelId}: unknown version '${versionStr}'`);
  }
  const version: Arch3dVersion = versionStr;

  const pointCount = v.i32(4);
  const planeCount = v.i32(8);
  const radius = v.u32(12);
  const pointListOffset = v.i32(48);
  const normalListOffset = v.i32(52);
  const planeListOffset = v.i32(60);

  if (pointCount < 0 || pointCount > MAX_POINTS || planeCount < 0 || planeCount > MAX_PLANES) {
    throw new Error(`ARCH3D model ${modelId}: implausible counts (${pointCount}, ${planeCount})`);
  }
  if (pointListOffset < 0 || normalListOffset < 0 || planeListOffset < 0) {
    throw new Error(`ARCH3D model ${modelId}: negative section offset`);
  }

  const points: RawArch3dPoint[] = [];
  for (let i = 0; i < pointCount; i++) {
    const at = pointListOffset + i * POINT_SIZE;
    points.push({
      x: v.i32(at),
      y: v.i32(at + 4),
      z: v.i32(at + 8),
    });
  }

  const bounds = {
    min: { x: 0, y: 0, z: 0 },
    max: { x: 0, y: 0, z: 0 },
  };
  if (points.length > 0) {
    const first = points[0]!;
    bounds.min = { ...first };
    bounds.max = { ...first };
    for (const p of points) {
      if (p.x < bounds.min.x) bounds.min.x = p.x;
      if (p.y < bounds.min.y) bounds.min.y = p.y;
      if (p.z < bounds.min.z) bounds.min.z = p.z;
      if (p.x > bounds.max.x) bounds.max.x = p.x;
      if (p.y > bounds.max.y) bounds.max.y = p.y;
      if (p.z > bounds.max.z) bounds.max.z = p.z;
    }
  }

  const offsetScale = version === 'v2.5' ? 3 : 1;
  let pos = planeListOffset;
  const planes: RawArch3dPlane[] = [];

  for (let p = 0; p < planeCount; p++) {
    const vertexCount = v.u8(pos);
    const unknown1 = v.u8(pos + 1);
    const texture = v.u16(pos + 2);
    const unknown2 = v.u32(pos + 4);
    pos += PLANE_HEADER_SIZE;

    const normalAt = normalListOffset + p * NORMAL_SIZE;
    const nx = v.i32(normalAt);
    const ny = v.i32(normalAt + 4);
    const nz = v.i32(normalAt + 8);

    const vertices: RawArch3dPlaneVertex[] = [];
    for (let vi = 0; vi < vertexCount; vi++) {
      const rawOffset = v.i32(pos);
      const u = v.i16(pos + 4);
      const vt = v.i16(pos + 6);
      pos += PLANE_VERTEX_SIZE;

      if (rawOffset < 0) {
        throw new Error(`ARCH3D model ${modelId}: negative point offset`);
      }
      const byteOffset = rawOffset * offsetScale;
      if (byteOffset % POINT_SIZE !== 0 || byteOffset / POINT_SIZE >= points.length) {
        throw new Error(
          `ARCH3D model ${modelId}: plane ${p} references point outside list (byteOffset=${byteOffset})`,
        );
      }
      vertices.push({
        point: byteOffset / POINT_SIZE,
        u,
        v: vt,
      });
    }

    planes.push({
      texture,
      textureArchive: texture >> 7,
      textureRecord: texture & 0x7f,
      unknown1,
      unknown2,
      nx,
      ny,
      nz,
      vertices,
    });
  }

  return {
    id: modelId,
    version,
    radius,
    points,
    planes,
    bounds,
  };
}

/**
 * Daggerfall Unity's UVunpack: undoes packing of out-of-range texture coordinates on models < 905.
 */
export function unpackArch3dUv(u: number): number {
  const u32 = u | 0;
  if (u32 > -14336 && u32 < 14336 && u32 !== -7168) {
    return u32;
  }
  let next = ((u32 - 1) >> 13) + 1;
  next <<= 13;
  const prev = next - 8192;
  const mult = u32 - prev < next - u32 ? prev : next;
  return u32 - mult;
}

interface DecompPoint {
  x: number;
  y: number;
  z: number;
  u: number;
  v: number;
}

function dot3(a: DecompPoint, n: [number, number, number]): number {
  return a.x * n[0] + a.y * n[1] + a.z * n[2];
}

interface UvMatrix {
  ua: number;
  ub: number;
  ud: number;
  va: number;
  vb: number;
  vd: number;
}

function fitUvMatrix(
  X: [number, number, number],
  Y: [number, number, number],
  U: [number, number, number],
  V: [number, number, number],
): UvMatrix | undefined {
  const det =
    X[0] * Y[1] +
    Y[0] * X[2] +
    X[1] * Y[2] -
    Y[1] * X[2] -
    Y[0] * X[1] -
    X[0] * Y[2];
  if (det === 0) return undefined;
  const xi: [number, number, number] = [
    (Y[1] - Y[2]) / det,
    (-X[1] + X[2]) / det,
    (X[1] * Y[2] - X[2] * Y[1]) / det,
  ];
  const yi: [number, number, number] = [
    (-Y[0] + Y[2]) / det,
    (X[0] - X[2]) / det,
    (-X[0] * Y[2] + X[2] * Y[0]) / det,
  ];
  const zi: [number, number, number] = [
    (Y[0] - Y[1]) / det,
    (-X[0] + X[1]) / det,
    (X[0] * Y[1] - X[1] * Y[0]) / det,
  ];
  return {
    ua: U[0] * xi[0] + U[1] * yi[0] + U[2] * zi[0],
    ub: U[0] * xi[1] + U[1] * yi[1] + U[2] * zi[1],
    ud: U[0] * xi[2] + U[1] * yi[2] + U[2] * zi[2],
    va: V[0] * xi[0] + V[1] * yi[0] + V[2] * zi[0],
    vb: V[0] * xi[1] + V[1] * yi[1] + V[2] * zi[1],
    vd: V[0] * xi[2] + V[1] * yi[2] + V[2] * zi[2],
  };
}

function normalise3(v: [number, number, number]): [number, number, number] | undefined {
  const m = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
  if (m === 0) return undefined;
  const inv = 1.0 / m;
  return [v[0] * inv, v[1] * inv, v[2] * inv];
}

function computeFaceUvs(points: DecompPoint[]): boolean {
  const p0 = points[0]!;
  const p1 = points[1]!;
  const p2 = points[2]!;
  const v0: [number, number, number] = [p1.x - p0.x, p1.y - p0.y, p1.z - p0.z];
  let v1: [number, number, number] = [p2.x - p0.x, p2.y - p0.y, p2.z - p0.z];
  const v0LenSq = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
  if (v0LenSq === 0) {
    throw new Error('ARCH3D face has a zero-length edge');
  }
  const k = (v1[0] * v0[0] + v1[1] * v0[1] + v1[2] * v0[2]) / v0LenSq;
  v1 = [v1[0] - v0[0] * k, v1[1] - v0[1] * k, v1[2] - v0[2] * k];
  const n0 = normalise3(v0);
  const n1 = normalise3(v1);
  if (!n0 || !n1) {
    throw new Error('ARCH3D face has a zero-length edge');
  }

  const X: [number, number, number] = [
    Math.trunc(dot3(p0, n0)),
    Math.trunc(dot3(p1, n0)),
    Math.trunc(dot3(p2, n0)),
  ];
  const Y: [number, number, number] = [
    Math.trunc(dot3(p0, n1)),
    Math.trunc(dot3(p1, n1)),
    Math.trunc(dot3(p2, n1)),
  ];
  const U: [number, number, number] = [p0.u, p1.u + p0.u, p2.u + p1.u + p0.u];
  const V: [number, number, number] = [p0.v, p1.v + p0.v, p2.v + p1.v + p0.v];
  const m = fitUvMatrix(X, Y, U, V);
  if (!m) return false;

  const computedU: number[] = [];
  const computedV: number[] = [];
  for (let i = 0; i < points.length; i++) {
    if (i < 3) {
      computedU.push(U[i]! | 0);
      computedV.push(V[i]! | 0);
      continue;
    }
    const px = Math.trunc(dot3(points[i]!, n0));
    const py = Math.trunc(dot3(points[i]!, n1));
    computedU.push(Math.trunc(px * m.ua + py * m.ub + m.ud) | 0);
    computedV.push(Math.trunc(px * m.va + py * m.vb + m.vd) | 0);
  }

  for (let i = 0; i < points.length; i++) {
    points[i]!.u = computedU[i]!;
    points[i]!.v = computedV[i]!;
  }
  return true;
}

function cornerPoints(points: DecompPoint[]): number[] {
  const corners: number[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % n]!;
    const c = points[(i + 2) % n]!;
    const corner = (i + 1) % n;
    const l0x = b.x - a.x;
    const l0y = b.y - a.y;
    const l0z = b.z - a.z;
    const l1x = c.x - a.x;
    const l1y = c.y - a.y;
    const l1z = c.z - a.z;
    const m0 = Math.sqrt(l0x * l0x + l0y * l0y + l0z * l0z);
    const m1 = Math.sqrt(l1x * l1x + l1y * l1y + l1z * l1z);
    if (m0 === 0 || m1 === 0) {
      throw new Error('ARCH3D face has a zero-length edge');
    }
    const angle = Math.acos((l0x * l1x + l0y * l1y + l0z * l1z) / (m0 * m1));
    if (angle > CORNER_ANGLE) {
      corners.push(corner);
    }
  }
  return corners;
}

export function buildArch3dMesh(raw: RawArch3dRecord): Arch3dMesh {
  const textures: Array<[number, number]> = [];
  const textureIndex = new Map<string, number>();
  const facesPerTexture: Array<
    Array<{ points: DecompPoint[]; normal: [number, number, number]; plane: number }>
  > = [];

  for (let f = 0; f < raw.planes.length; f++) {
    const plane = raw.planes[f]!;
    if (plane.vertices.length < 3) continue;

    const key = `${plane.textureArchive}:${plane.textureRecord}`;
    let tIdx = textureIndex.get(key);
    if (tIdx === undefined) {
      tIdx = textures.length;
      textureIndex.set(key, tIdx);
      textures.push([plane.textureArchive, plane.textureRecord]);
      facesPerTexture.push([]);
    }

    const points: DecompPoint[] = [];
    for (let i = 0; i < plane.vertices.length; i++) {
      const pv = plane.vertices[i]!;
      const p = raw.points[pv.point]!;
      let u = pv.u;
      let v = pv.v;
      if (i < 3 && raw.id < PACKED_UV_BELOW_ID) {
        u = unpackArch3dUv(u);
        v = unpackArch3dUv(v);
      }
      points.push({ x: p.x, y: p.y, z: p.z, u, v });
    }

    let written: DecompPoint[] = [];
    if (points.length === 3) {
      points[1]!.u += points[0]!.u;
      points[1]!.v += points[0]!.v;
      points[2]!.u += points[1]!.u;
      points[2]!.v += points[1]!.v;
      written = points;
    } else {
      const corners = cornerPoints(points);
      computeFaceUvs(points);
      if (corners.length < 3) continue;
      for (const c of corners) {
        written.push(points[c]!);
      }
    }

    const normal: [number, number, number] = [plane.nx, -plane.ny, plane.nz];
    facesPerTexture[tIdx]!.push({ points: written, normal, plane: f });
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const subMeshes: Arch3dSubMesh[] = [];
  const faceTriRanges: Arch3dFaceTriRange[] = [];

  for (let t = 0; t < textures.length; t++) {
    const [textureArchive, textureRecord] = textures[t]!;
    const startIndex = indices.length;

    for (const face of facesPerTexture[t]!) {
      const [rx, ry, rz] = face.normal;
      const len = Math.sqrt(rx * rx + ry * ry + rz * rz);
      const nx = len > 0 ? rx / len : 0;
      const ny = len > 0 ? ry / len : 1;
      const nz = len > 0 ? rz / len : 0;

      const firstVert = positions.length / 3;
      for (const p of face.points) {
        positions.push(p.x / POINT_DIVISOR, -p.y / POINT_DIVISOR, p.z / POINT_DIVISOR);
        normals.push(nx, ny, nz);
        uvs.push(p.u / TEXTURE_DIVISOR, p.v / TEXTURE_DIVISOR);
      }

      const faceStart = indices.length;
      for (let k = 1; k + 1 < face.points.length; k++) {
        indices.push(firstVert, firstVert + k + 1, firstVert + k);
      }
      faceTriRanges.push({ rawPlaneIndex: face.plane, startIndex: faceStart, indexCount: indices.length - faceStart });
    }

    const indexCount = indices.length - startIndex;
    subMeshes.push({
      textureArchive,
      textureRecord,
      startIndex,
      primitiveCount: indexCount / 3,
    });
  }

  return {
    modelId: raw.id,
    positions,
    normals,
    uvs,
    indices,
    subMeshes,
    faceTriRanges,
  };
}

export function parseArch3dMesh(bytes: Uint8Array, modelId: number): Arch3dMesh {
  const raw = parseArch3dRaw(bytes, modelId);
  return buildArch3dMesh(raw);
}
