import {
  applyMat3,
  buildPrimMesh,
  hasNonYawRotation,
  listAllNodes,
  METRES_PER_UNIT,
  nodeRotationMat3,
  type Arch3dMesh,
  type AstrolabeDocument,
  type DocNode,
  type EncounterComponent,
  type FlatComponent,
  type LootComponent,
  type MeshComponent,
  type PoimMeshComponent,
  type PrimComponent,
  type TriggerComponent,
  type Vec3,
} from '@astrolabe/core';
import { computeBounds, parentBlockOf, type SpatialMeshInstance } from '@astrolabe/spatial';
import type { TargetId } from '@astrolabe/targets';
import { classicEnemyTextureArchive, classicLootTexture } from '../assetCatalog.ts';
import type { SpriteKind } from '../assetSource.ts';
import { applyDungeonTextureTable } from './dungeonTextureTables.ts';
import { forEachArchSubMesh } from './modelBatch.ts';
import { buildPoimNodeGeometry } from './poimRender.ts';
import { SceneGeometryCache, type NodeGeometry, type StaticBatch } from './sceneGeometryCache.ts';

export interface StaticChunkData {
  key: string;
  blockIdx?: number;
  textureKey: string;
  archive: number;
  record: number;
  texelUv: boolean;
  alpha: number;
  emissive: number;
  isShellOrCeiling: boolean;
  editorOnly: boolean;
  walkOnly: boolean;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  blockIndices: Float32Array;
  tints: Float32Array;
  indices: Uint32Array;
}

export interface BillboardItemData {
  nodeId: string;
  parentBlockId: string;
  blockIdx: number;
  center: Vec3;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  isClassicFlat: boolean;
  emissive: number;
  alpha: number;
  tint: [number, number, number];
}

export interface BillboardGroupData {
  key: string;
  textureKey: string;
  archive: number;
  record: number;
  spriteKind: SpriteKind;
  editorOnly: boolean;
  isEditorMarker?: boolean;
  items: BillboardItemData[];
}

export interface DynamicPartData {
  nodeId: string;
  parentBlockId: string;
  blockIdx: number;
  textureKey: string;
  archive: number;
  record: number;
  texelUv: boolean;
  alpha: number;
  emissive: number;
  tint: [number, number, number];
  isShellOrCeiling: boolean;
  editorOnly: boolean;
  walkOnly: boolean;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  blockIndices: Float32Array;
  tints: Float32Array;
  indices: Uint32Array;
}

export interface SceneGeometryData {
  blockIndexById: Map<string, number>;
  staticChunks: StaticChunkData[];
  billboardGroups: BillboardGroupData[];
  dynamicParts: DynamicPartData[];
  spatialInstances: SpatialMeshInstance[];
}

