/**
 * The one ARENA2 .BSA archive reader (BLOCKS.BSA, ARCH3D.BSA, MAPS.BSA) and bounds-checked byte reader.
 * Supports DirectoryType NameRecord (0x0100) and NumberRecord (0x0200).
 */

export enum DirectoryType {
  NameRecord = 0x0100,
  NumberRecord = 0x0200,
}

export interface BsaRecordEntry {
  name: string;
  id: number;
  offset: number;
  size: number;
}

const HEADER_SIZE = 4;
const NAME_ENTRY_SIZE = 18;
const NAME_FIELD_SIZE = 14;
const NUMBER_ENTRY_SIZE = 8;

const utf8LossyDecoder = new TextDecoder('utf-8', { fatal: false });

/**
 * Bounds-checked little-endian binary reader over a Uint8Array view.
 */
export class ByteReader {
  private readonly view: DataView;
  public readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  contains(offset: number, length: number): boolean {
    return offset >= 0 && length >= 0 && offset <= this.bytes.byteLength && length <= this.bytes.byteLength - offset;
  }

  private require(offset: number, length: number): void {
    if (!this.contains(offset, length)) {
      throw new RangeError(
        `A game data file is cut short or damaged (tried to read ${length} bytes at ${offset} of ${this.bytes.byteLength} bytes). Check your Daggerfall ARENA2 files and try again.`,
      );
    }
  }

  sub(offset: number, length: number): ByteReader {
    this.require(offset, length);
    return new ByteReader(this.bytes.subarray(offset, offset + length));
  }

  subBytes(offset: number, length: number): Uint8Array {
    this.require(offset, length);
    return this.bytes.subarray(offset, offset + length);
  }

  u8(offset: number): number {
    this.require(offset, 1);
    return this.view.getUint8(offset);
  }

  i8(offset: number): number {
    this.require(offset, 1);
    return this.view.getInt8(offset);
  }

  u16(offset: number): number {
    this.require(offset, 2);
    return this.view.getUint16(offset, true);
  }

  i16(offset: number): number {
    this.require(offset, 2);
    return this.view.getInt16(offset, true);
  }

  u32(offset: number): number {
    this.require(offset, 4);
    return this.view.getUint32(offset, true);
  }

  i32(offset: number): number {
    this.require(offset, 4);
    return this.view.getInt32(offset, true);
  }

  /**
   * Fixed-width ASCII/Latin-1 string up to the first NUL byte.
   */
  fixedString(offset: number, width: number): string {
    this.require(offset, width);
    const slice = this.bytes.subarray(offset, offset + width);
    let end = 0;
    while (end < slice.length && slice[end] !== 0) {
      end++;
    }
    let out = '';
    for (let i = 0; i < end; i++) {
      out += String.fromCharCode(slice[i]!);
    }
    return out;
  }

  /**
   * Fixed-width text field decoded as lossy UTF-8 (invalid bytes -> U+FFFD) with trailing NULs stripped.
   * Matches the classic RDB ModelReferenceList decoding.
   */
  textField(offset: number, width: number): string {
    this.require(offset, width);
    const slice = this.bytes.subarray(offset, offset + width);
    let text = utf8LossyDecoder.decode(slice);
    while (text.endsWith('\0')) {
      text = text.slice(0, -1);
    }
    return text;
  }
}

export class ClassicBsa {
  public readonly directoryType: DirectoryType;
  public readonly entries: readonly BsaRecordEntry[];
  private readonly bytes: Uint8Array;
  private readonly byNameMap: Map<string, number>;
  private readonly byIdMap: Map<number, number>;

