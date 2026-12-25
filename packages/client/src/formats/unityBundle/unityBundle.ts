/**
 * Zero-dependency reader for UnityFS asset bundles (DFU .dfmod files) over an async byte-range source, so a
 * multi-hundred-MB bundle is never read into memory whole. Supports uncompressed, LZ4, and LZ4HC chunk-based
 * bundles; LZMA bundles fail with a clear error. Texture2D and Texture2DArray objects decode on demand.
 */
import { bc7Decode } from './bc7.ts';
import { unpackUnityCrunch } from './crunch.ts';
import { dxtDecode } from './dxt.ts';
import { lz4BlockDecompress } from './lz4.ts';

/** Async byte-range access to a file: read returns at most length bytes starting at offset. */
export interface RangeSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export class UnityBundleError extends Error {
  constructor(message: string) {
    super(`unity bundle: ${message}`);
    this.name = 'UnityBundleError';
  }
}

/** A RangeSource over bytes already in memory (tests and small files). */
export function bytesRangeSource(bytes: Uint8Array): RangeSource {
  return {
    size: bytes.length,
    read: async (offset, length) => bytes.slice(offset, Math.min(bytes.length, offset + length)),
  };
}

/** Splits reads longer than maxChunk into several reads (the desktop caps one range read). */
export function chunkedRangeSource(src: RangeSource, maxChunk: number): RangeSource {
  return {
    size: src.size,
    async read(offset, length) {
      const end = Math.min(src.size, offset + length);
      if (end - offset <= maxChunk) return src.read(offset, Math.max(0, end - offset));
      const out = new Uint8Array(Math.max(0, end - offset));
      for (let at = offset; at < end; ) {
        const part = await src.read(at, Math.min(maxChunk, end - at));
        if (part.length === 0) throw new UnityBundleError(`short read at ${at}`);
        out.set(part, at - offset);
        at += part.length;
      }
      return out;
    },
  };
}

const utf8 = (b: Uint8Array): string => new TextDecoder('utf-8').decode(b);

class Reader {
  readonly view: DataView;
  pos = 0;
  constructor(readonly bytes: Uint8Array, public le = false) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get length(): number {
    return this.bytes.length;
  }
  private need(n: number): void {
    if (this.pos + n > this.bytes.length) throw new UnityBundleError(`read of ${n} bytes past the end`);
  }
  u8(): number {
    this.need(1);
    return this.bytes[this.pos++]!;
  }
  i8(): number {
    this.need(1);
    return this.view.getInt8(this.pos++);
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.pos, this.le);
    this.pos += 2;
    return v;
  }
  i16(): number {
    this.need(2);
    const v = this.view.getInt16(this.pos, this.le);
    this.pos += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.pos, this.le);
    this.pos += 4;
    return v;
  }
  i32(): number {
    this.need(4);
    const v = this.view.getInt32(this.pos, this.le);
    this.pos += 4;
    return v;
  }
  f32(): number {
    this.need(4);
    const v = this.view.getFloat32(this.pos, this.le);
    this.pos += 4;
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.pos, this.le);
    this.pos += 8;
    return v;
  }
  i64(): bigint {
    this.need(8);
    const v = this.view.getBigInt64(this.pos, this.le);
    this.pos += 8;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = this.view.getBigUint64(this.pos, this.le);
    this.pos += 8;
    return v;
  }
  bytesOf(n: number): Uint8Array {
    this.need(n);
    const v = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }
  cstr(): string {
    const start = this.pos;
    while (this.pos < this.bytes.length && this.bytes[this.pos] !== 0) this.pos++;
    const s = utf8(this.bytes.subarray(start, this.pos));
    this.pos++;
    return s;
  }
  align(n = 4): void {
    this.pos = (this.pos + n - 1) & ~(n - 1);
  }
}

const COMPRESSION_MASK = 0x3f;
const BLOCKS_INFO_AT_END = 0x80;
const BLOCK_INFO_NEED_PADDING = 0x200;
export const COMPRESSION = Object.freeze({ NONE: 0, LZMA: 1, LZ4: 2, LZ4HC: 3 });
const LZMA_MESSAGE = 'LZMA-compressed bundles are not supported; rebuild the mod with ChunkBasedCompression (LZ4) or uncompressed';

