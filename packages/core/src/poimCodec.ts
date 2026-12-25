export interface PoimMaterialGroup {
  name: string;
  materialIndex: number;
  indexStart: number;
  indexCount: number;
}

export interface PoimMeshData {
  name: string;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  groups: PoimMaterialGroup[];
}

export const MAX_POIM_VERTICES = 250_000;
const POIM_MAGIC = 0x4d494f50; // 'POIM' little-endian

export function encodePoimBlob(mesh: PoimMeshData): Uint8Array {
  const metaBytes = new TextEncoder().encode(JSON.stringify({ name: mesh.name, groups: mesh.groups }));
  const vCount = mesh.positions.length / 3;
  const iCount = mesh.indices.length;
  const headerLen = 16;
  const total = headerLen + metaBytes.byteLength + vCount * 32 + iCount * 4;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, POIM_MAGIC, true);
  view.setUint32(4, vCount, true);
  view.setUint32(8, iCount, true);
  view.setUint32(12, metaBytes.byteLength, true);
  let off = headerLen;
  out.set(metaBytes, off); off += metaBytes.byteLength;
  const writeF32 = (arr: Float32Array) => {
    for (let i = 0; i < arr.length; i++) { view.setFloat32(off, arr[i]!, true); off += 4; }
  };
  writeF32(mesh.positions);
  writeF32(mesh.normals);
  writeF32(mesh.uvs);
  for (let i = 0; i < iCount; i++) { view.setUint32(off, mesh.indices[i]!, true); off += 4; }
  return out;
}

export function decodePoimBlob(bytes: Uint8Array): PoimMeshData {
  if (bytes.byteLength < 16) throw new Error('POIM blob is truncated.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== POIM_MAGIC) throw new Error('Invalid POIM blob header.');
  const vCount = view.getUint32(4, true);
  const iCount = view.getUint32(8, true);
  const metaLen = view.getUint32(12, true);
  if (vCount > MAX_POIM_VERTICES || bytes.byteLength < 16 + metaLen + vCount * 32 + iCount * 4) {
    throw new Error('POIM blob payload is invalid or truncated.');
  }
  let off = 16;
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(off, off + metaLen))) as { name: string; groups: PoimMaterialGroup[] };
  off += metaLen;
  const readF32 = (len: number) => {
    const arr = new Float32Array(len);
    for (let i = 0; i < len; i++) { arr[i] = view.getFloat32(off, true); off += 4; }
    return arr;
  };
  const positions = readF32(vCount * 3);
  const normals = readF32(vCount * 3);
  const uvs = readF32(vCount * 2);
  const indices = new Uint32Array(iCount);
  for (let i = 0; i < iCount; i++) { indices[i] = view.getUint32(off, true); off += 4; }
  return { name: meta.name ?? 'Custom Mesh', positions, normals, uvs, indices, groups: meta.groups ?? [] };
}
