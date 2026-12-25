/** Binary assets carried by clipboard and kit payloads, so a paste into another project stays saveable. */
import { stageAssetKinds } from './classic/archiveClosure.ts';
import type { ClipboardPayload } from './clipboard.ts';
import { decodePoimBlob } from './poimCodec.ts';
import type { DocNode } from './schema.ts';

export const MAX_PAYLOAD_BLOB_BYTES = 64 * 1024 * 1024;

export type PayloadBlobs = Record<string, Uint8Array>;
type BlobSource = { get(hash: string): Uint8Array | undefined };
type BlobKind = 'poim' | 'land' | 'image' | 'rmb' | 'binary';

const K = new Uint32Array(64);
for (let n = 2, i = 0; i < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
  if (prime) K[i++] = (Math.cbrt(n) % 1) * 0x100000000;
}

/** Synchronous SHA-256 hex digest: paste and stamp verify bytes without awaiting WebCrypto. */
export function payloadSha256(data: Uint8Array): string {
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(padded.length - 4, (data.length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      w[i] = w[i - 16]! + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7]! + (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10));
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i]! + w[i]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, hh].forEach((v, i) => { h[i] = h[i]! + v; });
  }
  return [...h].map((v) => v.toString(16).padStart(8, '0')).join('');
}

function isImage(b: Uint8Array): boolean {
  const at = (offset: number, sig: number[]) => sig.every((v, i) => b[offset + i] === v);
  return at(0, [0x89, 0x50, 0x4e, 0x47]) || at(0, [0xff, 0xd8, 0xff]) || (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50]));
}

/** Throws unless the bytes hash to `hash`, fit the size limit, and are of the referenced kind. */
export function verifyPayloadBlob(hash: string, bytes: Uint8Array, kind: BlobKind): void {
  const label = `asset '${hash.slice(0, 12)}'`;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_PAYLOAD_BLOB_BYTES) throw new Error(`Invalid or oversized ${label}.`);
  if (payloadSha256(bytes) !== hash) throw new Error(`Failed the SHA-256 check for ${label}.`);
  if (kind === 'image' && !isImage(bytes)) throw new Error(`Not a PNG, JPEG, or WebP image: ${label}.`);
  if (kind === 'poim') decodePoimBlob(bytes);
}

/** The payload plus the bytes of every blob its nodes reference that the source holds. */
export function withPayloadBlobs(payload: ClipboardPayload, source: BlobSource): ClipboardPayload {
  const blobs: PayloadBlobs = {};
  for (const hash of stageAssetKinds(payload).keys()) {
    const bytes = source.get(hash);
    if (bytes) blobs[hash] = bytes;
  }
  return Object.keys(blobs).length > 0 ? { ...payload, blobs } : payload;
}

/** Returns the verified blobs the target still needs; throws before any change when one is unavailable. */
export function resolvePayloadBlobs(nodes: Record<string, DocNode>, carried: PayloadBlobs | undefined, target: BlobSource): Array<[string, Uint8Array]> {
  const out: Array<[string, Uint8Array]> = [];
  for (const [hash, kind] of stageAssetKinds({ nodes })) {
    if (target.get(hash)) continue;
    const bytes = carried && Object.hasOwn(carried, hash) ? carried[hash] : undefined;
    if (!bytes) {
      throw new Error(`Missing data for asset '${hash.slice(0, 12)}'. Copy or save it again from a project that holds the asset.`);
    }
    verifyPayloadBlob(hash, bytes, kind);
    out.push([hash, bytes]);
  }
  return out;
}