function decompress(src: Uint8Array, uncompressedSize: number, flags: number): Uint8Array {
  const mode = flags & COMPRESSION_MASK;
  if (mode === COMPRESSION.NONE) {
    if (src.length < uncompressedSize) throw new UnityBundleError(`stored block holds ${src.length} of ${uncompressedSize} bytes`);
    return src.subarray(0, uncompressedSize);
  }
  if (mode === COMPRESSION.LZ4 || mode === COMPRESSION.LZ4HC) return lz4BlockDecompress(src, uncompressedSize);
  if (mode === COMPRESSION.LZMA) throw new UnityBundleError(LZMA_MESSAGE);
  throw new UnityBundleError(`unknown compression ${mode}`);
}

export function parseUnityVersion(s: string | undefined): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(s ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

function usesNewArchiveFlags([a, b, c]: [number, number, number]): boolean {
  if (a < 2020) return false;
  if (a === 2020) return b > 3 || (b === 3 && c >= 34);
  if (a === 2021) return b > 3 || (b === 3 && c >= 2);
  if (a === 2022) return b > 1 || (b === 1 && c >= 1);
  return true;
}

export interface UnityFsFile {
  readonly path: string;
  readonly flags: number;
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface UnityFsArchive {
  readonly signature: string;
  readonly version: number;
  readonly unityVersion: string;
  readonly unityRevision: string;
  readonly flags: number;
  readonly files: readonly UnityFsFile[];
}

interface BlockInfo {
  uncompressedSize: number;
  compressedSize: number;
  flags: number;
}

const HEADER_PEEK = 4096;
/** Unity writes 128 KB blocks; 32 cached blocks let an in-order index pass decompress each block once. */
export const BLOCK_CACHE = 32;

function blockStream(src: RangeSource, dataStart: number, blocks: readonly BlockInfo[]) {
  const cOff: number[] = [];
  const uOff: number[] = [];
  let c = dataStart;
  let u = 0;
  for (const b of blocks) {
    cOff.push(c);
    uOff.push(u);
    c += b.compressedSize;
    u += b.uncompressedSize;
  }
  uOff.push(u);
  const total = u;
  const cache = new Map<number, Uint8Array>();
  const pending = new Map<number, Promise<Uint8Array>>();
  const block = (i: number): Promise<Uint8Array> => {
    const hit = cache.get(i);
    if (hit) {
      cache.delete(i);
      cache.set(i, hit);
      return Promise.resolve(hit);
    }
    const inflight = pending.get(i);
    if (inflight) return inflight;
    const b = blocks[i]!;
    const p = src.read(cOff[i]!, b.compressedSize).then((raw) => {
      const d = decompress(raw, b.uncompressedSize, b.flags);
      pending.delete(i);
      cache.set(i, d);
      while (cache.size > BLOCK_CACHE) cache.delete(cache.keys().next().value as number);
      return d;
    }, (err: unknown) => {
      pending.delete(i);
      throw err;
    });
    pending.set(i, p);
    return p;
  };
  return {
    size: total,
    /** Returns a fresh array (never a view into the cache). */
    async read(offset: number, length: number): Promise<Uint8Array> {
      if (!(offset >= 0) || !(length >= 0)) throw new UnityBundleError(`bad read ${offset}+${length}`);
      const end = Math.min(total, offset + length);
      const out = new Uint8Array(Math.max(0, end - offset));
      if (!out.length) return out;
      let lo = 0;
      let hi = blocks.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (uOff[mid]! <= offset) lo = mid;
        else hi = mid - 1;
      }
      let at = offset;
      let put = 0;
      for (let i = lo; i < blocks.length && at < end; i++) {
        const d = await block(i);
        const from = at - uOff[i]!;
        const n = Math.min(d.length - from, end - at);
        out.set(d.subarray(from, from + n), put);
        at += n;
        put += n;
      }
      return out;
    },
  };
}

/** Parses the UnityFS container header and directory, reading only the header and block directory bytes. */
export async function openUnityFs(src: RangeSource): Promise<UnityFsArchive> {
  const r = new Reader(await src.read(0, Math.min(src.size, HEADER_PEEK)), false);
  const signature = r.cstr();
  if (signature !== 'UnityFS') throw new UnityBundleError(`not a UnityFS archive (signature ${JSON.stringify(signature.slice(0, 16))})`);
  const version = r.u32();
  const unityVersion = r.cstr();
  const unityRevision = r.cstr();
  r.i64();
  const compressedInfoSize = r.u32();
  const uncompressedInfoSize = r.u32();
  const flags = r.u32();
  const engine = parseUnityVersion(unityRevision);
  const newFlags = usesNewArchiveFlags(engine);
  if (version >= 7 || (engine[0] === 2019 && (engine[1] > 4 || (engine[1] === 4 && engine[2] >= 15)))) r.align(16);
  const start = r.pos;
  if ((flags & COMPRESSION_MASK) === COMPRESSION.LZMA) throw new UnityBundleError(LZMA_MESSAGE);
  let pos = start;
  let infoBytes: Uint8Array;
  if (flags & BLOCKS_INFO_AT_END) {
    infoBytes = await src.read(src.size - compressedInfoSize, compressedInfoSize);
  } else {
    infoBytes = await src.read(start, compressedInfoSize);
    pos = start + compressedInfoSize;
  }
  if (infoBytes.length < compressedInfoSize) throw new UnityBundleError('the block directory runs past the end');
  const info = new Reader(decompress(infoBytes, uncompressedInfoSize, flags), false);
  info.bytesOf(16);
  const blockCount = info.i32();
  if (blockCount < 0 || blockCount > 1_000_000) throw new UnityBundleError(`implausible block count ${blockCount}`);
  const blocks: BlockInfo[] = [];
  for (let i = 0; i < blockCount; i++) {
    blocks.push({ uncompressedSize: info.u32(), compressedSize: info.u32(), flags: info.u16() });
  }
  if (blocks.some((b) => (b.flags & COMPRESSION_MASK) === COMPRESSION.LZMA)) throw new UnityBundleError(LZMA_MESSAGE);
  const nodeCount = info.i32();
  if (nodeCount < 0 || nodeCount > 100_000) throw new UnityBundleError(`implausible node count ${nodeCount}`);
  const nodes: Array<{ offset: number; size: number; flags: number; path: string }> = [];
  for (let i = 0; i < nodeCount; i++) {
    nodes.push({ offset: Number(info.i64()), size: Number(info.i64()), flags: info.u32(), path: info.cstr() });
  }
  if (newFlags && flags & BLOCK_INFO_NEED_PADDING) pos = (pos + 15) & ~15;
  if (flags & BLOCKS_INFO_AT_END) pos = start;
  const stream = blockStream(src, pos, blocks);
  const files: UnityFsFile[] = nodes.map((n) => ({
    path: n.path,
    flags: n.flags,
    size: n.size,
    read: (offset: number, length: number) => stream.read(n.offset + offset, Math.min(length, Math.max(0, n.size - offset))),
  }));
  return { signature, version, unityVersion, unityRevision, flags, files };
}

/** Offsets into the common string table for type tree names with the high bit set. */
const COMMON_STRINGS: ReadonlyMap<number, string> = new Map([
  [0, 'AABB'], [5, 'AnimationClip'], [19, 'AnimationCurve'], [34, 'AnimationState'], [49, 'Array'], [55, 'Base'],
  [60, 'BitField'], [69, 'bitset'], [76, 'bool'], [81, 'char'], [86, 'ColorRGBA'], [96, 'Component'], [106, 'data'],
  [111, 'deque'], [117, 'double'], [124, 'dynamic_array'], [138, 'FastPropertyName'], [155, 'first'], [161, 'float'],
  [167, 'Font'], [172, 'GameObject'], [183, 'Generic Mono'], [196, 'GradientNEW'], [208, 'GUID'], [213, 'GUIStyle'],
  [222, 'int'], [226, 'list'], [231, 'long long'], [241, 'map'], [245, 'Matrix4x4f'], [256, 'MdFour'],
  [263, 'MonoBehaviour'], [277, 'MonoScript'], [288, 'm_ByteSize'], [299, 'm_Curve'], [307, 'm_EditorClassIdentifier'],
  [331, 'm_EditorHideFlags'], [349, 'm_Enabled'], [359, 'm_ExtensionPtr'], [374, 'm_GameObject'], [387, 'm_Index'],
  [395, 'm_IsArray'], [405, 'm_IsStatic'], [416, 'm_MetaFlag'], [427, 'm_Name'], [434, 'm_ObjectHideFlags'],
  [452, 'm_PrefabInternal'], [469, 'm_PrefabParentObject'], [490, 'm_Script'], [499, 'm_StaticEditorFlags'],
  [519, 'm_Type'], [526, 'm_Version'], [536, 'Object'], [543, 'pair'], [548, 'PPtr<Component>'],
  [564, 'PPtr<GameObject>'], [581, 'PPtr<Material>'], [596, 'PPtr<MonoBehaviour>'], [616, 'PPtr<MonoScript>'],
  [633, 'PPtr<Object>'], [646, 'PPtr<Prefab>'], [659, 'PPtr<Sprite>'], [672, 'PPtr<TextAsset>'], [688, 'PPtr<Texture>'],
  [702, 'PPtr<Texture2D>'], [718, 'PPtr<Transform>'], [734, 'Prefab'], [741, 'Quaternionf'], [753, 'Rectf'],
  [759, 'RectInt'], [767, 'RectOffset'], [778, 'second'], [785, 'set'], [789, 'short'], [795, 'size'], [800, 'SInt16'],
  [807, 'SInt32'], [814, 'SInt64'], [821, 'SInt8'], [827, 'staticvector'], [840, 'string'], [847, 'TextAsset'],
  [857, 'TextMesh'], [866, 'Texture'], [874, 'Texture2D'], [884, 'Transform'], [894, 'TypelessData'], [907, 'UInt16'],
  [914, 'UInt32'], [921, 'UInt64'], [928, 'UInt8'], [934, 'unsigned int'], [947, 'unsigned long long'],
  [966, 'unsigned short'], [981, 'vector'], [988, 'Vector2f'], [997, 'Vector3f'], [1006, 'Vector4f'],
  [1015, 'm_ScriptingClassIdentifier'], [1042, 'Gradient'], [1051, 'Type*'], [1057, 'int2_storage'],
  [1070, 'int3_storage'], [1083, 'BoundsInt'], [1093, 'm_CorrespondingSourceObject'], [1121, 'm_PrefabInstance'],
  [1138, 'm_PrefabAsset'], [1152, 'FileSize'], [1161, 'Hash128'],
]);

const ALIGN_FLAG = 0x4000;

export interface TypeTreeNode {
  version: number;
  level: number;
  typeFlags: number;
  type: string;
  name: string;
  byteSize: number;
  index: number;
  metaFlag: number;
  children: TypeTreeNode[];
}

export type TreeValue = number | bigint | boolean | string | Uint8Array | TreeValue[] | { [key: string]: TreeValue };
type TreeRecord = { [key: string]: TreeValue };

function readTypeTreeBlob(r: Reader, version: number): TypeTreeNode {
  const nodeCount = r.i32();
  const stringSize = r.i32();
  if (nodeCount < 0 || nodeCount > 100_000 || stringSize < 0) throw new UnityBundleError('implausible type tree');
  const nodeSize = version >= 19 ? 32 : 24;
  const nodeBytes = r.bytesOf(nodeSize * nodeCount);
  const strings = r.bytesOf(stringSize);
  const nv = new DataView(nodeBytes.buffer, nodeBytes.byteOffset, nodeBytes.byteLength);
  const le = r.le;
  const str = (v: number): string => {
    if ((v & 0x80000000) === 0) {
      let end = v;
      while (end < strings.length && strings[end] !== 0) end++;
      return utf8(strings.subarray(v, end));
    }
    const off = v & 0x7fffffff;
    return COMMON_STRINGS.get(off) ?? String(off);
  };
  const root: TypeTreeNode = { version: 0, level: -1, typeFlags: 0, type: '', name: '', byteSize: 0, index: 0, metaFlag: 0, children: [] };
  const stack: TypeTreeNode[] = [root];
  let parent = root;
  let prev = root;
  for (let i = 0; i < nodeCount; i++) {
    const o = i * nodeSize;
    const node: TypeTreeNode = {
      version: nv.getUint16(o, le),
      level: nv.getUint8(o + 2),
      typeFlags: nv.getUint8(o + 3),
      type: str(nv.getUint32(o + 4, le)),
      name: str(nv.getUint32(o + 8, le)),
      byteSize: nv.getInt32(o + 12, le),
      index: nv.getInt32(o + 16, le),
      metaFlag: nv.getInt32(o + 20, le),
      children: [],
    };
    if (node.level > prev.level) {
      stack.push(parent);
      parent = prev;
    } else if (node.level < prev.level) {
      while (node.level <= parent.level) parent = stack.pop() ?? root;
    }
    parent.children.push(node);
    prev = node;
  }
  const top = root.children[0];
  if (!top) throw new UnityBundleError('empty type tree');
  return top;
}

/** From SerializedFile version 22 the 32-bit size slot is 0 and the real 64-bit size sits at offset 24. */
function looksSerialized(head: Uint8Array, size: number): boolean {
  if (head.length < 20) return false;
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const version = v.getUint32(8);
  if (version < 5 || version > 40) return false;
  if (version >= 22) {
    if (head.length < 48) return false;
    return Number(v.getBigInt64(24)) === size;
  }
  return v.getUint32(4) === size;
}

type Primitive = (r: Reader) => TreeValue;
const PRIMITIVES: Record<string, Primitive> = {
  bool: (r) => r.u8() !== 0,
  SInt8: (r) => r.i8(), UInt8: (r) => r.u8(), char: (r) => r.u8(),
  short: (r) => r.i16(), SInt16: (r) => r.i16(), UInt16: (r) => r.u16(), 'unsigned short': (r) => r.u16(),
  int: (r) => r.i32(), SInt32: (r) => r.i32(), UInt32: (r) => r.u32(), 'unsigned int': (r) => r.u32(), 'Type*': (r) => r.u32(),
  'long long': (r) => r.i64(), SInt64: (r) => r.i64(), UInt64: (r) => r.u64(), 'unsigned long long': (r) => r.u64(), FileSize: (r) => r.u64(),
  float: (r) => r.f32(), double: (r) => r.f64(),
};

function readValue(node: TypeTreeNode, r: Reader): TreeValue {
  let align = (node.metaFlag & ALIGN_FLAG) !== 0;
  let value: TreeValue;
  const prim = PRIMITIVES[node.type];
  if (prim) {
    value = prim(r);
  } else if (node.type === 'string') {
    const n = r.i32();
    if (n < 0) throw new UnityBundleError('negative string length');
    const raw = r.bytesOf(n);
    value = node.name === 'm_Script' ? raw.slice() : utf8(raw);
    align = true;
  } else if (node.type === 'TypelessData') {
    const n = r.i32();
    if (n < 0) throw new UnityBundleError('negative data length');
    value = r.bytesOf(n);
  } else if (node.children.length && node.children[0]!.type === 'Array') {
    const arr = node.children[0]!;
    if (arr.metaFlag & ALIGN_FLAG) align = true;
    const n = r.i32();
    if (n < 0) throw new UnityBundleError('negative array length');
    // Every element takes at least one byte, so a larger count is corrupt; checking first avoids a huge allocation.
    if (n > r.length - r.pos) throw new UnityBundleError(`array length ${n} exceeds the ${r.length - r.pos} bytes that remain`);
    const sub = arr.children[1];
    if (!sub) throw new UnityBundleError('array without an element type');
    if ((sub.type === 'UInt8' || sub.type === 'char') && !(sub.metaFlag & ALIGN_FLAG)) {
      value = r.bytesOf(n);
    } else {
      const list: TreeValue[] = new Array(n);
      for (let i = 0; i < n; i++) list[i] = readValue(sub, r);
      value = list;
    }
  } else {
    const rec: TreeRecord = {};
    for (const c of node.children) rec[c.name] = readValue(c, r);
    value = rec;
  }
  if (align) r.align(4);
  return value;
}

export interface SerializedObject {
  readonly pathId: bigint;
  readonly classId: number;
  readonly byteStart: number;
  readonly byteSize: number;
  /** Reads and parses the whole object. */
  read(): Promise<TreeRecord>;
  /** Parses top-level fields up to (not including) stopAt from a short prefix, or null when the prefix is too short. */
  head(stopAt: string, peek?: number): Promise<TreeRecord | null>;
}

export interface SerializedFileInfo {
  readonly name: string;
  readonly version: number;
  readonly unityVersion: string;
  readonly littleEndian: boolean;
  readonly objects: readonly SerializedObject[];
}

/** Parses a SerializedFile's metadata (types and object table) from a UnityFS entry, reading only the header region. */
export async function readSerializedFile(src: UnityFsFile, name: string): Promise<SerializedFileInfo> {
  const head = new Reader(await src.read(0, Math.min(src.size, 48)), false);
  let metadataSize = head.u32();
  head.u32();
  const headerVersion = head.u32();
  if (headerVersion >= 22) {
    head.u32();
    head.u8();
    head.bytesOf(3);
    metadataSize = head.u32();
  }
  const headerSize = headerVersion >= 22 ? 48 : 20;
  const r = new Reader(await src.read(0, Math.min(src.size, headerSize + metadataSize + 64)), false);
  metadataSize = r.u32();
  r.u32();
  const version = r.u32();
  let dataOffset = r.u32();
  if (version < 9) throw new UnityBundleError(`SerializedFile version ${version} is older than this reader`);
  const littleEndian = r.u8() === 0;
  r.bytesOf(3);
  if (version >= 22) {
    metadataSize = r.u32();
    r.i64();
    dataOffset = Number(r.i64());
    r.i64();
  }
  r.le = littleEndian;
  const unityVersion = r.cstr();
  r.i32();
  const enableTypeTree = version >= 13 ? r.u8() !== 0 : true;
  if (!enableTypeTree) throw new UnityBundleError(`${name} carries no type tree; this reader takes object layouts from it`);
  if (version < 14) throw new UnityBundleError(`SerializedFile ${version} (Unity 5.0 or older) is older than this reader`);
  const typeCount = r.i32();
  if (typeCount < 0 || typeCount > 10_000) throw new UnityBundleError(`implausible type count ${typeCount}`);
  const types: Array<{ classId: number; node: TypeTreeNode }> = [];
  for (let i = 0; i < typeCount; i++) {
    const classId = r.i32();
    if (version >= 16) r.u8();
    if (version >= 17) r.i16();
    if ((version < 16 && classId < 0) || (version >= 16 && classId === 114)) r.bytesOf(16);
    r.bytesOf(16);
    const node = readTypeTreeBlob(r, version);
    if (version >= 21) {
      const n = r.i32();
      r.bytesOf(4 * Math.max(0, n));
    }
    types.push({ classId, node });
  }
  const objectCount = r.i32();
  if (objectCount < 0 || objectCount > 1_000_000) throw new UnityBundleError(`implausible object count ${objectCount}`);
  const objects: SerializedObject[] = [];
  for (let i = 0; i < objectCount; i++) {
    r.align(4);
    const pathId = r.i64();
    const byteStart = version >= 22 ? Number(r.i64()) : r.u32();
    const byteSize = r.u32();
    const typeId = r.i32();
    const type = version < 16 ? types.find((t) => t.classId === typeId) : types[typeId];
    if (version < 16) r.u16();
    if (version >= 11 && version < 17) r.i16();
    if (version === 15 || version === 16) r.u8();
    const node = type?.node;
    const at = dataOffset + byteStart;
    objects.push({
      pathId,
      classId: type?.classId ?? -1,
      byteStart: at,
      byteSize,
      async read() {
        if (!node) throw new UnityBundleError('object has no type tree');
        const reader = new Reader(await src.read(at, byteSize), littleEndian);
        const v = readValue(node, reader);
        if (reader.pos !== byteSize) throw new UnityBundleError(`${node.type} read ${reader.pos} of ${byteSize} bytes`);
        return v as TreeRecord;
      },
      async head(stopAt: string, peek = 2048) {
        if (!node) return null;
        const reader = new Reader(await src.read(at, Math.min(byteSize, peek)), littleEndian);
        const value: TreeRecord = {};
        try {
          for (const c of node.children) {
            if (c.name === stopAt) return value;
            value[c.name] = readValue(c, reader);
          }
          return value;
        } catch {
          return null;
        }
      },
    });
  }
  return { name, version, unityVersion, littleEndian, objects };
}

export const CLASS_ID = Object.freeze({ Texture2D: 28, TextAsset: 49, AssetBundle: 142, Texture2DArray: 187 });
export const TEXTURE_FORMAT = Object.freeze({ Alpha8: 1, RGB24: 3, RGBA32: 4, ARGB32: 5, DXT1: 10, DXT5: 12, BC7: 25, DXT1Crunched: 28, DXT5Crunched: 29 });

/** A Texture2DArray stores a GraphicsFormat; each sRGB and UNorm pair maps to the TextureFormat decode it shares. */
const GRAPHICS_FORMAT: Readonly<Record<number, number>> = {
  4: TEXTURE_FORMAT.RGBA32, 8: TEXTURE_FORMAT.RGBA32,
  96: TEXTURE_FORMAT.DXT1, 97: TEXTURE_FORMAT.DXT1,
  100: TEXTURE_FORMAT.DXT5, 101: TEXTURE_FORMAT.DXT5,
  108: TEXTURE_FORMAT.BC7, 109: TEXTURE_FORMAT.BC7,
};

export interface DecodedTexture {
  width: number;
  height: number;
  /** RGBA bytes, top row first (like a decoded PNG). */
  rgba: Uint8Array;
}

/** Reads `size` bytes at `offset` of a streamed resource (.resS) inside the bundle. */
export type ResourceReader = (path: string, offset: number, size: number) => Promise<Uint8Array>;

const num = (v: TreeValue | undefined): number => (typeof v === 'bigint' ? Number(v) : typeof v === 'number' ? v : 0);
const bytesOf = (v: TreeValue | undefined): Uint8Array | null => (v instanceof Uint8Array ? v : null);

function mipBytes(format: number, w: number, h: number): number {
  const blocks = Math.max(1, Math.ceil(w / 4)) * Math.max(1, Math.ceil(h / 4));
  switch (format) {
    case TEXTURE_FORMAT.DXT1: return blocks * 8;
    case TEXTURE_FORMAT.DXT5:
    case TEXTURE_FORMAT.BC7: return blocks * 16;
    case TEXTURE_FORMAT.RGBA32:
    case TEXTURE_FORMAT.ARGB32: return w * h * 4;
    case TEXTURE_FORMAT.RGB24: return w * h * 3;
    case TEXTURE_FORMAT.Alpha8: return w * h;
    default: return 0;
  }
}

function flipRows(px: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const row = width * 4;
  for (let y = 0; y < height; y++) out.set(px.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  return out;
}

/** Decodes raw texel data of one mip level to RGBA, top row first. */
export function decodeTexels(format: number, src: Uint8Array, width: number, height: number, name = 'texture'): DecodedTexture {
  const n = width * height;
  const bpp: Record<number, number> = { [TEXTURE_FORMAT.RGBA32]: 4, [TEXTURE_FORMAT.ARGB32]: 4, [TEXTURE_FORMAT.RGB24]: 3, [TEXTURE_FORMAT.Alpha8]: 1 };
  if (bpp[format] && src.length < n * bpp[format]!) {
    throw new UnityBundleError(`${name} carries ${src.length} bytes for ${width}x${height} at ${bpp[format]} bytes a texel`);
  }
  let rgba: Uint8Array;
  switch (format) {
    case TEXTURE_FORMAT.RGBA32:
      rgba = src.slice(0, n * 4);
      break;
    case TEXTURE_FORMAT.ARGB32:
      rgba = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        rgba[i * 4] = src[i * 4 + 1]!;
        rgba[i * 4 + 1] = src[i * 4 + 2]!;
        rgba[i * 4 + 2] = src[i * 4 + 3]!;
        rgba[i * 4 + 3] = src[i * 4]!;
      }
      break;
    case TEXTURE_FORMAT.RGB24:
      rgba = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) {
        rgba[i * 4] = src[i * 3]!;
        rgba[i * 4 + 1] = src[i * 3 + 1]!;
        rgba[i * 4 + 2] = src[i * 3 + 2]!;
        rgba[i * 4 + 3] = 255;
      }
      break;
    case TEXTURE_FORMAT.Alpha8:
      rgba = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) rgba[i * 4 + 3] = src[i]!;
      break;
    case TEXTURE_FORMAT.DXT1:
      rgba = dxtDecode(src, width, height, false);
      break;
    case TEXTURE_FORMAT.DXT5:
      rgba = dxtDecode(src, width, height, true);
      break;
    case TEXTURE_FORMAT.BC7:
      rgba = bc7Decode(src, width, height);
      break;
    default:
      throw new UnityBundleError(`${name} is TextureFormat ${format}, which this reader does not decode`);
  }
  return { width, height, rgba: flipRows(rgba, width, height) };
}

