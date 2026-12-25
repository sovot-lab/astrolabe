import {
  METRES_PER_UNIT,
  nodeFileRotation,
  nodeRotationMat3,
  rotationFields,
  type DocComponent,
  type DocNode,
  type FileRotation,
  type MeshComponent,
  type PrimComponent,
  type Quat,
  type TriggerComponent,
  type Vec3,
} from '@astrolabe/core';
import { cannotMirrorShape, mirrorShapeComponent, primMirrorAxis } from './mirrorShape.ts';

export type BatchAlignMode = 'floor' | 'minX' | 'maxX' | 'minZ' | 'maxZ';
export type BatchMirrorAxis = 'x' | 'z';

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function normalizeClassicRot(units: number): number {
  if (!Number.isFinite(units)) return 0;
  let r = Math.round(units) % 2048;
  if (r > 1024) r -= 2048;
  if (r <= -1024) r += 2048;
  return r;
}

function rotatedBoxBounds(node: DocNode, minL: Vec3, maxL: Vec3): { min: Vec3; max: Vec3 } {
  const m = nodeRotationMat3(node);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [minL[0], maxL[0]]) {
    for (const y of [minL[1], maxL[1]]) {
      for (const z of [minL[2], maxL[2]]) {
        const rx = m[0] * x + m[1] * y + m[2] * z;
        const ry = m[3] * x + m[4] * y + m[5] * z;
        const rz = m[6] * x + m[7] * y + m[8] * z;
        if (rx < min[0]) min[0] = rx;
        if (ry < min[1]) min[1] = ry;
        if (rz < min[2]) min[2] = rz;
        if (rx > max[0]) max[0] = rx;
        if (ry > max[1]) max[1] = ry;
        if (rz > max[2]) max[2] = rz;
      }
    }
  }
  return { min, max };
}

function meshLocalBounds(node: DocNode, mesh: MeshComponent): { min: Vec3; max: Vec3 } | null {
  if (mesh.points.length === 0) return null;
  const sx = (Math.abs(node.s[0]) || 1) * METRES_PER_UNIT;
  const sy = (Math.abs(node.s[1]) || 1) * METRES_PER_UNIT;
  const sz = (Math.abs(node.s[2]) || 1) * METRES_PER_UNIT;
  const m = nodeRotationMat3(node);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of mesh.points) {
    const x = p[0] * sx;
    const y = p[1] * sy;
    const z = p[2] * sz;
    const rx = m[0] * x + m[1] * y + m[2] * z;
    const ry = m[3] * x + m[4] * y + m[5] * z;
    const rz = m[6] * x + m[7] * y + m[8] * z;
    if (rx < min[0]) min[0] = rx;
    if (ry < min[1]) min[1] = ry;
    if (rz < min[2]) min[2] = rz;
    if (rx > max[0]) max[0] = rx;
    if (ry > max[1]) max[1] = ry;
    if (rz > max[2]) max[2] = rz;
  }
  return Number.isFinite(min[1]) ? { min, max } : null;
}

/** World bounds of a node's built geometry, such as SpatialWorld.nodeBounds; null when it has none. */
export type NodeBoundsLookup = (nodeId: string) => { min: Vec3; max: Vec3 } | null | undefined;

/** ARCH3D and imported models carry no size in the document, so their bounds come from the lookup. */
function modelBounds(node: DocNode, boundsOf?: NodeBoundsLookup): { min: Vec3; max: Vec3 } | null {
  const isModel = node.components.some((c) => c.kind === 'archRef' || c.kind === 'poimMesh');
  return (isModel && boundsOf?.(node.id)) || null;
}

