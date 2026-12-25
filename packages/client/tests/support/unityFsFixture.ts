/**
 * Builds small UnityFS bundles in memory for reader tests: one SerializedFile (version 21, type trees on)
 * holding Texture2D and Texture2DArray objects, plus an optional .resS resource for streamed pixels.
 */

type Spec = { type: string; name: string; align?: boolean; children?: Spec[] };

const STREAM_SPEC: Spec = {
  type: 'StreamingInfo',
  name: 'm_StreamData',
  children: [
    { type: 'UInt64', name: 'offset' },
    { type: 'unsigned int', name: 'size' },
    { type: 'string', name: 'path' },
  ],
};

const TEXTURE2D_SPEC: Spec = {
  type: 'Texture2D',
  name: 'Base',
  children: [
    { type: 'string', name: 'm_Name' },
    { type: 'int', name: 'm_Width' },
    { type: 'int', name: 'm_Height' },
    { type: 'int', name: 'm_TextureFormat' },
    { type: 'int', name: 'm_MipCount' },
    { type: 'TypelessData', name: 'image data', align: true },
    STREAM_SPEC,
  ],
};

const ARRAY_SPEC: Spec = {
  type: 'Texture2DArray',
  name: 'Base',
  children: [
    { type: 'string', name: 'm_Name' },
    { type: 'int', name: 'm_Width' },
    { type: 'int', name: 'm_Height' },
    { type: 'int', name: 'm_Depth' },
    { type: 'int', name: 'm_Format' },
    { type: 'int', name: 'm_MipCount' },
    { type: 'unsigned int', name: 'm_DataSize' },
    { type: 'TypelessData', name: 'image data', align: true },
    STREAM_SPEC,
  ],
};

