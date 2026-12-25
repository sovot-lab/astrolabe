/**
 * Daggerfall ARENA2 TEXTURE.000..510 and ART_PAL.COL / .PAL Reader.
 * Supports solid colour archives (0 and 1), uncompressed 256-stride images,
 * animated frame runs, and row-based RLE (0x1108 / 0x0108).
 */

import { ByteReader } from './bsaReader.ts';

const SOLID_SIZE = 32;
const RECORD_HEADERS_AT = 26;
const RECORD_HEADER_SIZE = 20;
const RECORD_RLE = 0x1108;
const IMAGE_RLE = 0x0108;
const ROW_ENCODING_RLE = 0x8000;
const UNCOMPRESSED_STRIDE = 256;
const MAX_SIDE = 4096;
const SCALE_DIVISOR = 256;

export interface Palette {
  /** 256 * 3 RGB bytes (0..255). */
  rgb: Uint8Array;
}

export interface TextureDimensions {
  position: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  compression: number;
  dataOffset: number;
  frameCount: number;
  scaleX: number;
  scaleY: number;
}

export interface IndexedTextureFrame {
  width: number;
  height: number;
  pixels: Uint8Array;
}

export interface RgbaTextureFrame {
  width: number;
  height: number;
  rgba: Uint8Array;
}

export function parsePalette(bytes: Uint8Array): Palette {
  let header = 0;
  if (bytes.byteLength === 776) {
    header = 8;
  } else if (bytes.byteLength !== 768) {
    throw new Error(`Invalid Daggerfall palette size: ${bytes.byteLength} bytes (expected 768 or 776)`);
  }
  const rgb = new Uint8Array(256 * 3);
  rgb.set(bytes.subarray(header, header + 768));
  return { rgb };
}

export function createDefaultPalette(): Palette {
  const rgb = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    rgb[i * 3] = i;
    rgb[i * 3 + 1] = i;
    rgb[i * 3 + 2] = i;
  }
  return { rgb };
}

export function indexedToRgba(
  image: IndexedTextureFrame,
  palette: Palette = createDefaultPalette(),
  transparentZero = true,
): Uint8Array {
  const out = new Uint8Array(image.pixels.length * 4);
  for (let i = 0; i < image.pixels.length; i++) {
    const idx = image.pixels[i]!;
    out[i * 4] = palette.rgb[idx * 3]!;
    out[i * 4 + 1] = palette.rgb[idx * 3 + 1]!;
    out[i * 4 + 2] = palette.rgb[idx * 3 + 2]!;
    out[i * 4 + 3] = transparentZero && idx === 0 ? 0 : 255;
  }
  return out;
}

export function textureArchiveFileName(archive: number): string {
  return `TEXTURE.${String(archive).padStart(3, '0')}`;
}

export function readTextureDimensions(
  bytes: Uint8Array,
  recordIndex: number,
  archive = 2,
): TextureDimensions {
  const v = new ByteReader(bytes);
  const count = v.i16(0);
  if (recordIndex < 0 || recordIndex >= count) {
    throw new RangeError(`TEXTURE record ${recordIndex} out of range (0..${count - 1})`);
  }
  const header = RECORD_HEADERS_AT + recordIndex * RECORD_HEADER_SIZE;
  const pos = v.i32(header + 2);
  if (pos < 0) {
    throw new Error(`TEXTURE record ${recordIndex} has negative position ${pos}`);
  }
  let width = v.i16(pos + 4);
  let height = v.i16(pos + 6);
  if (archive === 0 || archive === 1) {
    width = SOLID_SIZE;
    height = SOLID_SIZE;
  }
  return {
    position: pos,
    offsetX: v.i16(pos),
    offsetY: v.i16(pos + 2),
    width,
    height,
    compression: v.i16(pos + 8),
    dataOffset: v.u32(pos + 14),
    frameCount: v.u16(pos + 20),
    scaleX: v.i16(pos + 24),
    scaleY: v.i16(pos + 26),
  };
}

export function flatWorldDimensions(dim: Pick<TextureDimensions, 'width' | 'height' | 'scaleX' | 'scaleY'>): {
  width: number;
  height: number;
} {
  const w = dim.width + Math.trunc((dim.width * dim.scaleX) / SCALE_DIVISOR);
  const h = dim.height + Math.trunc((dim.height * dim.scaleY) / SCALE_DIVISOR);
  return { width: Math.max(1, w), height: Math.max(1, h) };
}

