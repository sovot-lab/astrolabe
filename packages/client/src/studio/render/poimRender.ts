import {
  applyMat3,
  decodePoimBlob,
  nodeRotationMat3,
  type AssetMode,
  type DocNode,
  type PoimMaterialGroup,
  type PoimMeshComponent,
  type PoimMeshData,
} from '@astrolabe/core';
import { computeBounds, type SpatialMeshInstance } from '@astrolabe/spatial';
import type { DynamicPartData } from './chunkBatcher.ts';

function buildAabbColliderMesh(min: [number, number, number], max: [number, number, number]): {
  positions: Float32Array;
  indices: Uint32Array;
} {
  const [x0, y0, z0] = min;
  const [x1, y1, z1] = max;
  const positions = new Float32Array([
    x0, y0, z0,
    x1, y0, z0,
    x1, y1, z0,
    x0, y1, z0,
    x0, y0, z1,
    x1, y0, z1,
    x1, y1, z1,
    x0, y1, z1,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, // back (-Z)
    4, 5, 6, 4, 6, 7, // front (+Z)
    0, 4, 7, 0, 7, 3, // left (-X)
    1, 2, 6, 1, 6, 5, // right (+X)
    3, 6, 2, 3, 7, 6, // top (+Y)
    0, 1, 5, 0, 5, 4, // bottom (-Y)
  ]);
  return { positions, indices };
}