class Writer {
  private buf = new Uint8Array(256);
  len = 0;
  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  private dv(n: number): DataView {
    this.ensure(n);
    return new DataView(this.buf.buffer, this.len, n);
  }
  u8(v: number): this {
    this.ensure(1);
    this.buf[this.len++] = v & 0xff;
    return this;
  }
  u16(v: number, le: boolean): this {
    this.dv(2).setUint16(0, v, le);
    this.len += 2;
    return this;
  }
  i16(v: number, le: boolean): this {
    this.dv(2).setInt16(0, v, le);
    this.len += 2;
    return this;
  }
  u32(v: number, le: boolean): this {
    this.dv(4).setUint32(0, v >>> 0, le);
    this.len += 4;
    return this;
  }
  i32(v: number, le: boolean): this {
    this.dv(4).setInt32(0, v, le);
    this.len += 4;
    return this;
  }
  i64(v: number, le: boolean): this {
    this.dv(8).setBigInt64(0, BigInt(v), le);
    this.len += 8;
    return this;
  }
  bytes(b: Uint8Array): this {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
    return this;
  }
  cstr(s: string): this {
    return this.bytes(new TextEncoder().encode(s)).u8(0);
  }
  align(n: number): this {
    while (this.len % n) this.u8(0);
    return this;
  }
  setU32(at: number, v: number, le: boolean): void {
    new DataView(this.buf.buffer).setUint32(at, v >>> 0, le);
  }
  done(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function flatten(spec: Spec, level = 0, out: Array<Spec & { level: number }> = []): Array<Spec & { level: number }> {
  out.push({ ...spec, level });
  for (const c of spec.children ?? []) flatten(c, level + 1, out);
  return out;
}

function typeTreeBlob(w: Writer, spec: Spec): void {
  const nodes = flatten(spec);
  const strings: string[] = [];
  const offsets = new Map<string, number>();
  let size = 0;
  const strOff = (s: string): number => {
    const hit = offsets.get(s);
    if (hit !== undefined) return hit;
    offsets.set(s, size);
    strings.push(s);
    size += new TextEncoder().encode(s).length + 1;
    return offsets.get(s)!;
  };
  for (const n of nodes) {
    strOff(n.type);
    strOff(n.name);
  }
  w.i32(nodes.length, true).i32(size, true);
  nodes.forEach((n, i) => {
    w.u16(1, true).u8(n.level).u8(0);
    w.u32(strOff(n.type), true).u32(strOff(n.name), true);
    w.i32(-1, true).i32(i, true).i32(n.align ? 0x4000 : 0, true);
    w.i64(0, true);
  });
  for (const s of strings) w.cstr(s);
}

type Value = number | string | Uint8Array | { [k: string]: Value };

function writeValue(w: Writer, spec: Spec, v: Value, start: number): void {
  const align4 = () => {
    while ((w.len - start) % 4) w.u8(0);
  };
  switch (spec.type) {
    case 'int':
      w.i32(v as number, true);
      break;
    case 'unsigned int':
      w.u32(v as number, true);
      break;
    case 'UInt64':
      w.i64(v as number, true);
      break;
    case 'string': {
      const b = new TextEncoder().encode(v as string);
      w.i32(b.length, true).bytes(b);
      align4();
      break;
    }
    case 'TypelessData': {
      const b = v as Uint8Array;
      w.i32(b.length, true).bytes(b);
      break;
    }
    default: {
      const rec = v as Record<string, Value>;
      for (const c of spec.children ?? []) writeValue(w, c, rec[c.name]!, start);
    }
  }
  if (spec.align) align4();
}

export interface FixtureTexture {
  readonly name: string;
  readonly format: number;
  readonly width: number;
  readonly height: number;
  /** Texel bytes as Unity stores them (bottom row first). */
  readonly data: Uint8Array;
  /** Store pixels in the .resS resource instead of inline. */
  readonly stream?: boolean;
}

export interface FixtureArray {
  readonly name: string;
  readonly graphicsFormat: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly data: Uint8Array;
}

export interface FixtureOptions {
  readonly textures: readonly FixtureTexture[];
  readonly arrays?: readonly FixtureArray[];
  readonly compression?: 'none' | 'lz4' | 'lz4hc';
  /** Marks the block directory as LZMA so readers must refuse the bundle. */
  readonly lzmaInfo?: boolean;
  /** Marks the data blocks (not the directory) as LZMA. */
  readonly lzmaBlocks?: boolean;
  readonly blockSize?: number;
  /** Bytes of padding appended to the resource, to make the bundle larger than the directory region. */
  readonly resourcePadding?: number;
}

const CAB = 'CAB-0123456789abcdef';

function buildSerializedFile(opts: FixtureOptions, resource: Writer): Uint8Array {
  const objects: Array<{ typeIndex: number; data: Uint8Array }> = [];
  const streamRef = (bytes: Uint8Array) => {
    const offset = resource.len;
    resource.bytes(bytes).align(16);
    return { offset, size: bytes.length, path: `archive:/${CAB}/${CAB}.resS` };
  };
  const noStream = { offset: 0, size: 0, path: '' };
  for (const t of opts.textures) {
    const w = new Writer();
    writeValue(w, TEXTURE2D_SPEC, {
      m_Name: t.name,
      m_Width: t.width,
      m_Height: t.height,
      m_TextureFormat: t.format,
      m_MipCount: 1,
      'image data': t.stream ? new Uint8Array(0) : t.data,
      m_StreamData: t.stream ? streamRef(t.data) : noStream,
    }, 0);
    objects.push({ typeIndex: 0, data: w.done() });
  }
  for (const a of opts.arrays ?? []) {
    const w = new Writer();
    writeValue(w, ARRAY_SPEC, {
      m_Name: a.name,
      m_Width: a.width,
      m_Height: a.height,
      m_Depth: a.depth,
      m_Format: a.graphicsFormat,
      m_MipCount: 1,
      m_DataSize: a.data.length,
      'image data': a.data,
      m_StreamData: noStream,
    }, 0);
    objects.push({ typeIndex: 1, data: w.done() });
  }

  const meta = new Writer();
  meta.cstr('2019.4.40f1').i32(5, true).u8(1);
  meta.i32(2, true);
  for (const [classId, spec] of [[28, TEXTURE2D_SPEC], [187, ARRAY_SPEC]] as const) {
    meta.i32(classId, true).u8(0).i16(-1, true).bytes(new Uint8Array(16));
    typeTreeBlob(meta, spec);
    meta.i32(0, true);
  }
  // Object table entries align to 4 bytes from the start of the file; the header is 20 bytes.
  const HEADER = 20;
  meta.i32(objects.length, true);
  let dataAt = 0;
  const placed = objects.map((o) => {
    dataAt = (dataAt + 7) & ~7;
    const at = dataAt;
    dataAt += o.data.length;
    return at;
  });
  objects.forEach((o, i) => {
    while ((HEADER + meta.len) % 4) meta.u8(0);
    meta.i64(i + 1, true).u32(placed[i]!, true).u32(o.data.length, true).i32(o.typeIndex, true);
  });
  meta.i32(0, true).i32(0, true).i32(0, true).cstr('');

  const metadataSize = meta.len;
  const dataOffset = (HEADER + metadataSize + 15) & ~15;
  const fileSize = dataOffset + dataAt;
  const out = new Writer();
  out.u32(metadataSize, false).u32(fileSize, false).u32(21, false).u32(dataOffset, false);
  out.u8(0).u8(0).u8(0).u8(0);
  out.bytes(meta.done());
  while (out.len < dataOffset) out.u8(0);
  objects.forEach((o, i) => {
    while (out.len < dataOffset + placed[i]!) out.u8(0);
    out.bytes(o.data);
  });
  return out.done();
}

/** Greedy LZ4 block encoder (literal runs plus 4+ byte matches within 64 KiB). */
export function lz4CompressBlock(src: Uint8Array): Uint8Array {
  const out = new Writer();
  const n = src.length;
  const table = new Map<number, number>();
  const lenTail = (len: number) => {
    while (len >= 255) {
      out.u8(255);
      len -= 255;
    }
    out.u8(len);
  };
  let anchor = 0;
  let i = 0;
  while (i < n - 12) {
    const key = (src[i]! | (src[i + 1]! << 8) | (src[i + 2]! << 16) | (src[i + 3]! << 24)) >>> 0;
    const ref = table.get(key);
    table.set(key, i);
    if (ref === undefined || i - ref > 65535) {
      i++;
      continue;
    }
    let len = 4;
    while (i + len < n - 5 && src[ref + len] === src[i + len]) len++;
    const lit = i - anchor;
    const ml = len - 4;
    out.u8((Math.min(lit, 15) << 4) | Math.min(ml, 15));
    if (lit >= 15) lenTail(lit - 15);
    out.bytes(src.subarray(anchor, i));
    out.u16(i - ref, true);
    if (ml >= 15) lenTail(ml - 15);
    i += len;
    anchor = i;
  }
  const lit = n - anchor;
  out.u8(Math.min(lit, 15) << 4);
  if (lit >= 15) lenTail(lit - 15);
  out.bytes(src.subarray(anchor));
  return out.done();
}

export function buildUnityFsBundle(opts: FixtureOptions): Uint8Array {
  const resource = new Writer();
  const serialized = buildSerializedFile(opts, resource);
  if (opts.resourcePadding) resource.bytes(new Uint8Array(opts.resourcePadding).fill(0xc8));
  const files: Array<{ path: string; bytes: Uint8Array }> = [{ path: CAB, bytes: serialized }];
  if (resource.len) files.push({ path: `${CAB}.resS`, bytes: resource.done() });

  const data = new Writer();
  const nodes: Array<{ offset: number; size: number; path: string }> = [];
  for (const f of files) {
    nodes.push({ offset: data.len, size: f.bytes.length, path: f.path });
    data.bytes(f.bytes);
  }
  const raw = data.done();
  const mode = opts.compression === 'lz4' ? 2 : opts.compression === 'lz4hc' ? 3 : 0;
  const blockSize = opts.blockSize ?? 4096;
  const blocks: Array<{ u: number; c: Uint8Array; flags: number }> = [];
  for (let at = 0; at < raw.length; at += blockSize) {
    const chunk = raw.subarray(at, Math.min(raw.length, at + blockSize));
    const c = mode ? lz4CompressBlock(chunk) : chunk.slice();
    blocks.push({ u: chunk.length, c, flags: opts.lzmaBlocks ? 1 : mode });
  }

  const info = new Writer();
  info.bytes(new Uint8Array(16)).i32(blocks.length, false);
  for (const b of blocks) info.u32(b.u, false).u32(b.c.length, false).u16(b.flags, false);
  info.i32(nodes.length, false);
  for (const nd of nodes) info.i64(nd.offset, false).i64(nd.size, false).u32(4, false).cstr(nd.path);
  const infoRaw = info.done();
  const infoStored = mode ? lz4CompressBlock(infoRaw) : infoRaw;
  const flags = (opts.lzmaInfo ? 1 : mode) | 0x40;

  const out = new Writer();
  out.cstr('UnityFS').u32(7, false).cstr('5.x.x').cstr('2019.4.40f1');
  const sizeAt = out.len;
  out.i64(0, false).u32(infoStored.length, false).u32(infoRaw.length, false).u32(flags, false);
  out.align(16);
  out.bytes(infoStored);
  for (const b of blocks) out.bytes(b.c);
  const total = out.len;
  out.setU32(sizeAt + 4, total, false);
  return out.done();
}