function readUncompressedFrame(
  v: ByteReader,
  r: TextureDimensions,
  frame: number,
): IndexedTextureFrame {
  const pixels = new Uint8Array(r.width * r.height);
  const start = r.position + r.dataOffset;
  const w = r.width;
  const h = r.height;

  if (r.frameCount <= 1) {
    for (let y = 0; y < h; y++) {
      const row = v.subBytes(start + y * UNCOMPRESSED_STRIDE, w);
      pixels.set(row, y * w);
    }
    return { width: w, height: h, pixels };
  }

  let src = start + v.i32(start + frame * 4);
  const cx = Math.max(0, v.i16(src));
  const cy = Math.max(0, v.i16(src + 2));
  src += 4;
  let dst = 0;
  for (let y = 0; y < cy; y++) {
    let x = 0;
    while (x < cx) {
      const clear = v.u8(src++);
      for (let end = x + clear; x < end; x++) {
        if (dst < pixels.length) pixels[dst] = 0;
        dst++;
      }
      const solid = v.u8(src++);
      for (let end = x + solid; x < end; x++) {
        const px = v.u8(src++);
        if (dst < pixels.length) pixels[dst] = px;
        dst++;
      }
    }
  }
  return { width: w, height: h, pixels };
}

function readRleFrame(v: ByteReader, r: TextureDimensions, frame: number): IndexedTextureFrame {
  const w = r.width;
  const h = r.height;
  const pixels = new Uint8Array(w * h);
  let rowHeaders = r.position + r.dataOffset + h * frame * 4;

  for (let y = 0; y < h; y++, rowHeaders += 4) {
    const rowOffset = v.u16(rowHeaders);
    let dst = y * w;
    const rowEnd = (y + 1) * w;
    const put = (px: number): void => {
      if (dst >= rowEnd) {
        throw new RangeError('RLE row runs past image scanline');
      }
      pixels[dst++] = px;
    };
    let src = r.position + rowOffset;
    const encoding = v.u16(rowHeaders + 2);
    if (encoding !== ROW_ENCODING_RLE) {
      const row = v.subBytes(src, w);
      for (let i = 0; i < row.length; i++) {
        put(row[i]!);
      }
      continue;
    }
    const rowWidth = v.u16(src);
    src += 2;
    let done = 0;
    while (done < rowWidth) {
      const probe = v.i16(src);
      src += 2;
      if (probe < 0) {
        const px = v.u8(src++);
        const run = -probe;
        for (let i = 0; i < run; i++) {
          put(px);
        }
        done += run;
      } else if (probe > 0) {
        for (let i = 0; i < probe; i++) {
          put(v.u8(src++));
        }
        done += probe;
      } else {
        break;
      }
    }
  }

  return { width: w, height: h, pixels };
}

export function decodeTextureRecordIndexed(
  bytes: Uint8Array,
  recordIndex: number,
  archive = 2,
  frame = 0,
): IndexedTextureFrame {
  const r = readTextureDimensions(bytes, recordIndex, archive);
  if (archive === 0 || archive === 1) {
    const index = (archive === 0 ? recordIndex : 128 + recordIndex) & 0xff;
    const pixels = new Uint8Array(SOLID_SIZE * SOLID_SIZE);
    pixels.fill(index);
    return { width: SOLID_SIZE, height: SOLID_SIZE, pixels };
  }
  if (r.width <= 0 || r.height <= 0 || r.width > MAX_SIDE || r.height > MAX_SIDE) {
    throw new Error(`TEXTURE record ${recordIndex} has invalid dimensions ${r.width}x${r.height}`);
  }
  if (frame < 0 || frame >= Math.max(1, r.frameCount)) {
    throw new RangeError(`TEXTURE record ${recordIndex} has no frame ${frame}`);
  }
  const v = new ByteReader(bytes);
  if (r.compression === RECORD_RLE || r.compression === IMAGE_RLE) {
    return readRleFrame(v, r, frame);
  }
  return readUncompressedFrame(v, r, frame);
}

export function decodeTextureRecordRgba(
  bytes: Uint8Array,
  recordIndex: number,
  options: {
    archive?: number;
    frame?: number;
    palette?: Palette;
    transparentZero?: boolean;
  } = {},
): RgbaTextureFrame {
  const archive = options.archive ?? 2;
  const frame = options.frame ?? 0;
  const palette = options.palette ?? createDefaultPalette();
  const transparentZero = options.transparentZero ?? true;
  const indexed = decodeTextureRecordIndexed(bytes, recordIndex, archive, frame);
  const rgba = indexedToRgba(indexed, palette, transparentZero);
  return {
    width: indexed.width,
    height: indexed.height,
    rgba,
  };
}