/** Decodes a parsed Texture2D object (inline or streamed pixels, plain or Crunch-compressed). */
export async function decodeTexture2D(tex: TreeRecord, resource: ResourceReader | null): Promise<DecodedTexture> {
  const name = typeof tex.m_Name === 'string' ? tex.m_Name : 'texture';
  const format = num(tex.m_TextureFormat);
  const width = num(tex.m_Width);
  const height = num(tex.m_Height);
  const stream = tex.m_StreamData as TreeRecord | undefined;
  const streamSize = stream ? num(stream.size) : 0;
  const streamPath = stream && typeof stream.path === 'string' ? stream.path : '';
  let inline = bytesOf(tex['image data']);
  const fetchStream = async (offset: number, size: number): Promise<Uint8Array> => {
    if (!resource) throw new UnityBundleError(`${name} streams from ${streamPath} and no resource reader was given`);
    return resource(streamPath, num(stream!.offset) + offset, size);
  };
  if (format === TEXTURE_FORMAT.DXT1Crunched || format === TEXTURE_FORMAT.DXT5Crunched) {
    let crn = inline && inline.length ? inline : null;
    if (!crn && streamSize > 0) crn = await fetchStream(0, streamSize);
    if (!crn) throw new UnityBundleError(`${name} carries no image data`);
    const u = unpackUnityCrunch(crn, width, height);
    return { width: u.width, height: u.height, rgba: flipRows(dxtDecode(u.blocks, u.width, u.height, u.format === 'DXT5'), u.width, u.height) };
  }
  const size = mipBytes(format, width, height) || Math.max(0, inline?.length ?? streamSize);
  if ((!inline || !inline.length) && streamSize > 0) inline = await fetchStream(0, size);
  if (!inline || !inline.length) throw new UnityBundleError(`${name} carries no image data`);
  return decodeTexels(format, inline, width, height, name);
}

