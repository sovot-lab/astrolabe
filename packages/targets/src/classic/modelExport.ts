import {
  METRES_PER_BLOCK_UNIT,
  type Vec3Tuple,
} from '@astrolabe/core';
import {
  BUNNYFALL_MODEL_FORMAT,
  type BunnyfallCustomModelJson,
  type CustomMeshData,
  type CustomMeshFace,
  type CustomMeshFaceUv,
  type ProjectCustomModel,
} from './classicTypes.ts';

export const CLASSIC_UNITS_PER_TEXEL = 2.0;
const FLAT_TOLERANCE = 0.5;
const FLOOR_NORMAL_Y = 0.7;

export type TextureDimensions = [number, number] | { width: number; height: number };
export type TextureDimensionsLookup =
  | ((archive: number, record: number) => TextureDimensions | undefined)
  | Map<string, TextureDimensions>
  | Record<string, TextureDimensions>;

function rounded(v: number, step: number): number {
  const r = Math.round(v / step) * step;
  if (r === 0) return 0;
  // Avoid IEEE 754 representation drift like 3.2000000000000006
  const decimals = Math.max(0, Math.round(-Math.log10(step)));
  return Number(r.toFixed(decimals));
}

function dot(a: Vec3Tuple, b: Vec3Tuple): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function sub(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function length(v: Vec3Tuple): number {
  return Math.sqrt(dot(v, v));
}

function normalised(v: Vec3Tuple): Vec3Tuple {
  const l = length(v);
  return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

/**
 * Computes unit face normal via Newell's method, matching `mesh.cpp::Mesh::normal`.
 */
export function computeFaceNormal(points: readonly Vec3Tuple[], face: CustomMeshFace): Vec3Tuple {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  const count = face.points.length;
  for (let i = 0; i < count; ++i) {
    const a = points[face.points[i]!];
    const b = points[face.points[(i + 1) % count]!];
    if (!a || !b) continue;
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return normalised([nx, ny, nz]);
}

export function computeFaceCentre(points: readonly Vec3Tuple[], face: CustomMeshFace): Vec3Tuple {
  if (face.points.length === 0) return [0, 0, 0];
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const idx of face.points) {
    const p = points[idx]!;
    cx += p[0];
    cy += p[1];
    cz += p[2];
  }
  const n = face.points.length;
  return [cx / n, cy / n, cz / n];
}

function planeBasis(n: Vec3Tuple): [Vec3Tuple, Vec3Tuple] {
  const helper: Vec3Tuple = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const a = normalised(cross(helper, n));
  return [a, cross(n, a)];
}

function cross2(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
}

function insideTriangle(
  p: [number, number],
  a: [number, number],
  b: [number, number],
  c: [number, number],
  sign: number,
): boolean {
  const side = (s: [number, number], e: [number, number]) =>
    ((e[0] - s[0]) * (p[1] - s[1]) - (e[1] - s[1]) * (p[0] - s[0])) * sign;
  return side(a, b) >= -1e-9 && side(b, c) >= -1e-9 && side(c, a) >= -1e-9;
}

export interface UvAxes {
  u: Vec3Tuple;
  v: Vec3Tuple;
}

export function uvAxes(n: Vec3Tuple, angleDegrees: number): UvAxes {
  let u: Vec3Tuple;
  let v: Vec3Tuple;
  if (n[1] > FLOOR_NORMAL_Y) {
    u = [1, 0, 0];
    v = [0, 0, -1];
  } else if (n[1] < -FLOOR_NORMAL_Y) {
    u = [1, 0, 0];
    v = [0, 0, 1];
  } else {
    const flat = normalised([n[0], 0, n[2]]);
    u = [-flat[2], 0, flat[0]];
    v = normalised(cross(n, u));
    if (v[1] > 0) {
      v = [-v[0], -v[1], -v[2]];
    }
  }
  if (angleDegrees !== 0) {
    const a = (angleDegrees * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const nu: Vec3Tuple = [
      u[0] * c + v[0] * s,
      u[1] * c + v[1] * s,
      u[2] * c + v[2] * s,
    ];
    const nv: Vec3Tuple = [
      v[0] * c - u[0] * s,
      v[1] * c - u[1] * s,
      v[2] * c - u[2] * s,
    ];
    u = nu;
    v = nv;
  }
  return { u, v };
}

function normalizeUvAlign(uv?: Partial<CustomMeshFaceUv> | number[]): CustomMeshFaceUv {
  if (Array.isArray(uv)) {
    return {
      scaleU: uv[0] ?? CLASSIC_UNITS_PER_TEXEL,
      scaleV: uv[1] ?? CLASSIC_UNITS_PER_TEXEL,
      offsetU: uv[2] ?? 0,
      offsetV: uv[3] ?? 0,
      angle: uv[4] ?? 0,
    };
  }
  return {
    scaleU: uv?.scaleU ?? CLASSIC_UNITS_PER_TEXEL,
    scaleV: uv?.scaleV ?? CLASSIC_UNITS_PER_TEXEL,
    offsetU: uv?.offsetU ?? 0,
    offsetV: uv?.offsetV ?? 0,
    angle: uv?.angle ?? 0,
  };
}

export function texelsAt(
  align: CustomMeshFaceUv,
  axes: UvAxes,
  p: Vec3Tuple,
): [number, number] {
  const su = align.scaleU !== 0 ? align.scaleU : CLASSIC_UNITS_PER_TEXEL;
  const sv = align.scaleV !== 0 ? align.scaleV : CLASSIC_UNITS_PER_TEXEL;
  return [
    dot(p, axes.u) / su + align.offsetU,
    dot(p, axes.v) / sv + align.offsetV,
  ];
}

/**
 * Triangulates a polygon face into local vertex index triples `(0..face.points.length-1)`.
 * Convex faces fan from vertex 0; concave faces use ear clipping on the face plane.
 */
export function triangulateFace(
  points: readonly Vec3Tuple[],
  face: CustomMeshFace,
): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  const count = face.points.length;
  if (count < 3) return out;
  const n = computeFaceNormal(points, face);
  if (length(n) === 0) return out;
  const [e1, e2] = planeBasis(n);
  const flat: Array<[number, number]> = new Array(count);
  let area = 0;
  for (let i = 0; i < count; ++i) {
    const p = points[face.points[i]!]!;
    flat[i] = [dot(p, e1), dot(p, e2)];
  }
  for (let i = 0; i < count; ++i) {
    const a = flat[i]!;
    const b = flat[(i + 1) % count]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area >= 0 ? 1 : -1;

  let convex = true;
  for (let i = 0; i < count && convex; ++i) {
    convex =
      cross2(flat[i]!, flat[(i + 1) % count]!, flat[(i + 2) % count]!) * sign > 1e-9;
  }
  if (convex) {
    for (let i = 1; i + 1 < count; ++i) {
      out.push([0, i, i + 1]);
    }
    return out;
  }

  const same = (i: number, j: number) =>
    Math.abs(flat[i]![0] - flat[j]![0]) < 1e-6 &&
    Math.abs(flat[i]![1] - flat[j]![1]) < 1e-6;
  const left: number[] = [];
  for (let i = 0; i < count; ++i) {
    if (left.length === 0 || !same(i, left[left.length - 1]!)) {
      left.push(i);
    }
  }
  while (left.length > 1 && same(left[0]!, left[left.length - 1]!)) {
    left.pop();
  }

  let guard = count * count;
  while (left.length > 3 && guard-- > 0) {
    let ear: number | undefined;
    let fallback: number | undefined;
    let fallbackTurn = 1e-9;
    for (let i = 0; i < left.length && ear === undefined; ++i) {
      const a = left[(i + left.length - 1) % left.length]!;
      const b = left[i]!;
      const c = left[(i + 1) % left.length]!;
      const turn = cross2(flat[a]!, flat[b]!, flat[c]!) * sign;
      if (turn <= 1e-9) continue;
      if (turn > fallbackTurn) {
        fallbackTurn = turn;
        fallback = i;
      }
      let empty = true;
      for (const o of left) {
        if (o === a || o === b || o === c || same(o, a) || same(o, b) || same(o, c)) {
          continue;
        }
        if (insideTriangle(flat[o]!, flat[a]!, flat[b]!, flat[c]!, sign)) {
          empty = false;
          break;
        }
      }
      if (empty) {
        ear = i;
      }
    }
    const chosen = ear ?? fallback;
    if (chosen === undefined) break;
    out.push([
      left[(chosen + left.length - 1) % left.length]!,
      left[chosen]!,
      left[(chosen + 1) % left.length]!,
    ]);
    left.splice(chosen, 1);
  }
  if (
    left.length === 3 &&
    Math.abs(cross2(flat[left[0]!]!, flat[left[1]!]!, flat[left[2]!]!)) > 1e-9
  ) {
    out.push([left[0]!, left[1]!, left[2]!]);
  }
  return out;
}

function lookupTextureSize(
  lookup: TextureDimensionsLookup | undefined,
  archive: number,
  record: number,
): [number, number] {
  if (!lookup) return [64, 64];
  let raw: TextureDimensions | undefined;
  if (typeof lookup === 'function') {
    raw = lookup(archive, record);
  } else if (lookup instanceof Map) {
    raw = lookup.get(`${archive}/${record}`) ?? lookup.get(`${archive}:${record}`);
  } else if (typeof lookup === 'object') {
    raw = lookup[`${archive}/${record}`] ?? lookup[`${archive}:${record}`];
  }
  if (!raw) return [64, 64];
  const w = Array.isArray(raw) ? raw[0] : raw.width;
  const h = Array.isArray(raw) ? raw[1] : raw.height;
  if (w <= 0 || h <= 0) return [64, 64];
  return [w, h];
}

/**
 * Checks a custom mesh for geometry warnings (fewer than 3 points, duplicate vertex indices,
 * stacked vertices, zero-area faces, non-planar faces), matching `mesh.cpp::checkMesh`.
 */
export function checkMesh(mesh: CustomMeshData): string[] {
  const problems: string[] = [];
  for (let f = 0; f < mesh.faces.length; ++f) {
    const face = mesh.faces[f]!;
    if (face.points.length < 3) {
      problems.push(
        `face ${f} has ${face.points.length} point${face.points.length === 1 ? '' : 's'}`,
      );
      continue;
    }
    const bad = face.points.some((i) => i < 0 || i >= mesh.points.length);
    if (bad) {
      problems.push(`face ${f} names a point that does not exist`);
      continue;
    }
    const sorted = [...face.points].sort((a, b) => a - b);
    let duplicate = false;
    for (let i = 0; i + 1 < sorted.length; ++i) {
      if (sorted[i] === sorted[i + 1]) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) {
      problems.push(`face ${f} uses a point twice`);
      continue;
    }
    let stacked = false;
    for (let i = 0; i < face.points.length && !stacked; ++i) {
      for (let j = i + 1; j < face.points.length && !stacked; ++j) {
        const pi = mesh.points[face.points[i]!]!;
        const pj = mesh.points[face.points[j]!]!;
        stacked = length(sub(pi, pj)) < 1e-3;
      }
    }
    if (stacked) {
      problems.push(
        `face ${f} has two points in one place (Weld or Merge close points joins them)`,
      );
    }
    const n = computeFaceNormal(mesh.points, face);
    if (length(n) === 0) {
      problems.push(`face ${f} has no area`);
      continue;
    }
    const c = computeFaceCentre(mesh.points, face);
    let off = 0;
    for (const idx of face.points) {
      const p = mesh.points[idx]!;
      off = Math.max(off, Math.abs(dot(sub(p, c), n)));
    }
    if (off > FLAT_TOLERANCE) {
      problems.push(`face ${f} is not flat (${off.toFixed(1)} units off)`);
    }
  }
  return problems;
}

/**
 * Exports a `ProjectCustomModel` (or `CustomMeshData`) to `BunnyfallCustomModelJson`
 * (`format: "bunnyfall-dungeon-model/1"`), scaling positions by `0.025` (`METRES_PER_BLOCK_UNIT`),
 * computing face normals, grouping subMeshes by `[textureArchive, textureRecord]`,
 * and normalizing UVs `[u / width, -(v / height)]`.
 */
export function bunnyfallModelJson(
  customModelOrMesh: ProjectCustomModel | CustomMeshData,
  textureLookupOrId?: TextureDimensionsLookup | number,
  maybeName?: string,
  maybeLookup?: TextureDimensionsLookup,
): BunnyfallCustomModelJson {
  let mesh: CustomMeshData;
  let modelId: number;
  let name: string;
  let lookup: TextureDimensionsLookup | undefined;

  if ('mesh' in customModelOrMesh && 'id' in customModelOrMesh) {
    mesh = customModelOrMesh.mesh;
    modelId = customModelOrMesh.id;
    name = customModelOrMesh.label;
    lookup = textureLookupOrId as TextureDimensionsLookup | undefined;
  } else {
    mesh = customModelOrMesh;
    modelId = typeof textureLookupOrId === 'number' ? textureLookupOrId : 7_000_001;
    name = typeof maybeName === 'string' ? maybeName : '';
    lookup = maybeLookup;
  }

  interface Group {
    textureArchive: number;
    textureRecord: number;
    faceIndices: number[];
  }
  const groups: Group[] = [];
  for (let f = 0; f < mesh.faces.length; ++f) {
    const [arch, rec] = mesh.faces[f]!.texture;
    let group = groups.find((g) => g.textureArchive === arch && g.textureRecord === rec);
    if (!group) {
      group = { textureArchive: arch, textureRecord: rec, faceIndices: [] };
      groups.push(group);
    }
    group.faceIndices.push(f);
  }

  interface DrawnVertex {
    position: Vec3Tuple;
    normal: Vec3Tuple;
    u: number;
    v: number;
  }

  const vertices: DrawnVertex[] = [];
  const indices: number[] = [];
  const subMeshes: BunnyfallCustomModelJson['subMeshes'] = [];

  for (const group of groups) {
    const startIndex = indices.length;
    for (const fIdx of group.faceIndices) {
      const face = mesh.faces[fIdx]!;
      const triangles = triangulateFace(mesh.points, face);
      if (triangles.length === 0) continue;
      const n = computeFaceNormal(mesh.points, face);
      const uvAlign = normalizeUvAlign(face.uv);
      const axes = uvAxes(n, uvAlign.angle);
      const base = vertices.length;
      for (const ptIdx of face.points) {
        const p = mesh.points[ptIdx]!;
        const [u, v] = texelsAt(uvAlign, axes, p);
        vertices.push({
          position: p,
          normal: n,
          u: Math.fround(u),
          v: Math.fround(v),
        });
      }
      for (const [t0, t1, t2] of triangles) {
        indices.push(base + t0, base + t1, base + t2);
      }
    }
    const indexCount = indices.length - startIndex;
    if (indexCount > 0) {
      subMeshes.push({
        textureArchive: group.textureArchive,
        textureRecord: group.textureRecord,
        startIndex,
        primitiveCount: indexCount / 3,
      });
    }
  }

  const sizeOf: Array<[number, number]> = vertices.map(() => [64, 64]);
  for (const sm of subMeshes) {
    const s = lookupTextureSize(lookup, sm.textureArchive, sm.textureRecord);
    const end = sm.startIndex + sm.primitiveCount * 3;
    for (let i = sm.startIndex; i < end; ++i) {
      sizeOf[indices[i]!] = s;
    }
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < vertices.length; ++i) {
    const v = vertices[i]!;
    const [tw, th] = sizeOf[i]!;
    positions.push(
      rounded(v.position[0] * METRES_PER_BLOCK_UNIT, 1e-4),
      rounded(v.position[1] * METRES_PER_BLOCK_UNIT, 1e-4),
      rounded(v.position[2] * METRES_PER_BLOCK_UNIT, 1e-4),
    );
    normals.push(
      rounded(v.normal[0], 1e-4),
      rounded(v.normal[1], 1e-4),
      rounded(v.normal[2], 1e-4),
    );
    uvs.push(rounded(v.u / tw, 1e-5), rounded(-(v.v / th), 1e-5));
  }

  return {
    format: BUNNYFALL_MODEL_FORMAT,
    id: modelId,
    name,
    positions,
    normals,
    uvs,
    indices,
    subMeshes,
  };
}