/** Estimates world-space vertical bounds for a node (bottom-anchored prims and local meshes). */
export function estimateNodeVerticalBounds(node: DocNode, boundsOf?: NodeBoundsLookup): { minY: number; maxY: number } {
  const model = modelBounds(node, boundsOf);
  if (model) return { minY: model.min[1], maxY: model.max[1] };
  const sx = Math.abs(node.s[0]) || 1;
  const sy = Math.abs(node.s[1]) || 1;
  const sz = Math.abs(node.s[2]) || 1;
  const prim = node.components.find((c) => c.kind === 'prim') as PrimComponent | undefined;
  if (prim) {
    const hx = Math.max(0.025, prim.size[0] * 0.5) * sx;
    const h = Math.max(0.05, prim.size[1]) * sy;
    const hz = Math.max(0.025, prim.size[2] * 0.5) * sz;
    const b = rotatedBoxBounds(node, [-hx, 0, -hz], [hx, h, hz]);
    return { minY: node.t[1] + b.min[1], maxY: node.t[1] + b.max[1] };
  }
  const mesh = node.components.find((c) => c.kind === 'mesh') as MeshComponent | undefined;
  if (mesh) {
    const b = meshLocalBounds(node, mesh);
    if (b) return { minY: node.t[1] + b.min[1], maxY: node.t[1] + b.max[1] };
  }
  return { minY: node.t[1], maxY: node.t[1] };
}

/** Signed horizontal offsets from the node pivot: [minX, maxX, minZ, maxZ] in meters. */
export function estimateNodeHorizontalOffsets(node: DocNode, boundsOf?: NodeBoundsLookup): [number, number, number, number] {
  const model = modelBounds(node, boundsOf);
  if (model) return [model.min[0] - node.t[0], model.max[0] - node.t[0], model.min[2] - node.t[2], model.max[2] - node.t[2]];
  const sx = Math.abs(node.s[0]) || 1;
  const sy = Math.abs(node.s[1]) || 1;
  const sz = Math.abs(node.s[2]) || 1;
  const of = (b: { min: Vec3; max: Vec3 }): [number, number, number, number] => [b.min[0], b.max[0], b.min[2], b.max[2]];
  const prim = node.components.find((c) => c.kind === 'prim') as PrimComponent | undefined;
  if (prim) {
    const hx = Math.max(0.025, prim.size[0] * 0.5) * sx;
    const h = Math.max(0.05, prim.size[1]) * sy;
    const hz = Math.max(0.025, prim.size[2] * 0.5) * sz;
    return of(rotatedBoxBounds(node, [-hx, 0, -hz], [hx, h, hz]));
  }
  const mesh = node.components.find((c) => c.kind === 'mesh') as MeshComponent | undefined;
  if (mesh) {
    const b = meshLocalBounds(node, mesh);
    if (b) return of(b);
  }
  const trig = node.components.find((c) => c.kind === 'trigger') as TriggerComponent | undefined;
  if (trig) {
    if (trig.shape === 'sphere') {
      const r = Math.max(0.1, trig.radius) * Math.max(sx, sy, sz);
      return [-r, r, -r, r];
    }
    const hx = Math.max(0.1, trig.halfExtents[0]) * sx;
    const hy = Math.max(0.1, trig.halfExtents[1]) * sy;
    const hz = Math.max(0.1, trig.halfExtents[2]) * sz;
    return of(rotatedBoxBounds(node, [-hx, -hy, -hz], [hx, hy, hz]));
  }
  return [0, 0, 0, 0];
}

/** Aligns selected nodes to a shared floor height or outer wall plane along X or Z. */
export function alignNodesToPlane(
  nodes: readonly DocNode[],
  mode: BatchAlignMode,
  opts?: { floorY?: number; boundsOf?: NodeBoundsLookup },
): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  if (nodes.length === 0) return out;

  if (mode === 'floor') {
    let targetY = opts?.floorY;
    if (targetY === undefined || !Number.isFinite(targetY)) {
      targetY = Infinity;
      for (const n of nodes) {
        const b = estimateNodeVerticalBounds(n, opts?.boundsOf);
        if (b.minY < targetY) targetY = b.minY;
      }
    }
    for (const n of nodes) {
      const b = estimateNodeVerticalBounds(n, opts?.boundsOf);
      const offsetY = b.minY - n.t[1];
      out[n.id] = [n.t[0], round2(targetY - offsetY), n.t[2]];
    }
    return out;
  }

  let plane = mode === 'minX' || mode === 'minZ' ? Infinity : -Infinity;
  const offsets = new Map<string, [number, number, number, number]>();
  for (const n of nodes) {
    const o = estimateNodeHorizontalOffsets(n, opts?.boundsOf);
    offsets.set(n.id, o);
    if (mode === 'minX') plane = Math.min(plane, n.t[0] + o[0]);
    else if (mode === 'maxX') plane = Math.max(plane, n.t[0] + o[1]);
    else if (mode === 'minZ') plane = Math.min(plane, n.t[2] + o[2]);
    else plane = Math.max(plane, n.t[2] + o[3]);
  }
  for (const n of nodes) {
    const o = offsets.get(n.id)!;
    if (mode === 'minX') out[n.id] = [round2(plane - o[0]), n.t[1], n.t[2]];
    else if (mode === 'maxX') out[n.id] = [round2(plane - o[1]), n.t[1], n.t[2]];
    else if (mode === 'minZ') out[n.id] = [n.t[0], n.t[1], round2(plane - o[2])];
    else out[n.id] = [n.t[0], n.t[1], round2(plane - o[3])];
  }
  return out;
}

