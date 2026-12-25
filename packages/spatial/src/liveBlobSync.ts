import { sha256Hex, type BlobStore } from '@astrolabe/core';

/** Content-addressed blob transfer for live sync messages. Fields are optional so older peers stay valid. */
export interface LiveBlobFields {
  /** Every blob hash the stage references and the sender holds. */
  blobRefs?: string[];
  /** Base64 bytes keyed by SHA-256, only for blobs this connection has not carried yet. */
  blobs?: Record<string, string>;
  /** Stage ids the sender deleted since its previous sync. */
  removedStageIds?: string[];
}

const HASH = /^[0-9a-f]{64}$/;

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function base64ToBytes(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Hashes of held blobs that appear anywhere in a stage. */
export function stageBlobRefs(stage: unknown, blobs: BlobStore): string[] {
  const found = new Set<string>();
  for (const m of JSON.stringify(stage).matchAll(/"([0-9a-f]{64})"/g)) if (blobs.has(m[1]!)) found.add(m[1]!);
  return [...found].sort();
}

/** Adds blobRefs and the bytes not yet in `sent`; marks them sent. */
export function attachBlobs<M extends object>(msg: M & { stage: unknown }, blobs: BlobStore, sent: Set<string>): M & LiveBlobFields {
  const refs = stageBlobRefs(msg.stage, blobs);
  const fresh = refs.filter((h) => !sent.has(h));
  for (const h of fresh) sent.add(h);
  return { ...msg, blobRefs: refs, ...(fresh.length ? { blobs: Object.fromEntries(fresh.map((h) => [h, bytesToBase64(blobs.get(h)!)])) } : {}) };
}

/** Shape check for the optional live fields; returns an error text or null. */
function liveExtrasError(raw: Record<string, unknown>): string | null {
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (raw.blobRefs !== undefined && !(strings(raw.blobRefs) && (raw.blobRefs as string[]).every((h) => HASH.test(h)))) return 'blobRefs must list SHA-256 hashes';
  if (raw.removedStageIds !== undefined && !strings(raw.removedStageIds)) return 'removedStageIds must list stage ids';
  const blobs = raw.blobs;
  if (blobs !== undefined && (typeof blobs !== 'object' || blobs === null || Array.isArray(blobs) || !Object.entries(blobs).every(([h, v]) => HASH.test(h) && typeof v === 'string'))) {
    return 'blobs must map SHA-256 hashes to base64 text';
  }
  return null;
}

/** Verifies every carried blob against its hash, stores them, and confirms every referenced blob is present. Returns an error or null. */
export async function ingestBlobs(msg: LiveBlobFields, store: BlobStore): Promise<string | null> {
  const shape = liveExtrasError(msg as Record<string, unknown>);
  if (shape) return shape;
  const verified: Array<[string, Uint8Array]> = [];
  for (const [hash, text] of Object.entries(msg.blobs ?? {})) {
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(text);
    } catch {
      return `blob '${hash}' is not valid base64`;
    }
    if ((await sha256Hex(bytes)) !== hash) return `blob '${hash}' failed its SHA-256 check`;
    verified.push([hash, bytes]);
  }
  for (const [hash, bytes] of verified) store.putSyncHash(hash, bytes);
  const missing = (msg.blobRefs ?? []).find((h) => !store.has(h));
  return missing ? `blob '${missing}' is referenced but missing` : null;
}
