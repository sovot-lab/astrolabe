/** Node hierarchy walk and per-instance transforms for GLB import. */

export interface GltfNode {
  mesh?: number;
  skin?: number;
  children?: number[];
  matrix?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}

interface GltfScenes {
  nodes?: GltfNode[];
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
}

/** Column-major 4x4 affine matrix, as glTF stores it. */
type Mat4 = number[];
type Triple = [number, number, number];

const MAX_NODE_DEPTH = 256;
const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function localMatrix(n: GltfNode): Mat4 {
  if (n.matrix && n.matrix.length === 16) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row]! * b[col * 4 + k]!;
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

/** Lists each mesh in the active scene with its world matrix. A file with no mesh nodes yields every mesh once. */
export function collectMeshInstances(gltf: GltfScenes, meshCount: number): Array<{ mesh: number; world: Mat4 }> {
  const nodes = gltf.nodes ?? [];
  if (!nodes.some((n) => typeof n.mesh === 'number')) {
    return Array.from({ length: meshCount }, (_, mesh) => ({ mesh, world: IDENTITY }));
  }
  const childSet = new Set(nodes.flatMap((n) => n.children ?? []));
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => !childSet.has(i));
  const out: Array<{ mesh: number; world: Mat4 }> = [];
  const seen = new Set<number>();
  const visit = (index: number, parent: Mat4, depth: number): void => {
    const node = nodes[index];
    if (!node) return;
    if (depth > MAX_NODE_DEPTH || seen.has(index)) throw new Error('GLB node hierarchy is cyclic or too deep.');
    seen.add(index);
    const world = multiply(parent, localMatrix(node));
    // glTF ignores the node transform of a skinned mesh.
    if (typeof node.mesh === 'number') out.push({ mesh: node.mesh, world: node.skin === undefined ? world : IDENTITY });
    for (const child of node.children ?? []) visit(child, world, depth + 1);
  };
  for (const root of roots) visit(root, IDENTITY, 0);
  return out;
}

/** Applies a world matrix and then the X mirror. `flipped` is true when the matrix itself mirrors. */
export function mirroredTransform(m: Mat4): {
  point: (x: number, y: number, z: number) => Triple;
  normal: (x: number, y: number, z: number) => Triple;
  flipped: boolean;
} {
  const [a, d, g, , b, e, h, , c, f, i, , tx, ty, tz] = m as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  // Cofactors give the inverse transpose up to the determinant, whose sign is applied before normalizing.
  const co = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d];
  const flipped = a * co[0]! + b * co[1]! + c * co[2]! < 0;
  const sign = flipped ? -1 : 1;
  return {
    point: (x, y, z) => [-(a * x + b * y + c * z + tx), d * x + e * y + f * z + ty, g * x + h * y + i * z + tz],
    normal: (x, y, z) => {
      const nx = co[0]! * x + co[1]! * y + co[2]! * z;
      const ny = co[3]! * x + co[4]! * y + co[5]! * z;
      const nz = co[6]! * x + co[7]! * y + co[8]! * z;
      const len = Math.hypot(nx, ny, nz);
      return len > 1e-12 ? [(-sign * nx) / len, (sign * ny) / len, (sign * nz) / len] : [0, 1, 0];
    },
    flipped,
  };
}