/** Snaps each node's bottom face onto the sampled ground height while preserving X and Z. */
export function groundSnapNodes(
  nodes: readonly DocNode[],
  sampleGroundY: (x: number, z: number, currentY: number, nodeId: string) => number | null,
  boundsOf?: NodeBoundsLookup,
): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  for (const n of nodes) {
    const groundY = sampleGroundY(n.t[0], n.t[2], n.t[1], n.id);
    if (groundY === null || !Number.isFinite(groundY)) continue;
    const b = estimateNodeVerticalBounds(n, boundsOf);
    const offsetY = b.minY - n.t[1];
    out[n.id] = [n.t[0], round2(groundY - offsetY), n.t[2]];
  }
  return out;
}

export interface MirroredNode {
  t: Vec3;
  r: FileRotation;
  q: Quat;
  components?: DocComponent[];
  /** The node was moved and turned, but its shape could not be reflected. */
  rotatedOnly?: boolean;
}

/** Mirrors a selection across its horizontal bounding center along X or Z and keeps r and q in sync. */
export function mirrorNodesAcrossAxis(
  nodes: readonly DocNode[],
  axis: BatchMirrorAxis,
): Record<string, MirroredNode> {
  const out: Record<string, MirroredNode> = {};
  if (nodes.length === 0) return out;
  let minC = Infinity;
  let maxC = -Infinity;
  for (const n of nodes) {
    const c = axis === 'x' ? n.t[0] : n.t[2];
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
  }
  const center = (minC + maxC) * 0.5;
  for (const n of nodes) {
    const nextT: Vec3 = axis === 'x'
      ? [round2(2 * center - n.t[0]), n.t[1], n.t[2]]
      : [n.t[0], n.t[1], round2(2 * center - n.t[2])];
    const curR = nodeFileRotation(n);
    const nextR: FileRotation = axis === 'x'
      ? [curR[0], normalizeClassicRot(-curR[1]), normalizeClassicRot(-curR[2])]
      : [normalizeClassicRot(-curR[0]), normalizeClassicRot(1024 - curR[1]), curR[2]];
    const prim = n.components.find((c) => c.kind === 'prim');
    // Reflecting local Z instead of local X is the same turn plus a half turn of the heading.
    if (prim && primMirrorAxis(prim) === 'z') nextR[1] = normalizeClassicRot(nextR[1] + 1024);
    const synced = rotationFields(nextR);
    const flip = (v: Vec3): Vec3 => (axis === 'x' ? [round2(2 * center - v[0]), v[1], v[2]] : [v[0], v[1], round2(2 * center - v[2])]);
    const reshaped = n.components.some((c) => c.kind === 'waypointPath' || c.kind === 'prim' || c.kind === 'mesh');
    out[n.id] = {
      t: nextT,
      r: synced.r,
      q: synced.q,
      ...(reshaped
        ? { components: n.components.map((c): DocComponent => (c.kind === 'waypointPath' ? { ...c, points: c.points.map(flip) } : mirrorShapeComponent(c))) }
        : {}),
      ...(cannotMirrorShape(n.components) ? { rotatedOnly: true } : {}),
    };
  }
  return out;
}