function buildBoxTriMesh(center: Vec3, size: Vec3): { pos: number[]; norm: number[]; uv: number[]; idx: number[] } {
  const hx = size[0] * 0.5;
  const hy = size[1];
  const hz = size[2] * 0.5;
  const faces: Array<{ pts: Vec3[]; n: Vec3 }> = [
    { pts: [[-hx, 0, hz], [hx, 0, hz], [hx, hy, hz], [-hx, hy, hz]], n: [0, 0, 1] },
    { pts: [[hx, 0, -hz], [-hx, 0, -hz], [-hx, hy, -hz], [hx, hy, -hz]], n: [0, 0, -1] },
    { pts: [[-hx, hy, -hz], [-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz]], n: [0, 1, 0] },
    { pts: [[-hx, 0, hz], [-hx, 0, -hz], [hx, 0, -hz], [hx, 0, hz]], n: [0, -1, 0] },
    { pts: [[hx, 0, hz], [hx, 0, -hz], [hx, hy, -hz], [hx, hy, hz]], n: [1, 0, 0] },
    { pts: [[-hx, 0, -hz], [-hx, 0, hz], [-hx, hy, hz], [-hx, hy, -hz]], n: [-1, 0, 0] },
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (const f of faces) {
    const base = pos.length / 3;
    const uvs: Array<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];
    for (let i = 0; i < 4; i++) {
      const p = f.pts[i]!;
      pos.push(center[0] + p[0], center[1] + p[1], center[2] + p[2]);
      norm.push(f.n[0], f.n[1], f.n[2]);
      uv.push(uvs[i]![0], uvs[i]![1]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { pos, norm, uv, idx };
}

/** Flat closed cylinder with outward faces, matching the ring drawn for a sphere trigger. */
function buildDiscTriMesh(center: Vec3, radius: number, height: number, segs = 32): { pos: number[]; idx: number[] } {
  const [x, y, z] = center;
  const pos = [x, y, z, x, y + height, z];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const rx = x + Math.cos(a) * radius, rz = z + Math.sin(a) * radius;
    pos.push(rx, y, rz, rx, y + height, rz);
  }
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    const lo = 2 + i * 2, hi = lo + 1;
    const nextLo = 2 + ((i + 1) % segs) * 2, nextHi = nextLo + 1;
    idx.push(1, nextHi, hi, 0, lo, nextLo, lo, hi, nextHi, lo, nextHi, nextLo);
  }
  return { pos, idx };
}

function buildCrossPickMesh(center: Vec3, width: number, height: number): { pos: Float32Array; idx: Uint32Array } {
  const hw = width * 0.5;
  const planes: Vec3[][] = [
    [[-hw, 0, 0], [hw, 0, 0], [hw, height, 0], [-hw, height, 0]],
    [[0, 0, -hw], [0, 0, hw], [0, height, hw], [0, height, -hw]],
  ];
  const pos: number[] = [];
  const idx: number[] = [];
  for (const pts of planes) {
    const base = pos.length / 3;
    for (const p of pts) {
      pos.push(center[0] + p[0], center[1] + p[1], center[2] + p[2]);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { pos: new Float32Array(pos), idx: new Uint32Array(idx) };
}

export function collectSceneGeometry(
  doc: AstrolabeDocument,
  getArch3dMesh: (modelId: number) => Arch3dMesh | null,
  targetId: TargetId,
  opts?: {
    dynamicNodeIds?: ReadonlySet<string>;
    /** World size of each loaded sprite, so the pick mesh of a classic flat matches what is drawn. */
    spriteSizes?: ReadonlyMap<string, { w: number; h: number }>;
    getBlob?: (hash: string) => Uint8Array | undefined;
    /** Classic dungeon texture remap (DFU DungeonTextureTables); omitted for exterior stages. */
    dungeonTextures?: { worldClimate: number; table: readonly number[] };
    /** Reuses the geometry of unchanged nodes and chunks from the last build. */
    cache?: SceneGeometryCache;
  },
): SceneGeometryData {
  const isArena2 = doc.assetMode === 'arena2';
  const dynIds = opts?.dynamicNodeIds ?? new Set<string>();
  const blockIndexById = new Map<string, number>();
  let nextBlockIdx = 0;
  for (const id of doc.rootOrder) {
    if (!blockIndexById.has(id)) blockIndexById.set(id, nextBlockIdx++);
  }
  const blockIndexFor = (pBlock: string): number => {
    const found = blockIndexById.get(pBlock);
    if (found !== undefined) return found;
    const assigned = nextBlockIdx++;
    blockIndexById.set(pBlock, assigned);
    return assigned;
  };

  const cache = opts?.cache ?? new SceneGeometryCache();
  const dt = opts?.dungeonTextures;
  cache.begin(`${doc.assetMode}|${targetId}|${dt ? `${dt.worldClimate}:${dt.table.join(',')}` : ''}`);
  const inputs = { getArch3dMesh, getBlob: opts?.getBlob, spriteSizes: opts?.spriteSizes };
  // The node being emitted writes here.
  let out: NodeGeometry;

  const pushTriBatch = (
    nodeId: string,
    parentBlockId: string,
    blockIdx: number,
    pos: readonly number[],
    norm: readonly number[],
    uv: ArrayLike<number>,
    idx: readonly number[],
    cfg: {
      textureKey: string;
      archive: number;
      record: number;
      texelUv: boolean;
      alpha: number;
      emissive: number;
      tint: [number, number, number];
      isShellOrCeiling: boolean;
      editorOnly: boolean;
      walkOnly: boolean;
      faceIndexByTri?: number[];
    },
  ) => {
    const posArr = new Float32Array(pos);
    const idxArr = new Uint32Array(idx);
    out.spatial.push({
      id: `${nodeId}#${out.spatial.length}`,
      nodeId,
      parentBlockId,
      positions: posArr,
      indices: idxArr,
      bounds: computeBounds(posArr),
      isShellOrCeiling: cfg.isShellOrCeiling,
      editorOnly: cfg.editorOnly,
      walkOnly: cfg.walkOnly,
      faceIndexByTri: cfg.faceIndexByTri,
    });

    if (dynIds.has(nodeId)) {
      const vCount = pos.length / 3;
      const bArr = new Float32Array(vCount).fill(blockIdx);
      const tArr = new Float32Array(vCount * 3);
      for (let i = 0; i < vCount; i++) {
        tArr[i * 3] = cfg.tint[0];
        tArr[i * 3 + 1] = cfg.tint[1];
        tArr[i * 3 + 2] = cfg.tint[2];
      }
      out.dynamics.push({
        nodeId,
        parentBlockId,
        blockIdx,
        textureKey: cfg.textureKey,
        archive: cfg.archive,
        record: cfg.record,
        texelUv: cfg.texelUv,
        alpha: cfg.alpha,
        emissive: cfg.emissive,
        tint: cfg.tint,
        isShellOrCeiling: cfg.isShellOrCeiling,
        editorOnly: cfg.editorOnly,
        walkOnly: cfg.walkOnly,
        positions: posArr,
        normals: new Float32Array(norm),
        uvs: new Float32Array(uv),
        blockIndices: bArr,
        tints: tArr,
        indices: idxArr,
      });
      return;
    }

    const alphaBucket = cfg.alpha >= 0.99 ? '1' : cfg.alpha.toFixed(2);
    const key = `${blockIdx}|${cfg.textureKey}|${cfg.texelUv ? 1 : 0}|${alphaBucket}|${cfg.emissive.toFixed(2)}|${cfg.isShellOrCeiling ? 1 : 0}|${cfg.editorOnly ? 1 : 0}|${cfg.walkOnly ? 1 : 0}`;
    const { tint, faceIndexByTri: _faces, ...head } = cfg;
    out.statics.push({ key, head, blockIdx, tint, pos, norm, uv, idx });
  };

  const pushBox = (
    nodeId: string,
    parentBlockId: string,
    blockIdx: number,
    center: Vec3,
    size: Vec3,
    archive: number,
    record: number,
    tint: [number, number, number],
    alpha = 1,
    emissive = 0,
    isShell = false,
    flags?: { editorOnly?: boolean; walkOnly?: boolean },
  ) => {
    const m = buildBoxTriMesh(center, size);
    pushTriBatch(nodeId, parentBlockId, blockIdx, m.pos, m.norm, m.uv, m.idx, {
      textureKey: `${doc.assetMode}:${archive}:${record}`,
      archive,
      record,
      texelUv: false,
      alpha,
      emissive,
      tint,
      isShellOrCeiling: isShell,
      editorOnly: Boolean(flags?.editorOnly),
      walkOnly: Boolean(flags?.walkOnly),
    });
  };

  const pushBillboard = (
    nodeId: string,
    parentBlockId: string,
    blockIdx: number,
    center: Vec3,
    width: number,
    height: number,
    scaleX: number,
    scaleY: number,
    isClassicFlat: boolean,
    archive: number,
    record: number,
    spriteKind: SpriteKind,
    tint: [number, number, number],
    emissive = 0.2,
    editorOnly = false,
    isEditorMarker = false,
  ) => {
    const textureKey = `${doc.assetMode}:${spriteKind}:${archive}:${record}`;
    const size = isClassicFlat && spriteKind !== 'light' ? opts?.spriteSizes?.get(textureKey) : undefined;
    if (isClassicFlat && spriteKind !== 'light') {
      out.sizeKey = textureKey;
      out.size = size;
    }
    if (size) {
      width = Number((size.w * scaleX).toFixed(3));
      height = Number((size.h * scaleY).toFixed(3));
    }
    const pick = buildCrossPickMesh(center, width, height);
    out.spatial.push({
      id: `${nodeId}#bb${out.spatial.length}`,
      nodeId,
      parentBlockId,
      positions: pick.pos,
      indices: pick.idx,
      bounds: computeBounds(pick.pos),
      isBillboard: true,
      editorOnly,
    });

    const key = `${textureKey}|${editorOnly ? 1 : 0}|${isEditorMarker ? 1 : 0}`;
    out.billboards.push({
      key,
      head: { key, textureKey, archive, record, spriteKind, editorOnly, isEditorMarker },
      item: {
        nodeId,
        parentBlockId,
        blockIdx,
        center: [...center],
        width,
        height,
        scaleX,
        scaleY,
        isClassicFlat,
        emissive,
        alpha: 1,
        tint,
      },
    });
  };

  const emitNode = (node: DocNode, pBlock: string, bIdx: number): void => {

    const archComp = node.components.find((c) => c.kind === 'archRef');
    if (archComp && archComp.kind === 'archRef') {
      const mesh = getArch3dMesh(archComp.modelId);
      out.modelId = archComp.modelId;
      out.mesh = mesh;
      if (mesh && mesh.positions.length > 0) {
        forEachArchSubMesh(mesh, nodeRotationMat3(node), node.t, node.s, (sm, data) => {
          const dt = opts?.dungeonTextures;
          const texArchive = dt ? applyDungeonTextureTable(sm.textureArchive, dt.worldClimate, dt.table) : sm.textureArchive;
          pushTriBatch(node.id, pBlock, bIdx, data.pos, data.norm, data.uv, data.idx, {
            textureKey: `${doc.assetMode}:${texArchive}:${sm.textureRecord}`,
            archive: texArchive,
            record: sm.textureRecord,
            texelUv: true,
            alpha: 1,
            emissive: 0.04,
            tint: [1, 1, 1],
            isShellOrCeiling: false,
            editorOnly: false,
            walkOnly: false,
          });
        });
      } else {
        pushBox(node.id, pBlock, bIdx, node.t, [1.5, 2.5, 1.5], 120, 0, [0.7, 0.78, 0.9]);
      }
      return;
    }

    const prim = node.components.find((c) => c.kind === 'prim') as PrimComponent | undefined;
    const meshComp = !prim ? (node.components.find((c) => c.kind === 'mesh') as MeshComponent | undefined) : undefined;
    if (prim || meshComp) {
      const built = prim ? buildPrimMesh(prim) : meshComp!;
      const rot = nodeRotationMat3(node);
      const tiltedWarning = targetId === 'dfo' && hasNonYawRotation(node.r);
      const tint: [number, number, number] = tiltedWarning
        ? [1.15, 0.52, 0.48]
        : isArena2
          ? [1.02, 0.94, 0.84]
          : [0.9, 0.95, 1.04];

      const groups = new Map<string, { arch: number; rec: number; pos: number[]; norm: number[]; uv: number[]; idx: number[]; faceIndexByTri: number[] }>();
      for (let fi = 0; fi < built.faces.length; fi++) {
        const face = built.faces[fi]!;
        if (face.points.length < 3) continue;
        const [arch, rec] = face.texture;
        const gKey = `${arch}:${rec}`;
        let grp = groups.get(gKey);
        if (!grp) {
          grp = { arch, rec, pos: [], norm: [], uv: [], idx: [], faceIndexByTri: [] };
          groups.set(gKey, grp);
        }
        const p0 = built.points[face.points[0]!]!;
        const p1 = built.points[face.points[1]!]!;
        const p2 = built.points[face.points[2]!]!;
        const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
        const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
        const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const lnx = nx / nl, lny = ny / nl, lnz = nz / nl;
        const isx = Math.abs(node.s[0]) > 1e-5 ? 1 / node.s[0] : 1;
        const isy = Math.abs(node.s[1]) > 1e-5 ? 1 / node.s[1] : 1;
        const isz = Math.abs(node.s[2]) > 1e-5 ? 1 / node.s[2] : 1;
        const snx = lnx * isx, sny = lny * isy, snz = lnz * isz;
        const snl = Math.hypot(snx, sny, snz) || 1;
        const fn = applyMat3(rot, [snx / snl, sny / snl, snz / snl]);
        const uvPerMetre = 1 / 3.2;

        const su = face.uv?.scale?.[0] ?? 1;
        const sv = face.uv?.scale?.[1] ?? 1;
        const ou = face.uv?.offset?.[0] ?? 0;
        const ov = face.uv?.offset?.[1] ?? 0;
        const ang = ((face.uv?.angle ?? 0) * Math.PI) / 180;
        const cosA = Math.cos(ang);
        const sinA = Math.sin(ang);

        const vBase = grp.pos.length / 3;
        for (let vi = 0; vi < face.points.length; vi++) {
          const pt = built.points[face.points[vi]!]!;
          const lx = pt[0] * METRES_PER_UNIT * node.s[0];
          const ly = pt[1] * METRES_PER_UNIT * node.s[1];
          const lz = pt[2] * METRES_PER_UNIT * node.s[2];
          const wp = applyMat3(rot, [lx, ly, lz]);
          grp.pos.push(node.t[0] + wp[0], node.t[1] + wp[1], node.t[2] + wp[2]);
          grp.norm.push(fn[0], fn[1], fn[2]);
          let baseU: number;
          let baseV: number;
          if (Math.abs(lny) >= Math.abs(lnx) && Math.abs(lny) >= Math.abs(lnz)) {
            baseU = lx * uvPerMetre;
            baseV = lz * uvPerMetre;
          } else if (Math.abs(lnx) >= Math.abs(lnz)) {
            baseU = lz * uvPerMetre;
            baseV = -ly * uvPerMetre;
          } else {
            baseU = lx * uvPerMetre;
            baseV = -ly * uvPerMetre;
          }
          const u0 = baseU * su;
          const v0 = baseV * sv;
          const ru = ang !== 0 ? u0 * cosA - v0 * sinA : u0;
          const rv = ang !== 0 ? u0 * sinA + v0 * cosA : v0;
          grp.uv.push(ru + ou, rv + ov);
        }
        for (let k = 1; k + 1 < face.points.length; k++) {
          grp.idx.push(vBase, vBase + k, vBase + k + 1);
          grp.faceIndexByTri.push(fi);
        }
      }
      for (const grp of groups.values()) {
        pushTriBatch(node.id, pBlock, bIdx, grp.pos, grp.norm, grp.uv, grp.idx, {
          textureKey: `${doc.assetMode}:${grp.arch}:${grp.rec}`,
          archive: grp.arch,
          record: grp.rec,
          texelUv: false,
          alpha: 1,
          emissive: 0.03,
          tint,
          isShellOrCeiling: prim ? prim.surface !== undefined : Boolean(node.meta?.walkOnlyCeiling),
          editorOnly: false,
          walkOnly: prim ? prim.surface === 'ceiling' : Boolean(node.meta?.walkOnlyCeiling),
          faceIndexByTri: grp.faceIndexByTri,
        });
      }
      return;
    }

    const poim = node.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent | undefined;
    if (poim) {
      out.blobHash = poim.assetHash;
      out.blob = opts?.getBlob?.(poim.assetHash);
      const built = buildPoimNodeGeometry(node, poim, out.blob, pBlock, bIdx, { assetMode: doc.assetMode });
      out.dynamics.push(...built.parts);
      out.spatial.push(...built.spatial);
      return;
    }

    const trig = node.components.find((c) => c.kind === 'trigger') as TriggerComponent | undefined;
    if (trig) {
      // Invisible pick proxy keeps hover and click picking intact while overlays draw the visual volume.
      const base: Vec3 = [node.t[0], node.t[1] + 0.03, node.t[2]];
      const m = trig.shape === 'sphere'
        ? buildDiscTriMesh(base, Math.max(0.25, trig.radius), 0.14)
        : buildBoxTriMesh(base, [trig.halfExtents[0] * 2, 0.14, trig.halfExtents[2] * 2]);
      const posArr = new Float32Array(m.pos);
      out.spatial.push({
        id: `${node.id}#trig`,
        nodeId: node.id,
        parentBlockId: pBlock,
        positions: posArr,
        indices: new Uint32Array(m.idx),
        bounds: computeBounds(posArr),
        editorOnly: true,
      });
      return;
    }

    if (node.kind === 'light') {
      pushBillboard(node.id, pBlock, bIdx, [node.t[0], node.t[1] - 0.35, node.t[2]], 0.7, 0.7, 1, 1, false, 199, 11, 'light', [1.2, 0.95, 0.55], 0.55, true, true);
    } else if (node.kind === 'flat') {
      const flat = node.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
      const arch = flat?.textureArchive ?? 210;
      const sx = Math.max(0.5, node.s[0]);
      const sy = Math.max(0.5, node.s[1]);
      pushBillboard(node.id, pBlock, bIdx, node.t, 0.85 * sx, 1.65 * sy, sx, sy, arch !== 199, arch, flat?.textureRecord ?? 0, 'flat', [1, 1, 1], 0.22, arch === 199, arch === 199);
    } else if (node.kind === 'spawn' || node.kind === 'exit') {
      pushBillboard(node.id, pBlock, bIdx, node.t, 0.95, 1.2, 1, 1, false, 199, node.kind === 'spawn' ? 10 : 8, node.kind, node.kind === 'spawn' ? [0.65, 1.0, 0.75] : [1.0, 0.65, 0.6], 0.35, true, true);
    } else if (node.kind === 'encounter') {
      const enc = node.components.find((c) => c.kind === 'encounter') as EncounterComponent | undefined;
      if (isArena2 && enc) {
        const tex = classicEnemyTextureArchive(enc.enemyId);
        pushBillboard(node.id, pBlock, bIdx, node.t, 1.15, 1.85, Math.max(0.5, node.s[0]), Math.max(0.5, node.s[1]), true, tex.archive, tex.record, 'encounter', [1, 1, 1], 0.18);
      } else {
        pushBillboard(node.id, pBlock, bIdx, node.t, 0.95, 1.75, 1, 1, false, 199, 16, 'encounter', [1.15, 0.72, 0.68], 0.3);
      }
    } else if (node.kind === 'loot') {
      const loot = node.components.find((c) => c.kind === 'loot') as LootComponent | undefined;
      if (isArena2 && loot) {
        const tex = classicLootTexture(loot.lootTable);
        pushBillboard(node.id, pBlock, bIdx, node.t, 0.95, 0.95, Math.max(0.5, node.s[0]), Math.max(0.5, node.s[1]), true, tex.archive, tex.record, 'loot', [1, 1, 1], 0.18);
      } else {
        pushBillboard(node.id, pBlock, bIdx, node.t, 0.85, 0.85, 1, 1, false, 210, 1, 'loot', [1.15, 0.98, 0.65], 0.25);
      }
    } else if (node.kind === 'scenario') {
      pushBillboard(node.id, pBlock, bIdx, [node.t[0], node.t[1] + 0.9, node.t[2]], 0.7, 0.7, 1, 1, false, 199, 11, 'scenario', [0.75, 0.95, 1.15], 0.45, true, true);
    } else if (node.kind === 'script' || node.components.some((c) => c.kind === 'scriptRule')) {
      const pick = buildCrossPickMesh([node.t[0], node.t[1] + 0.5, node.t[2]], 0.75, 0.75);
      out.spatial.push({ id: `${node.id}#script`, nodeId: node.id, parentBlockId: pBlock, positions: pick.pos, indices: pick.idx, bounds: computeBounds(pick.pos), isBillboard: true, editorOnly: true });
    } else if (node.kind === 'sound' || node.components.some((c) => c.kind === 'ambientSound')) {
      const pick = buildCrossPickMesh(node.t, 0.8, 0.9);
      out.spatial.push({ id: `${node.id}#sound`, nodeId: node.id, parentBlockId: pBlock, positions: pick.pos, indices: pick.idx, bounds: computeBounds(pick.pos), isBillboard: true, editorOnly: true });
    }
  };

  const chunkParts = new Map<string, StaticBatch[]>();
  const bbMap = new Map<string, BillboardGroupData>();
  const dynamicParts: DynamicPartData[] = [];
  const spatialInstances: SpatialMeshInstance[] = [];
  for (const node of listAllNodes(doc)) {
    if (node.visible === false) continue;
    const pBlock = parentBlockOf(doc, node);
    const bIdx = blockIndexFor(pBlock);
    const dynamic = dynIds.has(node.id);
    let geometry = cache.lookup(node, pBlock, bIdx, dynamic, inputs);
    if (!geometry) {
      out = { parentBlockId: pBlock, blockIdx: bIdx, dynamic, statics: [], dynamics: [], billboards: [], spatial: [] };
      emitNode(node, pBlock, bIdx);
      geometry = out;
      cache.store(node, geometry);
    }
    for (const b of geometry.statics) {
      const parts = chunkParts.get(b.key);
      if (parts) parts.push(b);
      else chunkParts.set(b.key, [b]);
    }
    for (const b of geometry.billboards) {
      let group = bbMap.get(b.key);
      if (!group) bbMap.set(b.key, (group = { ...b.head, items: [] }));
      group.items.push(b.item);
    }
    for (const part of geometry.dynamics) dynamicParts.push(part);
    for (const inst of geometry.spatial) spatialInstances.push(inst);
  }

  return {
    blockIndexById,
    staticChunks: cache.staticChunks(chunkParts),
    billboardGroups: cache.billboardGroups(bbMap),
    dynamicParts,
    spatialInstances,
  };
}