/** Decodes one slice of a parsed Texture2DArray; slices are stored slice-major with mip 0 first. */
export async function decodeTextureArrayLayer(arr: TreeRecord, layer: number, resource: ResourceReader | null): Promise<DecodedTexture> {
  const name = typeof arr.m_Name === 'string' ? arr.m_Name : 'array';
  const format = GRAPHICS_FORMAT[num(arr.m_Format)];
  if (format === undefined) throw new UnityBundleError(`${name} is GraphicsFormat ${num(arr.m_Format)}, which this reader does not decode`);
  const depth = num(arr.m_Depth) | 0;
  if (!depth || layer < 0 || layer >= depth) throw new UnityBundleError(`${name} has no layer ${layer}`);
  const width = num(arr.m_Width);
  const height = num(arr.m_Height);
  const inline = bytesOf(arr['image data']);
  const stream = arr.m_StreamData as TreeRecord | undefined;
  const total = num(arr.m_DataSize) || (inline?.length ?? 0) || (stream ? num(stream.size) : 0);
  const per = Math.floor(total / depth);
  let slice: Uint8Array | null = null;
  if (inline && inline.length) slice = inline.subarray(layer * per, (layer + 1) * per);
  else if (stream && num(stream.size) > 0 && typeof stream.path === 'string') {
    if (!resource) throw new UnityBundleError(`${name} streams from ${stream.path} and no resource reader was given`);
    slice = await resource(stream.path, num(stream.offset) + layer * per, per);
  }
  if (!slice) throw new UnityBundleError(`${name} carries no image data`);
  return decodeTexels(format, slice, width, height, `${name}[${layer}]`);
}

