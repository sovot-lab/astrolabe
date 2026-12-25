import { withReferencedAssets } from './classic/archiveClosure.ts';
import { BlobStore } from './blobStore.ts';
import { AUTHORING_SCHEMA_VERSION_V4 } from './schema.ts';
import { normalizeProjectV4, type AstrolabeProjectV4 } from './schemaV4.ts';
import { canonicalJson, canonicalJsonSha256, sha256Hex } from './store.ts';

export const ARCHIVE_FORMAT = 'astrolabe-archive/1';
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const FLAG_UTF8 = 0x0800;

export interface ArchiveEntry {
  name: string;
  data: Uint8Array;
}

export interface ArchiveManifest {
  format: typeof ARCHIVE_FORMAT;
  schema: typeof AUTHORING_SCHEMA_VERSION_V4;
  id: string;
  title: string;
  documentSha256: string;
  requiredArena2Blocks?: string[];
  entries: string[];
}

let crcTable: Uint32Array | undefined;

function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = crcTable[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function writeStoredArchiveZip(entries: readonly ArchiveEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const names = entries.map((e) => {
    if (e.name.includes('..') || e.name.startsWith('/') || e.name.includes('\\')) throw new Error(`Unsafe archive path '${e.name}'`);
    return encoder.encode(e.name);
  });
  let localBytes = 0;
  let centralBytes = 0;
  for (let i = 0; i < entries.length; i++) {
    localBytes += 30 + names[i]!.length + entries[i]!.data.length;
    centralBytes += 46 + names[i]!.length;
  }
  const out = new Uint8Array(localBytes + centralBytes + 22);
  const view = new DataView(out.buffer);
  const offsets: number[] = [];
  const crcs: number[] = [];
  let pos = 0;
  const dosTime = 0x0000;
  const dosDate = 0x5421;

  for (let i = 0; i < entries.length; i++) {
    const data = entries[i]!.data;
    const name = names[i]!;
    const crc = crc32(data);
    offsets.push(pos);
    crcs.push(crc);
    view.setUint32(pos, SIG_LOCAL, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, FLAG_UTF8, true);
    view.setUint16(pos + 8, 0, true);
    view.setUint16(pos + 10, dosTime, true);
    view.setUint16(pos + 12, dosDate, true);
    view.setUint32(pos + 14, crc, true);
    view.setUint32(pos + 18, data.length, true);
    view.setUint32(pos + 22, data.length, true);
    view.setUint16(pos + 26, name.length, true);
    view.setUint16(pos + 28, 0, true);
    out.set(name, pos + 30);
    out.set(data, pos + 30 + name.length);
    pos += 30 + name.length + data.length;
  }

  const centralStart = pos;
  for (let i = 0; i < entries.length; i++) {
    const data = entries[i]!.data;
    const name = names[i]!;
    view.setUint32(pos, SIG_CENTRAL, true);
    view.setUint16(pos + 4, 20, true);
    view.setUint16(pos + 6, 20, true);
    view.setUint16(pos + 8, FLAG_UTF8, true);
    view.setUint16(pos + 10, 0, true);
    view.setUint16(pos + 12, dosTime, true);
    view.setUint16(pos + 14, dosDate, true);
    view.setUint32(pos + 16, crcs[i]!, true);
    view.setUint32(pos + 20, data.length, true);
    view.setUint32(pos + 24, data.length, true);
    view.setUint16(pos + 28, name.length, true);
    view.setUint32(pos + 42, offsets[i]!, true);
    out.set(name, pos + 46);
    pos += 46 + name.length;
  }

  view.setUint32(pos, SIG_EOCD, true);
  view.setUint16(pos + 8, entries.length, true);
  view.setUint16(pos + 10, entries.length, true);
  view.setUint32(pos + 12, pos - centralStart, true);
  view.setUint32(pos + 16, centralStart, true);
  return out;
}

export function readStoredArchiveZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22) {
    throw new Error('Archive is truncated');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  if (view.getUint32(eocd, true) !== SIG_EOCD) {
    throw new Error('Archive end-of-central-directory marker missing');
  }
  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (centralOffset + centralSize > eocd) {
    throw new Error('Archive central directory bounds invalid');
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files = new Map<string, Uint8Array>();
  let pos = centralOffset;
  const spans: Array<[number, number]> = [];
  let claimed = 0;

  for (let i = 0; i < count; i++) {
    if (view.getUint32(pos, true) !== SIG_CENTRAL) {
      throw new Error('Invalid central header signature');
    }
    const method = view.getUint16(pos + 10, true);
    if (method !== 0) {
      throw new Error(`Unsupported compression method ${method}`);
    }
    const crc = view.getUint32(pos + 16, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) {
      throw new Error(`Unsafe archive path '${name}'`);
    }
    if (view.getUint32(localOffset, true) !== SIG_LOCAL) {
      throw new Error(`Corrupted local header for '${name}'`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    // Disjoint entries bound the bytes copied by the file size.
    claimed += size;
    if (claimed > centralOffset || dataStart + size > centralOffset) throw new Error(`Archive entry '${name}' overlaps other archive data`);
    spans.push([localOffset, dataStart + size]);
    const payload = bytes.slice(dataStart, dataStart + size);
    if (crc32(payload) !== crc) {
      throw new Error(`CRC mismatch on archive entry '${name}'`);
    }
    files.set(name, payload);
    pos += 46 + nameLen + extraLen + commentLen;
  }

  spans.sort((a, b) => a[0] - b[0]);
  if (spans.some(([from], i) => i > 0 && from < spans[i - 1]![1])) throw new Error('Archive entries overlap');
  return files;
}

function collectRequiredBlocksV4(project: AstrolabeProjectV4): string[] {
  const names = new Set<string>();
  for (const stageId of project.stageOrder) {
    const st = project.stages[stageId];
    if (!st) continue;
    for (const node of Object.values(st.nodes)) {
      for (const c of node?.components ?? []) {
        if ((c.kind === 'gridCell' || c.kind === 'classicPin' || c.kind === 'rmbBlockRef') && c.blockName) {
          names.add(c.blockName);
        }
      }
    }
  }
  return [...names].sort();
}

/** Returns exactly the blobs project.assets references, each checked for byteLength and SHA-256. */
async function collectAssetClosure(
  project: AstrolabeProjectV4,
  lookup: (hash: string) => Uint8Array | undefined,
  missingMessage: (hash: string) => string,
): Promise<Record<string, Uint8Array>> {
  const closure: Record<string, Uint8Array> = {};
  for (const hash of Object.keys(project.assets).sort()) {
    const data = lookup(hash);
    if (!data) throw new Error(missingMessage(hash));
    const expected = project.assets[hash]!.byteLength;
    if (data.byteLength !== expected) {
      throw new Error(`Asset blob '${hash}' byteLength mismatch (expected ${expected}, got ${data.byteLength})`);
    }
    const actual = await sha256Hex(data);
    if (actual !== hash) {
      throw new Error(`Asset blob '${hash}' SHA-256 mismatch (got '${actual}')`);
    }
    closure[hash] = data;
  }
  return closure;
}

/** Writes an astrolabe-doc/4 archive containing the project and only the blobs it references. */
export async function packAstrolabeProjectV4(
  project: AstrolabeProjectV4,
  blobSource: BlobStore | Record<string, Uint8Array> = {},
): Promise<Uint8Array> {
  const lookup = blobSource instanceof BlobStore
    ? (hash: string) => blobSource.get(hash)
    : (hash: string) => (Object.hasOwn(blobSource, hash) ? blobSource[hash] : undefined);
  const cleanProject = withReferencedAssets(normalizeProjectV4(project), lookup);
  const closure = await collectAssetClosure(cleanProject, lookup, (hash) => `Missing required asset blob '${hash}' in archive closure`);

  const encoder = new TextEncoder();
  const docJson = canonicalJson(cleanProject);
  const documentSha256 = await canonicalJsonSha256(cleanProject);
  const blobKeys = Object.keys(closure);
  const manifest: ArchiveManifest = {
    format: ARCHIVE_FORMAT,
    schema: AUTHORING_SCHEMA_VERSION_V4,
    id: cleanProject.id,
    title: cleanProject.title,
    documentSha256,
    requiredArena2Blocks: collectRequiredBlocksV4(cleanProject),
    entries: ['document.json', ...blobKeys.map((n) => `assets/${n}`)],
  };
  const entries: ArchiveEntry[] = [
    { name: 'manifest.json', data: encoder.encode(canonicalJson(manifest)) },
    { name: 'document.json', data: encoder.encode(docJson) },
    ...blobKeys.map((n) => ({ name: `assets/${n}`, data: closure[n]! })),
  ];
  return writeStoredArchiveZip(entries);
}

/** Reads an astrolabe-doc/4 archive as a validated v4 project; unreferenced asset entries are dropped. */
export async function unpackAstrolabeProjectV4(bytes: Uint8Array): Promise<{
  manifest: ArchiveManifest;
  project: AstrolabeProjectV4;
  blobs: BlobStore;
}> {
  const files = readStoredArchiveZip(bytes);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const manifestBytes = files.get('manifest.json');
  const docBytes = files.get('document.json');
  if (!manifestBytes || !docBytes) {
    throw new Error('Astrolabe archive missing manifest.json or document.json');
  }
  const manifest = JSON.parse(decoder.decode(manifestBytes)) as ArchiveManifest;
  if (manifest.format !== ARCHIVE_FORMAT) {
    throw new Error(`Unsupported archive format '${manifest.format}'`);
  }
  const rawDoc = JSON.parse(decoder.decode(docBytes)) as AstrolabeProjectV4;
  if (rawDoc.schema !== AUTHORING_SCHEMA_VERSION_V4) {
    throw new Error(`Unsupported document schema '${String((rawDoc as { schema?: unknown }).schema)}'`);
  }
  const actualSha = await canonicalJsonSha256(rawDoc);
  if (actualSha !== manifest.documentSha256) {
    throw new Error('Document SHA-256 mismatch in archive');
  }
  const project = normalizeProjectV4(rawDoc);
  const closure = await collectAssetClosure(
    project,
    (hash) => files.get(`assets/${hash}`),
    (hash) => `Archive missing referenced asset blob '${hash}'`,
  );
  return { manifest, project, blobs: BlobStore.fromRecord(closure) };
}
