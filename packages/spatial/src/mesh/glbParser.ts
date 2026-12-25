import {
  gltfComponentSize,
  MAX_POIM_VERTICES,
  readGltfComponent,
  type PoimMaterialGroup,
  type PoimMeshData,
} from '@astrolabe/core';
import { collectMeshInstances, mirroredTransform, type GltfNode } from './gltfNodes.ts';
import { computeSmoothNormals } from './meshShared.ts';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const GLB_CHUNK_JSON = 0x4e4f534a; // 'JSON'
const GLB_CHUNK_BIN = 0x004e4942; // 'BIN\0'
const MAX_GLB_INDICES = MAX_POIM_VERTICES * 12;

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4';
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfJson {
  accessors?: GltfAccessor[];
  bufferViews?: GltfBufferView[];
  meshes?: Array<{
    name?: string;
    primitives?: Array<{
      attributes?: { POSITION?: number; NORMAL?: number; TEXCOORD_0?: number };
      indices?: number;
      material?: number;
      mode?: number;
    }>;
  }>;
  nodes?: GltfNode[];
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
}

function readAccessorValues(
  json: GltfJson,
  bin: Uint8Array,
  accessorIdx: number,
  expectedComponents: number,
): Float32Array | Uint32Array {
  const acc = json.accessors?.[accessorIdx];
  if (!acc || acc.bufferView === undefined) throw new Error(`Invalid glTF accessor ${accessorIdx}.`);
  const bv = json.bufferViews?.[acc.bufferView];
  if (!bv) throw new Error(`Invalid glTF bufferView ${acc.bufferView}.`);
  const baseOffset = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const compSize = gltfComponentSize(acc.componentType, expectedComponents === 1);
  const stride = bv.byteStride ?? expectedComponents * compSize;
  if (stride < expectedComponents * compSize) throw new Error('glTF bufferView byteStride is smaller than its element.');
  if (!Number.isSafeInteger(acc.count) || acc.count < 0 || acc.count > MAX_GLB_INDICES) throw new Error(`glTF accessor count ${acc.count} exceeds the ${MAX_GLB_INDICES} index limit.`);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const required = baseOffset + (acc.count > 0 ? (acc.count - 1) * stride + expectedComponents * compSize : 0);
  if (required > bin.byteLength) throw new Error('glTF binary buffer is truncated.');
  if (expectedComponents === 1) {
    const out = new Uint32Array(acc.count);
    for (let i = 0; i < acc.count; i++) {
      const off = baseOffset + i * stride;
      out[i] = readGltfComponent(view, off, acc.componentType);
    }
    return out;
  }
  const out = new Float32Array(acc.count * expectedComponents);
  for (let i = 0; i < acc.count; i++) {
    const off = baseOffset + i * stride;
    for (let c = 0; c < expectedComponents; c++) {
      out[i * expectedComponents + c] = readGltfComponent(view, off + c * compSize, acc.componentType, acc.normalized);
    }
  }
  return out;
}

/** Expands a strip (mode 5) or fan (mode 6) into a triangle list with the winding glTF defines. */
function triangleList(src: Uint32Array, mode: number): Uint32Array {
  if (mode === 4) return src;
  const out = new Uint32Array(Math.max(0, src.length - 2) * 3);
  for (let i = 0; i + 2 < src.length; i++) {
    const tri = mode === 5 ? [src[i]!, src[i + 1 + (i % 2)]!, src[i + 2 - (i % 2)]!] : [src[i + 1]!, src[i + 2]!, src[0]!];
    out.set(tri, i * 3);
  }
  return out;
}