export interface BundleTextureEntry {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly format: number;
  readonly kind: 'texture2d' | 'array';
  readonly depth?: number;
  readonly object: SerializedObject;
}

/** Opens a UnityFS bundle and lists its Texture2D and Texture2DArray objects without reading pixel data. */
export async function readUnityBundleTextures(src: RangeSource): Promise<{ archive: UnityFsArchive; textures: BundleTextureEntry[]; resource: ResourceReader }> {
  const archive = await openUnityFs(src);
  const resources = new Map<string, UnityFsFile>();
  const assets: SerializedFileInfo[] = [];
  for (const f of archive.files) {
    if (looksSerialized(await f.read(0, 48), f.size)) assets.push(await readSerializedFile(f, f.path));
    else resources.set(f.path, f);
  }
  const resource: ResourceReader = async (path, offset, size) => {
    const base = path.slice(path.lastIndexOf('/') + 1);
    const res = resources.get(base) ?? resources.get(path) ?? [...resources.values()].find((r) => r.path.endsWith(`/${base}`));
    if (!res) throw new UnityBundleError(`resource ${path} is not in the container`);
    if (offset < 0 || size < 0 || offset + size > res.size) throw new UnityBundleError(`${path} stream ${offset}+${size} runs past ${res.size} bytes`);
    return res.read(offset, size);
  };
  const textures: BundleTextureEntry[] = [];
  for (const a of assets) {
    for (const o of a.objects) {
      if (o.classId !== CLASS_ID.Texture2D && o.classId !== CLASS_ID.Texture2DArray) continue;
      try {
        const h = (await o.head('image data')) ?? (await o.read());
        if (typeof h.m_Name !== 'string') continue;
        const isArray = o.classId === CLASS_ID.Texture2DArray;
        textures.push({
          name: h.m_Name,
          width: num(h.m_Width),
          height: num(h.m_Height),
          format: isArray ? num(h.m_Format) : num(h.m_TextureFormat),
          kind: isArray ? 'array' : 'texture2d',
          ...(isArray ? { depth: num(h.m_Depth) } : {}),
          object: o,
        });
      } catch {
        // A malformed object is skipped; the rest of the bundle stays usable.
      }
    }
  }
  return { archive, textures, resource };
}