  constructor(bytes: Uint8Array, directoryType: DirectoryType, entries: BsaRecordEntry[]) {
    this.bytes = bytes;
    this.directoryType = directoryType;
    this.entries = entries;
    this.byNameMap = new Map();
    this.byIdMap = new Map();
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!;
      if (!this.byNameMap.has(e.name.toUpperCase())) {
        this.byNameMap.set(e.name.toUpperCase(), i);
      }
      if (directoryType === DirectoryType.NumberRecord && !this.byIdMap.has(e.id)) {
        this.byIdMap.set(e.id, i);
      }
    }
  }

  static fromBytes(bytes: Uint8Array): ClassicBsa {
    const view = new ByteReader(bytes);
    const count = view.i16(0);
    if (count < 0) {
      throw new Error(`A BSA file in ARENA2 is damaged (record count ${count}). Replace the ARENA2 files from a clean Daggerfall install.`);
    }
    const rawType = view.u16(2);
    let directoryType: DirectoryType;
    let entrySize: number;
    if (rawType === DirectoryType.NameRecord) {
      directoryType = DirectoryType.NameRecord;
      entrySize = NAME_ENTRY_SIZE;
    } else if (rawType === DirectoryType.NumberRecord) {
      directoryType = DirectoryType.NumberRecord;
      entrySize = NUMBER_ENTRY_SIZE;
    } else {
      throw new Error(`A BSA file in ARENA2 is damaged; replace it from a clean Daggerfall install: type 0x${rawType.toString(16)}`);
    }

    const directorySize = entrySize * count;
    if (directorySize + HEADER_SIZE > view.size) {
      throw new Error('A BSA file in ARENA2 is cut short or damaged. Replace it from a clean Daggerfall install.');
    }
    const directoryStart = view.size - directorySize;

    const entries: BsaRecordEntry[] = [];
    let recordOffset = HEADER_SIZE;
    for (let i = 0; i < count; i++) {
      const at = directoryStart + i * entrySize;
      let name: string;
      let id = 0;
      let size: number;
      if (directoryType === DirectoryType.NameRecord) {
        name = view.fixedString(at, NAME_FIELD_SIZE);
        size = view.i32(at + NAME_FIELD_SIZE);
      } else {
        id = view.u32(at);
        name = String(id);
        size = view.i32(at + 4);
      }
      if (size < 0) {
        throw new Error(`A BSA file in ARENA2 is damaged; replace it from a clean Daggerfall install: entry ${i} has size ${size}`);
      }
      if (recordOffset + size > directoryStart) {
        throw new Error(`A BSA file in ARENA2 is damaged (entry ${i} overlaps the file list). Replace it from a clean Daggerfall install.`);
      }
      entries.push({
        name,
        id,
        offset: recordOffset,
        size,
      });
      recordOffset += size;
    }

    return new ClassicBsa(bytes, directoryType, entries);
  }

  get count(): number {
    return this.entries.length;
  }

  get fileSize(): number {
    return this.bytes.byteLength;
  }

  entry(index: number): BsaRecordEntry {
    const e = this.entries[index];
    if (!e) {
      throw new RangeError(`A BSA file in ARENA2 is missing entry ${index} (only 0..${this.entries.length - 1} found). Replace it from a clean Daggerfall install.`);
    }
    return e;
  }

  record(index: number): Uint8Array {
    const e = this.entry(index);
    return this.bytes.subarray(e.offset, e.offset + e.size);
  }

  findByName(name: string): number | undefined {
    return this.byNameMap.get(name.toUpperCase());
  }

  findById(id: number): number | undefined {
    if (this.directoryType !== DirectoryType.NumberRecord) {
      return undefined;
    }
    return this.byIdMap.get(id);
  }

  recordByName(name: string): Uint8Array | undefined {
    const idx = this.findByName(name);
    return idx !== undefined ? this.record(idx) : undefined;
  }

  recordById(id: number): Uint8Array | undefined {
    const idx = this.findById(id);
    return idx !== undefined ? this.record(idx) : undefined;
  }
}

/** Earlier client names for the same reader. */
export { ClassicBsa as BsaArchive };

export function parseBsaArchive(bytes: Uint8Array): ClassicBsa {
  return ClassicBsa.fromBytes(bytes);
}