/** Parses binary glTF 2.0 (.glb) into merged PoimMeshData applying the node hierarchy of the active scene. */
export function parseGlbToPoim(glbBytes: Uint8Array, name = 'Custom GLB'): PoimMeshData {
  if (glbBytes.byteLength < 20) throw new Error('GLB file is truncated.');
  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error('Invalid GLB magic header.');
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error(`Unsupported GLB version ${version}; expected glTF 2.0.`);
  const totalLen = Math.min(glbBytes.byteLength, view.getUint32(8, true));

  let pos = 12;
  let jsonChunk: Uint8Array | null = null;
  let binChunk: Uint8Array = new Uint8Array(0);
  while (pos + 8 <= totalLen) {
    const chunkLen = view.getUint32(pos, true);
    const chunkType = view.getUint32(pos + 4, true);
    pos += 8;
    if (pos + chunkLen > totalLen) throw new Error('GLB chunk exceeds file bounds.');
    if (chunkType === GLB_CHUNK_JSON) jsonChunk = glbBytes.subarray(pos, pos + chunkLen);
    else if (chunkType === GLB_CHUNK_BIN) binChunk = glbBytes.subarray(pos, pos + chunkLen);
    pos += chunkLen;
  }
  if (!jsonChunk) throw new Error('GLB file is missing its JSON chunk.');
  const gltf = JSON.parse(new TextDecoder().decode(jsonChunk)) as GltfJson;
  const meshes = gltf.meshes ?? [];
  if (meshes.length === 0) throw new Error('GLB file contains no meshes.');

  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outIdx: number[] = [];
  const groups: PoimMaterialGroup[] = [];
  const missingNormals: Array<{ vertex: number; vertexCount: number; index: number; indexCount: number }> = [];

  for (const inst of collectMeshInstances(gltf, meshes.length)) {
    const mesh = meshes[inst.mesh];
    if (!mesh) continue;
    const { point, normal, flipped } = mirroredTransform(inst.world);
    for (const prim of mesh.primitives ?? []) {
      const posIdx = prim.attributes?.POSITION;
      const mode = prim.mode ?? 4;
      if (mode < 0 || mode > 6) throw new Error(`GLB primitive has unknown mode ${mode}.`);
      // Modes 0 to 3 are points and lines, which have no surface to import.
      if (posIdx === undefined || mode < 4) continue;
      const pArr = readAccessorValues(gltf, binChunk, posIdx, 3) as Float32Array;
      const vCount = pArr.length / 3;
      const baseV = outPos.length / 3;
      if (baseV + vCount > MAX_POIM_VERTICES) throw new Error(`GLB mesh exceeds ${MAX_POIM_VERTICES} vertex limit.`);
      const nArr = prim.attributes?.NORMAL !== undefined ? (readAccessorValues(gltf, binChunk, prim.attributes.NORMAL, 3) as Float32Array) : null;
      const tArr = prim.attributes?.TEXCOORD_0 !== undefined ? (readAccessorValues(gltf, binChunk, prim.attributes.TEXCOORD_0, 2) as Float32Array) : null;
      for (let i = 0; i < vCount; i++) {
        outPos.push(...point(pArr[i * 3]!, pArr[i * 3 + 1]!, pArr[i * 3 + 2]!));
        if (nArr) outNorm.push(...normal(nArr[i * 3]!, nArr[i * 3 + 1]!, nArr[i * 3 + 2]!));
        else outNorm.push(0, 1, 0);
        if (tArr) outUv.push(tArr[i * 2]!, tArr[i * 2 + 1]!);
        else outUv.push(0, 0);
      }
      const startIdx = outIdx.length;
      const iArr = prim.indices !== undefined
        ? (readAccessorValues(gltf, binChunk, prim.indices, 1) as Uint32Array)
        : Uint32Array.from({ length: vCount }, (_, i) => i);
      const tris = triangleList(iArr, mode);
      if (startIdx + tris.length > MAX_GLB_INDICES) throw new Error(`GLB mesh exceeds the ${MAX_GLB_INDICES} index limit.`);
      for (let i = 0; i < tris.length; i++) outIdx.push(baseV + tris[i]!);
      // The X mirror reverses winding unless the node transform already mirrors once.
      if (!flipped) {
        for (let i = startIdx; i + 2 < outIdx.length; i += 3) [outIdx[i + 1], outIdx[i + 2]] = [outIdx[i + 2]!, outIdx[i + 1]!];
      }
      const count = outIdx.length - startIdx;
      if (!nArr) missingNormals.push({ vertex: baseV, vertexCount: vCount, index: startIdx, indexCount: count });
      if (count > 0) {
        const mIdx = prim.material ?? 0;
        groups.push({ name: mesh.name ?? `mat-${mIdx}`, materialIndex: mIdx, indexStart: startIdx, indexCount: count });
      }
    }
  }
  if (outPos.length === 0 || outIdx.length === 0) throw new Error('GLB file contains no valid triangles (points and lines are not imported).');
  const positions = new Float32Array(outPos);
  const indices = new Uint32Array(outIdx);
  const normals = new Float32Array(outNorm);
  for (const m of missingNormals) {
    const local = indices.slice(m.index, m.index + m.indexCount).map((v) => v - m.vertex);
    const smooth = computeSmoothNormals(positions.subarray(m.vertex * 3, (m.vertex + m.vertexCount) * 3), local);
    normals.set(smooth, m.vertex * 3);
  }
  return { name, positions, normals, uvs: new Float32Array(outUv), indices, groups };
}
