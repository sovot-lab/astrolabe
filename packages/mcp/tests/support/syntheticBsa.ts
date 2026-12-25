import { ClassicBsa } from '@astrolabe/core';

const RDB_HEADER = 20;
const RDB_ROOT_OFFSET = RDB_HEADER + 750 * 8 + 750 * 4 + 512;

/** Minimal 1x1 RDB block holding one start-marker flat (archive 199, record 10). */
export function syntheticRdb(): Uint8Array {
  const objectAt = RDB_ROOT_OFFSET + 4;
  const resAt = objectAt + 25;
  const bytes = new Uint8Array(resAt + 11);
  const v = new DataView(bytes.buffer);
  v.setUint32(4, 1, true);
  v.setUint32(8, 1, true);
  v.setUint32(12, RDB_ROOT_OFFSET, true);
  v.setInt32(RDB_ROOT_OFFSET, objectAt, true);
  v.setInt32(objectAt, -1, true);
  v.setInt32(objectAt + 8, 512, true);
  v.setInt32(objectAt + 12, 0, true);
  v.setInt32(objectAt + 16, 512, true);
  v.setUint8(objectAt + 20, 0x03);
  v.setUint32(objectAt + 21, resAt, true);
  v.setUint16(resAt, (199 << 7) | 10, true);
  v.setInt32(resAt + 6, -1, true);
  return bytes;
}

/** Name-record BSA (type 0x0100) with records from offset 4 and a 14-byte-name directory at the end. */
export function syntheticBsa(records: Record<string, Uint8Array>): ClassicBsa {
  const names = Object.keys(records);
  const dataLen = names.reduce((n, k) => n + records[k]!.length, 0);
  const bytes = new Uint8Array(4 + dataLen + names.length * 18);
  const v = new DataView(bytes.buffer);
  v.setInt16(0, names.length, true);
  v.setUint16(2, 0x0100, true);
  let at = 4;
  for (const k of names) {
    bytes.set(records[k]!, at);
    at += records[k]!.length;
  }
  names.forEach((k, i) => {
    const dir = 4 + dataLen + i * 18;
    for (let c = 0; c < k.length; c++) bytes[dir + c] = k.charCodeAt(c);
    v.setInt32(dir + 14, records[k]!.length, true);
  });
  return ClassicBsa.fromBytes(bytes);
}