/** Decodes a POIM custom mesh node into renderable parts and physics-shaped spatial colliders. */
export function buildPoimNodeGeometry(
  node: DocNode,
  comp: PoimMeshComponent,
  blobBytes: Uint8Array | undefined,
  parentBlockId: string,
  blockIdx: number,
  opts?: { assetMode?: AssetMode },
): { parts: DynamicPartData[]; spatial: SpatialMeshInstance[] } {
  if (!blobBytes || blobBytes.byteLength === 0) {
    return { parts: [], spatial: [] };
  }
  let mesh: PoimMeshData;
  try {
    mesh = decodePoimBlob(blobBytes);
  } catch {
    return { parts: [], spatial: [] };
  }
  const vCount = Math.floor(mesh.positions.length / 3);
  if (vCount === 0 || mesh.indices.length < 3) {
    return { parts: [], spatial: [] };
  }

  const rot = nodeRotationMat3(node);
  const sx = node.s[0];
  const sy = node.s[1];
  const sz = node.s[2];
  const invSx = Math.abs(sx) > 1e-5 ? 1 / sx : 1;
  const invSy = Math.abs(sy) > 1e-5 ? 1 / sy : 1;
  const invSz = Math.abs(sz) > 1e-5 ? 1 / sz : 1;

  const worldPos = new Float32Array(vCount * 3);
  const worldNorm = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const o = i * 3;
    const rp = applyMat3(rot, [
      mesh.positions[o]! * sx,
      mesh.positions[o + 1]! * sy,
      mesh.positions[o + 2]! * sz,
    ]);
    worldPos[o] = node.t[0] + rp[0];
    worldPos[o + 1] = node.t[1] + rp[1];
    worldPos[o + 2] = node.t[2] + rp[2];

    const rn = applyMat3(rot, [
      (mesh.normals[o] ?? 0) * invSx,
      (mesh.normals[o + 1] ?? 1) * invSy,
      (mesh.normals[o + 2] ?? 0) * invSz,
    ]);
    const nl = Math.hypot(rn[0], rn[1], rn[2]);
    if (nl > 1e-6) {
      worldNorm[o] = rn[0] / nl;
      worldNorm[o + 1] = rn[1] / nl;
      worldNorm[o + 2] = rn[2] / nl;
    } else {
      worldNorm[o + 1] = 1;
    }
  }

  const hiddenSet = new Set<number>(comp.hiddenFaces ?? []);
  const groups: PoimMaterialGroup[] =
    mesh.groups.length > 0
      ? mesh.groups
      : [{ name: 'default', materialIndex: 0, indexStart: 0, indexCount: mesh.indices.length }];

  const mode: AssetMode = opts?.assetMode ?? 'fallback';
  const defaultArchive = 74;
  const defaultRecord = 2;
  const parts: DynamicPartData[] = [];
  const allVisibleTris: number[] = [];

  for (const grp of groups) {
    const start = Math.max(0, grp.indexStart);
    const end = Math.min(mesh.indices.length, start + grp.indexCount);
    const filtered: number[] = [];
    for (let k = start; k + 2 < end; k += 3) {
      const triIdx = Math.floor(k / 3);
      if (hiddenSet.has(triIdx)) continue;
      const i0 = mesh.indices[k]!;
      const i1 = mesh.indices[k + 1]!;
      const i2 = mesh.indices[k + 2]!;
      if (i0 >= vCount || i1 >= vCount || i2 >= vCount) continue;
      filtered.push(i0, i1, i2);
      allVisibleTris.push(i0, i1, i2);
    }
    if (filtered.length === 0) continue;

    const ov = comp.materialOverrides?.[grp.materialIndex];
    let archive = defaultArchive;
    let record = defaultRecord;
    let textureKey = `${mode}:${archive}:${record}`;
    if (ov?.textureSha) {
      textureKey = `blob:${ov.textureSha}`;
    } else if (
      typeof ov?.textureArchive === 'number' &&
      Number.isFinite(ov.textureArchive) &&
      typeof ov?.textureRecord === 'number' &&
      Number.isFinite(ov.textureRecord)
    ) {
      archive = ov.textureArchive;
      record = ov.textureRecord;
      textureKey = `${mode}:${archive}:${record}`;
    }
    const tint: [number, number, number] = ov?.tint
      ? [ov.tint[0], ov.tint[1], ov.tint[2]]
      : [1, 1, 1];
    const alpha = ov?.alpha !== undefined ? Math.max(0.05, Math.min(1, ov.alpha)) : 1;
    const emissive = ov?.emissive !== undefined ? Math.max(0, ov.emissive) : 0.04;

    let partPos = worldPos;
    let partNorm = worldNorm;
    let partUvs = mesh.uvs;
    let partIdx = new Uint32Array(filtered);
    let vertCount = vCount;

    if (comp.doubleSided) {
      vertCount = vCount * 2;
      partPos = new Float32Array(vertCount * 3);
      partPos.set(worldPos, 0);
      partPos.set(worldPos, vCount * 3);
      partNorm = new Float32Array(vertCount * 3);
      partNorm.set(worldNorm, 0);
      for (let i = 0; i < worldNorm.length; i++) partNorm[vCount * 3 + i] = -worldNorm[i]!;
      partUvs = new Float32Array(vertCount * 2);
      partUvs.set(mesh.uvs, 0);
      partUvs.set(mesh.uvs, vCount * 2);
      partIdx = new Uint32Array(filtered.length * 2);
      partIdx.set(filtered, 0);
      for (let k = 0; k < filtered.length; k += 3) {
        partIdx[filtered.length + k] = vCount + filtered[k]!;
        partIdx[filtered.length + k + 1] = vCount + filtered[k + 2]!;
        partIdx[filtered.length + k + 2] = vCount + filtered[k + 1]!;
      }
    }

    const blockIndices = new Float32Array(vertCount).fill(blockIdx);
    const tints = new Float32Array(vertCount * 3);
    for (let i = 0; i < vertCount; i++) {
      tints[i * 3] = tint[0];
      tints[i * 3 + 1] = tint[1];
      tints[i * 3 + 2] = tint[2];
    }

    parts.push({
      nodeId: node.id,
      parentBlockId,
      blockIdx,
      textureKey,
      archive,
      record,
      texelUv: false,
      alpha,
      emissive,
      tint,
      isShellOrCeiling: false,
      editorOnly: false,
      walkOnly: false,
      positions: partPos,
      normals: partNorm,
      uvs: partUvs,
      blockIndices,
      tints,
      indices: partIdx,
    });
  }

  const spatial: SpatialMeshInstance[] = [];
  if (allVisibleTris.length >= 3) {
    // Shape none keeps a pick-only mesh: walk queries skip editorOnly instances.
    const pickOnly = comp.physicsShape === 'none';
    if (pickOnly || comp.physicsShape === 'prim') {
      spatial.push({
        id: `${node.id}#poim`,
        nodeId: node.id,
        parentBlockId,
        positions: worldPos,
        indices: new Uint32Array(allVisibleTris),
        bounds: computeBounds(worldPos),
        isShellOrCeiling: false,
        editorOnly: pickOnly,
        walkOnly: false,
      });
    } else {
      const bounds = computeBounds(worldPos);
      const box = buildAabbColliderMesh(bounds.min, bounds.max);
      spatial.push({
        id: `${node.id}#poim`,
        nodeId: node.id,
        parentBlockId,
        positions: box.positions,
        indices: box.indices,
        bounds,
        isShellOrCeiling: false,
        editorOnly: false,
        walkOnly: false,
      });
    }
  }

  return { parts, spatial };
}
