type Read = (v: DataView, o: number) => number;
const KINDS: Record<number, [number, Read, number]> = {
  5120: [1, (v, o) => v.getInt8(o), 127], 5121: [1, (v, o) => v.getUint8(o), 255], 5122: [2, (v, o) => v.getInt16(o, true), 32767],
  5123: [2, (v, o) => v.getUint16(o, true), 65535], 5125: [4, (v, o) => v.getUint32(o, true), 4294967295], 5126: [4, (v, o) => v.getFloat32(o, true), 0],
};

export function gltfComponentSize(type: number, integerOnly = false): number {
  if (!KINDS[type] || (integerOnly && type === 5126)) throw new Error(`Unsupported glTF componentType ${type}.`);
  return KINDS[type][0];
}

export function readGltfComponent(view: DataView, off: number, type: number, normalized = false): number {
  const [, read, div] = KINDS[type]!;
  return normalized && div > 0 ? Math.max(read(view, off) / div, -1) : read(view, off);
}
