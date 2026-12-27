import {
  applyMat3,
  buildPrimMesh,
  CLASSIC_BLOCK_METRES,
  listAllNodes,
  METRES_PER_UNIT,
  nodeRotationMat3,
  RMB_BLOCK_METRES,
  startingSpawn,
  type AstrolabeDocument,
  type DocNode,
  type MeshComponent,
  type PrimComponent,
  type StageGround,
  type Vec3,
} from '@astrolabe/core';
import { buildLandTerrainInstance, buildPoimColliderInstance, type SpatialBlobGetter } from './blobGeometry.ts';
import { computeBounds, TriangleBvh } from './bvh.ts';
import { bandTouchesDiscXZ, distToSegmentSqXZ, pointInTriXZ } from './discOverlap.ts';
import type {
  Arch3dMeshData,
  FloorLevelBookmark,
  FloorSample,
  SpatialMeshInstance,
  SpatialRayHit,
} from './types.ts';

interface CachedInstance {
  inst: SpatialMeshInstance;
  bvh: TriangleBvh;
}

function buildBoxTriArrays(center: Vec3, size: Vec3): { positions: Float32Array; indices: Uint32Array } {
  const hx = size[0] * 0.5;
  const hy = size[1];
  const hz = size[2] * 0.5;
  const faces: Vec3[][] = [
    [[-hx, 0, hz], [hx, 0, hz], [hx, hy, hz], [-hx, hy, hz]],
    [[hx, 0, -hz], [-hx, 0, -hz], [-hx, hy, -hz], [hx, hy, -hz]],
    [[-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz]],
    [[-hx, 0, hz], [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz]],
    [[hx, 0, hz], [hx, 0, -hz], [hx, hy, -hz], [hx, hy, hz]],
    [[-hx, 0, -hz], [-hx, 0, hz], [-hx, hy, hz], [-hx, hy, -hz]],
  ];
  const pos: number[] = [];
  const idx: number[] = [];
  for (const pts of faces) {
    const base = pos.length / 3;
    for (const p of pts) {
      pos.push(center[0] + p[0], center[1] + p[1], center[2] + p[2]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

export function parentBlockOf(doc: AstrolabeDocument, node: DocNode): string {
  let cur: DocNode | undefined = node;
  while (cur && cur.parentId) {
    const p: DocNode | undefined = doc.nodes[cur.parentId];
    if (!p) break;
    cur = p;
  }
  return cur?.id ?? node.id;
}

/** Current placement of nodes that have moved since the world was built. */
export type FloorPoses = ReadonlyMap<string, { apply: (p: Readonly<Vec3>) => Vec3 }>;

/** Shared spatial query engine built over triangle BVHs for viewport, Walk Mode, and headless MCP tools. */
export class SpatialWorld {
  private readonly items: CachedInstance[];

  /** `bvhs` lets a caller that never edits an instance in place keep its tree across rebuilds. */
  constructor(instances: readonly SpatialMeshInstance[] = [], bvhs?: WeakMap<SpatialMeshInstance, TriangleBvh>) {
    this.items = instances.map((inst) => {
      const bvh = bvhs?.get(inst) ?? new TriangleBvh(inst.positions, inst.indices);
      bvhs?.set(inst, bvh);
      return { inst, bvh };
    });
  }

  get instanceCount(): number {
    return this.items.length;
  }

  /**
   * World AABB of the authored mesh vertices that the orbit view draws: instances owned by a document
   * node, minus Walk-only ceilings and any hidden parent blocks. Terrain and ground pads are skipped.
   */
  documentMeshBounds(
    doc: AstrolabeDocument,
    opts?: { hiddenParentBlockIds?: ReadonlySet<string> },
  ): { min: Vec3; max: Vec3 } | null {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const { inst } of this.items) {
      if (inst.walkOnly || !doc.nodes[inst.nodeId]) continue;
      if (opts?.hiddenParentBlockIds?.has(inst.parentBlockId)) continue;
      for (let a = 0; a < 3; a++) {
        if (inst.bounds.min[a]! < min[a]!) min[a] = inst.bounds.min[a]!;
        if (inst.bounds.max[a]! > max[a]!) max[a] = inst.bounds.max[a]!;
      }
    }
    return Number.isFinite(min[0]) ? { min, max } : null;
  }

  /** World AABB of all non-walkOnly spatial instances owned by `nodeId`. */
  nodeBounds(nodeId: string): { min: Vec3; max: Vec3 } | null {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const { inst } of this.items) {
      if (inst.walkOnly || inst.nodeId !== nodeId) continue;
      for (let a = 0; a < 3; a++) {
        if (inst.bounds.min[a]! < min[a]!) min[a] = inst.bounds.min[a]!;
        if (inst.bounds.max[a]! > max[a]!) max[a] = inst.bounds.max[a]!;
      }
    }
    return Number.isFinite(min[0]) ? { min, max } : null;
  }

  /**
   * Builds the query world for one stage. With `getBlob`, an ALND land ground and poimMesh nodes decode from
   * their blobs into triangle colliders, so headless floor, clearance, and walk queries see them.
   */
  static fromDocument(
    doc: AstrolabeDocument,
    getArch3dMesh?: (modelId: number) => Arch3dMeshData | null,
    opts?: { ground?: StageGround; getBlob?: SpatialBlobGetter },
  ): SpatialWorld {
    const instances: SpatialMeshInstance[] = [];
    const fallbackParent = doc.rootOrder[0] ?? '__stage_ground__';
    if (opts?.ground?.mode === 'land') {
      const land = buildLandTerrainInstance(opts.ground, opts.getBlob?.(opts.ground.terrainBlobHash));
      if (land) instances.push(land);
    } else if (opts?.ground?.mode === 'groundSnap') {
      const span = Math.max(4, opts.ground.padHalfExtentM * 2);
      const { positions, indices } = buildBoxTriArrays([0, opts.ground.padY - 0.25, 0], [span, 0.25, span]);
      instances.push({
        id: '__stage_ground__',
        nodeId: '__stage_ground__',
        parentBlockId: fallbackParent,
        positions,
        indices,
        bounds: computeBounds(positions),
        isShellOrCeiling: true,
      });
    } else if (opts?.ground?.mode === 'rmbTiles') {
      let hasRmbNode = false;
      for (const n of listAllNodes(doc)) {
        const ref = n.components.find((c) => c.kind === 'rmbBlockRef');
        if (ref && ref.kind === 'rmbBlockRef') {
          hasRmbNode = true;
          const cx = ref.gridX * RMB_BLOCK_METRES + RMB_BLOCK_METRES * 0.5;
          const cz = ref.gridZ * RMB_BLOCK_METRES + RMB_BLOCK_METRES * 0.5;
          const { positions, indices } = buildBoxTriArrays([cx, -0.25, cz], [RMB_BLOCK_METRES, 0.25, RMB_BLOCK_METRES]);
          instances.push({
            id: `__rmb_ground__:${n.id}`,
            nodeId: n.id,
            parentBlockId: n.id,
            positions,
            indices,
            bounds: computeBounds(positions),
            isShellOrCeiling: true,
          });
        }
      }
      if (!hasRmbNode) {
        const bw = Math.max(1, opts.ground.blockWidth);
        const bh = Math.max(1, opts.ground.blockHeight);
        for (let gz = 0; gz < bh; gz++) {
          for (let gx = 0; gx < bw; gx++) {
            const cx = gx * RMB_BLOCK_METRES + RMB_BLOCK_METRES * 0.5;
            const cz = gz * RMB_BLOCK_METRES + RMB_BLOCK_METRES * 0.5;
            const { positions, indices } = buildBoxTriArrays([cx, -0.25, cz], [RMB_BLOCK_METRES, 0.25, RMB_BLOCK_METRES]);
            instances.push({
              id: `__rmb_ground__:${gx}:${gz}`,
              nodeId: '__stage_ground__',
              parentBlockId: fallbackParent,
              positions,
              indices,
              bounds: computeBounds(positions),
              isShellOrCeiling: true,
            });
          }
        }
      }
    }

    for (const node of listAllNodes(doc)) {
      if (node.visible === false) continue;
      const pBlock = parentBlockOf(doc, node);

      const archComp = node.components.find((c) => c.kind === 'archRef');
      if (archComp && archComp.kind === 'archRef') {
        const mesh = getArch3dMesh?.(archComp.modelId);
        if (mesh && mesh.positions.length > 0 && mesh.indices.length > 0) {
          const rot = nodeRotationMat3(node);
          const pos = new Float32Array(mesh.positions.length);
          for (let i = 0; i < mesh.positions.length; i += 3) {
            const rp = applyMat3(rot, [
              mesh.positions[i]! * METRES_PER_UNIT * node.s[0],
              mesh.positions[i + 1]! * METRES_PER_UNIT * node.s[1],
              mesh.positions[i + 2]! * METRES_PER_UNIT * node.s[2],
            ]);
            pos[i] = node.t[0] + rp[0];
            pos[i + 1] = node.t[1] + rp[1];
            pos[i + 2] = node.t[2] + rp[2];
          }
          const indices = new Uint32Array(mesh.indices);
          instances.push({
            id: node.id,
            nodeId: node.id,
            parentBlockId: pBlock,
            positions: pos,
            indices,
            bounds: computeBounds(pos),
            isShellOrCeiling: false,
          });
        } else {
          const { positions, indices } = buildBoxTriArrays(node.t, [1.5, 2.5, 1.5]);
          instances.push({
            id: node.id,
            nodeId: node.id,
            parentBlockId: pBlock,
            positions,
            indices,
            bounds: computeBounds(positions),
          });
        }
        continue;
      }

      const poim = node.components.find((c) => c.kind === 'poimMesh');
      if (poim && poim.kind === 'poimMesh' && opts?.getBlob) {
        const collider = buildPoimColliderInstance(node, poim, opts.getBlob(poim.assetHash), pBlock);
        if (collider) instances.push(collider);
      }

      const prim = node.components.find((c) => c.kind === 'prim') as PrimComponent | undefined;
      const meshComp = !prim ? (node.components.find((c) => c.kind === 'mesh') as MeshComponent | undefined) : undefined;
      if ((prim || meshComp) && !node.meta?.passThrough) {
        const built = prim ? buildPrimMesh(prim) : meshComp!;
        const rot = nodeRotationMat3(node);
        const pos: number[] = [];
        const idx: number[] = [];
        const faceIndexByTri: number[] = [];
        for (let fi = 0; fi < built.faces.length; fi++) {
          const face = built.faces[fi]!;
          if (face.points.length < 3) continue;
          const base = pos.length / 3;
          for (const ptIdx of face.points) {
            const pt = built.points[ptIdx]!;
            const wp = applyMat3(rot, [
              pt[0] * METRES_PER_UNIT * node.s[0],
              pt[1] * METRES_PER_UNIT * node.s[1],
              pt[2] * METRES_PER_UNIT * node.s[2],
            ]);
            pos.push(node.t[0] + wp[0], node.t[1] + wp[1], node.t[2] + wp[2]);
          }
          for (let k = 1; k + 1 < face.points.length; k++) {
            idx.push(base, base + k, base + k + 1);
            faceIndexByTri.push(fi);
          }
        }
        const posArr = new Float32Array(pos);
        const idxArr = new Uint32Array(idx);
        instances.push({
          id: node.id,
          nodeId: node.id,
          parentBlockId: pBlock,
          positions: posArr,
          indices: idxArr,
          bounds: computeBounds(posArr),
          faceIndexByTri,
          isShellOrCeiling: prim ? prim.surface !== undefined : Boolean(node.meta?.walkOnlyCeiling),
          walkOnly: prim ? prim.surface === 'ceiling' : Boolean(node.meta?.walkOnlyCeiling),
        });
      }
    }
    return new SpatialWorld(instances);
  }

  raycast(
    origin: Vec3,
    dir: Vec3,
    opts?: {
      sliceEnabled?: boolean;
      sliceY?: number;
      /** Lower clip bound, honored only when `isolateLevel` and the slice are active. */
      sliceMinY?: number;
      isolateLevel?: boolean;
      includeShell?: boolean;
      includeBillboards?: boolean;
      walkMode?: boolean;
      excludeEditorOnly?: boolean;
      soloParentBlockId?: string | null;
      /** Root block ids skipped entirely (hidden border caps). */
      hiddenParentBlockIds?: ReadonlySet<string>;
      maxDist?: number;
      cullBackfaces?: boolean;
    },
  ): SpatialRayHit | null {
    const walkMode = opts?.walkMode ?? false;
    const includeShell = opts?.includeShell ?? false;
    const includeBillboards = opts?.includeBillboards ?? true;
    const sliceActive = !walkMode && (opts?.sliceEnabled ?? false);
    const maxY = sliceActive && opts?.sliceY !== undefined ? opts.sliceY : Infinity;
    const minY =
      sliceActive && opts?.isolateLevel && opts.sliceMinY !== undefined ? opts.sliceMinY : -Infinity;
    const soloParent = opts?.soloParentBlockId ?? null;
    let bestDist = opts?.maxDist ?? Infinity;
    let bestHit: SpatialRayHit | null = null;

    for (const { inst, bvh } of this.items) {
      if (!includeShell && inst.isShellOrCeiling) continue;
      if (!includeBillboards && inst.isBillboard) continue;
      if ((inst.editorOnly && walkMode) || (inst.walkOnly && !walkMode)) continue;
      if (opts?.excludeEditorOnly && inst.editorOnly) continue;
      if (soloParent && inst.parentBlockId !== soloParent) continue;
      if (opts?.hiddenParentBlockIds?.has(inst.parentBlockId)) continue;
      if (inst.bounds.min[1] > maxY || inst.bounds.max[1] < minY) continue;

      const hit = bvh.raycast(origin, dir, {
        maxDist: bestDist,
        maxY,
        minY,
        cullBackfaces: Boolean(opts?.cullBackfaces && !inst.isBillboard),
      });
      if (!hit) continue;
      bestDist = hit.t;
      const logicalFace = inst.faceIndexByTri?.[hit.triIndex] ?? hit.triIndex;
      bestHit = {
        nodeId: inst.nodeId,
        instanceId: inst.id,
        faceIndex: logicalFace,
        distance: hit.t,
        point: hit.point,
        normal: hit.normal,
        tri: hit.tri,
      };
    }
    return bestHit;
  }

  floorsAt(
    x: number,
    z: number,
    opts?: { maxY?: number; minY?: number; includeShell?: boolean; skipWalkOnly?: boolean; poses?: FloorPoses },
  ): FloorSample[] {
    const maxY = opts?.maxY ?? Infinity;
    const minY = opts?.minY ?? -Infinity;
    const includeShell = opts?.includeShell ?? true;
    const r = 0.25;
    const qMin: Vec3 = [x - r, minY, z - r];
    const qMax: Vec3 = [x + r, maxY, z + r];
    const raw: FloorSample[] = [];

    for (const { inst, bvh } of this.items) {
      if (inst.isBillboard || inst.editorOnly || (opts?.skipWalkOnly && inst.walkOnly)) continue;
      if (!includeShell && inst.isShellOrCeiling) continue;
      // A moved node is searched whole and its triangles are carried to where it is now.
      const pose = opts?.poses?.get(inst.nodeId);
      if (
        !pose &&
        (qMax[0] < inst.bounds.min[0] || qMin[0] > inst.bounds.max[0] ||
          qMax[2] < inst.bounds.min[2] || qMin[2] > inst.bounds.max[2] ||
          qMax[1] < inst.bounds.min[1] || qMin[1] > inst.bounds.max[1])
      ) {
        continue;
      }

      bvh.queryAabb(pose ? inst.bounds.min : qMin, pose ? inst.bounds.max : qMax, (triIdx) => {
        const vertex = (corner: number): Vec3 => {
          const i = bvh.indices[triIdx * 3 + corner]! * 3;
          const p: Vec3 = [bvh.positions[i]!, bvh.positions[i + 1]!, bvh.positions[i + 2]!];
          return pose ? pose.apply(p) : p;
        };
        const [x0, y0, z0] = vertex(0);
        const [x1, y1, z1] = vertex(1);
        const [x2, y2, z2] = vertex(2);
        if (Math.min(y0, y1, y2) > maxY || Math.max(y0, y1, y2) < minY) return;

        const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
        const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
        const nyRaw = uz * vx - ux * vz;
        const nxRaw = uy * vz - uz * vy;
        const nzRaw = ux * vy - uy * vx;
        const nl = Math.hypot(nxRaw, nyRaw, nzRaw);
        if (nl < 1e-6) return;
        const normalY = nyRaw / nl;
        if (normalY < 0.65) return;
        if (!pointInTriXZ(x, z, x0, z0, x1, z1, x2, z2)) return;

        const denom = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
        if (Math.abs(denom) < 1e-4) return;
        const w0 = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / denom;
        const w1 = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / denom;
        const w2 = 1 - w0 - w1;
        const fy = w0 * y0 + w1 * y1 + w2 * y2;
        if (fy <= maxY && fy >= minY) {
          raw.push({ y: fy, nodeId: inst.nodeId, normalY });
        }
      });
    }

    raw.sort((a, b) => b.y - a.y);
    const merged: FloorSample[] = [];
    for (const s of raw) {
      const prev = merged[merged.length - 1];
      if (!prev || Math.abs(prev.y - s.y) > 0.15) {
        merged.push(s);
      }
    }
    return merged;
  }

  testClearance(
    x: number,
    footY: number,
    z: number,
    opts?: {
      radius?: number;
      stepHeight?: number;
      bodyHeight?: number;
      ignoreNodeIds?: ReadonlySet<string>;
      /** Lowest world Y at which an overhead surface blocks; defaults to the step height. */
      ceilingFromY?: number;
    },
  ): { blocked: boolean; hitNodeId?: string } {
    const capR = opts?.radius ?? 0.34;
    const capRSq = capR * capR;
    const minY = footY + (opts?.stepHeight ?? 0.68);
    const maxY = footY + (opts?.bodyHeight ?? 1.55);
    const ignore = opts?.ignoreNodeIds;
    const ceilingY = Math.min(minY, opts?.ceilingFromY ?? minY);
    const qMin: Vec3 = [x - capR, ceilingY, z - capR];
    const qMax: Vec3 = [x + capR, maxY, z + capR];

    for (const { inst, bvh } of this.items) {
      if (inst.isBillboard || inst.editorOnly || ignore?.has(inst.nodeId)) continue;
      if (
        qMax[0] < inst.bounds.min[0] || qMin[0] > inst.bounds.max[0] ||
        qMax[2] < inst.bounds.min[2] || qMin[2] > inst.bounds.max[2] ||
        qMax[1] < inst.bounds.min[1] || qMin[1] > inst.bounds.max[1]
      ) {
        continue;
      }

      let hit = false;
      bvh.queryAabb(qMin, qMax, (triIdx) => {
        if (hit) return;
        const i0 = bvh.indices[triIdx * 3]! * 3;
        const i1 = bvh.indices[triIdx * 3 + 1]! * 3;
        const i2 = bvh.indices[triIdx * 3 + 2]! * 3;
        const x0 = bvh.positions[i0]!, y0 = bvh.positions[i0 + 1]!, z0 = bvh.positions[i0 + 2]!;
        const x1 = bvh.positions[i1]!, y1 = bvh.positions[i1 + 1]!, z1 = bvh.positions[i1 + 2]!;
        const x2 = bvh.positions[i2]!, y2 = bvh.positions[i2 + 1]!, z2 = bvh.positions[i2 + 2]!;
        if (Math.max(y0, y1, y2) < ceilingY || Math.min(y0, y1, y2) > maxY) return;

        const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
        const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const flat = Math.abs(ny / nl) > 0.65;
        // Upward flats are floors; downward flats are overhead surfaces that cap the body.
        if (flat) {
          // A sloped ceiling blocks only where its height over the disc is inside the body band.
          hit = ny < 0 && bandTouchesDiscXZ(x, z, capR, ceilingY, maxY, [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]]);
          return;
        }
        if (Math.max(y0, y1, y2) < minY) return;

        if (
          distToSegmentSqXZ(x, z, x0, z0, x1, z1) <= capRSq ||
          distToSegmentSqXZ(x, z, x1, z1, x2, z2) <= capRSq ||
          distToSegmentSqXZ(x, z, x2, z2, x0, z0) <= capRSq
        ) {
          hit = true;
        }
      });
      if (hit) return { blocked: true, hitNodeId: inst.nodeId };
    }
    return { blocked: false };
  }

  sweepHorizontalStep(
    eyePos: Vec3,
    deltaX: number,
    deltaZ: number,
    opts?: {
      eyeHeight?: number;
      radius?: number;
      maxSubstep?: number;
      maxStepUp?: number;
      ignoreNodeIds?: ReadonlySet<string>;
      poses?: FloorPoses;
    },
  ): { pos: Vec3; blocked: boolean; grounded: boolean } {
    const eyeHeight = opts?.eyeHeight ?? 1.65;
    const radius = opts?.radius ?? 0.34;
    const maxSubstep = opts?.maxSubstep ?? 0.28;
    const maxStepUp = opts?.maxStepUp ?? 0.65;
    const ignoreNodeIds = opts?.ignoreNodeIds;
    const poses = opts?.poses;

    let nx = eyePos[0];
    let ny = eyePos[1];
    let nz = eyePos[2];
    let blocked = false;
    let grounded = false;

    const total = Math.hypot(deltaX, deltaZ);
    const steps = Math.max(1, Math.ceil(total / Math.max(0.05, maxSubstep)));
    const stepX = deltaX / steps;
    const stepZ = deltaZ / steps;

    // On steep stairs the riser after next only clears once the body stands on the step being entered.
    const canEnter = (x: number, footY: number, z: number): boolean => {
      if (!this.testClearance(x, footY, z, { radius, ignoreNodeIds }).blocked) return true;
      const floorY = this.floorsAt(x, z, { maxY: footY + maxStepUp, includeShell: true, poses })[0]?.y;
      if (floorY === undefined || floorY <= footY) return false;
      return !this.testClearance(x, floorY, z, { radius, ignoreNodeIds, ceilingFromY: floorY + 0.05 }).blocked;
    };

    for (let s = 0; s < steps; s++) {
      const footY = ny - eyeHeight;
      if (Math.abs(stepX) > 1e-6) {
        if (canEnter(nx + stepX, footY, nz)) {
          nx += stepX;
        } else {
          blocked = true;
        }
      }
      if (Math.abs(stepZ) > 1e-6) {
        if (canEnter(nx, footY, nz + stepZ)) {
          nz += stepZ;
        } else {
          blocked = true;
        }
      }
      const floors = this.floorsAt(nx, nz, { maxY: footY + maxStepUp, includeShell: true, poses });
      if (floors.length > 0) {
        ny = floors[0]!.y + eyeHeight;
        grounded = true;
      }
    }
    return { pos: [nx, ny, nz], blocked, grounded };
  }

  private isInteriorFloor(x: number, floorY: number, z: number, allFloorsAtXZ: readonly FloorSample[]): boolean {
    if (this.testClearance(x, floorY, z).blocked) return false;
    const ceilingAbove = this.raycast([x, floorY + 0.5, z], [0, 1, 0], {
      includeShell: true,
      includeBillboards: false,
      walkMode: true,
      maxDist: 28,
    });
    if (ceilingAbove && ceilingAbove.point[1] >= floorY + 1.8) return true;
    return allFloorsAtXZ.length > 1 && floorY < allFloorsAtXZ[0]!.y - 0.5;
  }

  /** Eye position after a teleport to targetPos: snaps to the floor just under the target, as Walk Mode does. */
  teleportEyePos(targetPos: Vec3, eyeHeight = 1.65): Vec3 {
    const floor = this.floorsAt(targetPos[0], targetPos[2], { maxY: targetPos[1] + 2.0, includeShell: true })[0];
    return [targetPos[0], (floor ? floor.y : targetPos[1]) + eyeHeight, targetPos[2]];
  }

  findWalkSpawn(
    doc: AstrolabeDocument,
    orbitEye: Vec3,
    orbitTarget: Vec3,
    opts?: { sliceEnabled?: boolean; sliceY?: number; eyeHeight?: number; preferStartingSpawn?: boolean },
  ): { pos: Vec3; grounded: boolean; source: 'spawn' | 'interior-floor' | 'fallback' } {
    const eyeHeight = opts?.eyeHeight ?? 1.65;
    const sliceLimit = opts?.sliceEnabled && opts?.sliceY !== undefined ? opts.sliceY : Infinity;

    const resolveSpawnNode = (): { pos: Vec3; grounded: boolean; source: 'spawn' } | null => {
      const spawnNode = startingSpawn(listAllNodes(doc).filter((n) => n.visible !== false));
      if (!spawnNode) return null;
      const floors = this.floorsAt(spawnNode.t[0], spawnNode.t[2], { maxY: spawnNode.t[1] + 1.8, includeShell: true });
      const clear = floors.find((f) => !this.testClearance(spawnNode.t[0], f.y, spawnNode.t[2]).blocked);
      const y = clear ? clear.y : floors[0]?.y ?? spawnNode.t[1];
      return { pos: [spawnNode.t[0], y + eyeHeight, spawnNode.t[2]], grounded: floors.length > 0, source: 'spawn' };
    };

    if (opts?.preferStartingSpawn) {
      const preferred = resolveSpawnNode();
      if (preferred) return preferred;
    }

    const probeInterior = (x: number, z: number, maxFloorY: number): number | null => {
      const all = this.floorsAt(x, z, { includeShell: true });
      const candidates = all.filter((f) => f.y <= maxFloorY && !this.testClearance(x, f.y, z).blocked);
      for (const c of candidates) {
        if (this.isInteriorFloor(x, c.y, z, all)) return c.y;
      }
      return null;
    };

    const targetFloor = probeInterior(orbitTarget[0], orbitTarget[2], sliceLimit);
    if (targetFloor !== null) {
      return { pos: [orbitTarget[0], targetFloor + eyeHeight, orbitTarget[2]], grounded: true, source: 'interior-floor' };
    }

    const eyeFloor = probeInterior(orbitEye[0], orbitEye[2], Math.min(sliceLimit, orbitEye[1] + 0.5));
    if (eyeFloor !== null) {
      return { pos: [orbitEye[0], eyeFloor + eyeHeight, orbitEye[2]], grounded: true, source: 'interior-floor' };
    }

    const fallbackSpawn = resolveSpawnNode();
    if (fallbackSpawn) return fallbackSpawn;

    const fallbackFloors = this.floorsAt(orbitTarget[0], orbitTarget[2], { maxY: sliceLimit, includeShell: true });
    if (fallbackFloors.length > 0) {
      const chosen = fallbackFloors[fallbackFloors.length - 1]!;
      return { pos: [orbitTarget[0], chosen.y + eyeHeight, orbitTarget[2]], grounded: true, source: 'fallback' };
    }

    // Last resort: scan block centers cleanly inside the dungeon bounds
    for (const rootId of doc.rootOrder) {
      const r = doc.nodes[rootId];
      if (!r) continue;
      const cx = r.t[0] + CLASSIC_BLOCK_METRES * 0.5;
      const cz = r.t[2] + CLASSIC_BLOCK_METRES * 0.5;
      const fy = probeInterior(cx, cz, sliceLimit);
      if (fy !== null) return { pos: [cx, fy + eyeHeight, cz], grounded: true, source: 'fallback' };
    }

    return { pos: [orbitTarget[0], eyeHeight, orbitTarget[2]], grounded: false, source: 'fallback' };
  }

  /**
   * Distinct walkable floor elevations. Each root room or block is probed on a grid over its actual mesh
   * footprint (upward faces only), walkable markers add their origins, and the heights are binned at
   * 0.4 m. Histogram peaks closer than 2.4 m merge into the heavier one, and minor peaks (ramps, stair
   * treads, ledges, lone markers) under 8% of the strongest floor, or seen only once, are dropped, so stacked dungeon levels separate
   * cleanly while a single sloped floor stays one level.
   */
  computeFloorBookmarks(doc: AstrolabeDocument): FloorLevelBookmark[] {
    const samples: number[] = [];
    const walkableKinds = new Set(['spawn', 'exit', 'encounter', 'loot', 'trigger', 'waypoint']);
    const footprints = new Map<string, { minX: number; maxX: number; minZ: number; maxZ: number }>();
    for (const { inst } of this.items) {
      if (inst.isBillboard || inst.editorOnly) continue;
      const f = footprints.get(inst.parentBlockId);
      if (!f) {
        footprints.set(inst.parentBlockId, { minX: inst.bounds.min[0], maxX: inst.bounds.max[0], minZ: inst.bounds.min[2], maxZ: inst.bounds.max[2] });
      } else {
        f.minX = Math.min(f.minX, inst.bounds.min[0]);
        f.maxX = Math.max(f.maxX, inst.bounds.max[0]);
        f.minZ = Math.min(f.minZ, inst.bounds.min[2]);
        f.maxZ = Math.max(f.maxZ, inst.bounds.max[2]);
      }
    }
    for (const n of listAllNodes(doc)) {
      if (n.visible === false) continue;
      if (walkableKinds.has(n.kind) || n.components.some((c) => c.kind === 'waypointPath' || c.kind === 'encounter' || c.kind === 'loot')) {
        samples.push(n.t[1]);
      }
      if ((n.kind === 'room' || n.kind === 'block') && !n.parentId) {
        const f = footprints.get(n.id) ?? {
          minX: n.t[0], maxX: n.t[0] + CLASSIC_BLOCK_METRES, minZ: n.t[2], maxZ: n.t[2] + CLASSIC_BLOCK_METRES,
        };
        const nx = Math.max(2, Math.min(8, Math.ceil((f.maxX - f.minX) / 6.4)));
        const nz = Math.max(2, Math.min(8, Math.ceil((f.maxZ - f.minZ) / 6.4)));
        for (let i = 0; i < nx; i++) {
          for (let j = 0; j < nz; j++) {
            const px = f.minX + ((i + 0.5) / nx) * (f.maxX - f.minX);
            const pz = f.minZ + ((j + 0.5) / nz) * (f.maxZ - f.minZ);
            for (const fl of this.floorsAt(px, pz, { includeShell: true, skipWalkOnly: true })) samples.push(fl.y);
          }
        }
      }
    }

    if (samples.length === 0) {
      return [{ id: 'level-1', label: 'Level 1 (0.0m)', floorY: 0, sliceY: 2.8, nodeCount: 0 }];
    }

    const BIN = 0.4;
    const bins = new Map<number, number>();
    for (const y of samples) {
      const b = Math.round(y / BIN);
      bins.set(b, (bins.get(b) ?? 0) + 1);
    }
    const peaks = [...bins.entries()]
      .filter(([b, c]) => c >= (bins.get(b - 1) ?? 0) && c >= (bins.get(b + 1) ?? 0))
      .sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const strongest = peaks[0]![1];
    const minCount = Math.min(strongest, Math.max(2, strongest * 0.08));
    const kept: number[] = [];
    for (const [b, c] of peaks) {
      if (c < minCount) continue;
      if (kept.some((k) => Math.abs(k - b) * BIN < 2.4)) continue;
      kept.push(b);
    }
    kept.sort((a, b) => a - b);

    return kept.map((b, idx) => {
      let sum = 0;
      let count = 0;
      for (const y of samples) {
        if (Math.abs(y - b * BIN) <= 0.6) {
          sum += y;
          count++;
        }
      }
      const floorY = Number((count > 0 ? sum / count : b * BIN).toFixed(2));
      return {
        id: `level-${idx + 1}`,
        label: `Level ${idx + 1} (${floorY.toFixed(1)}m)`,
        floorY,
        sliceY: Number((floorY + 2.8).toFixed(1)),
        nodeCount: count,
      };
    });
  }
}
