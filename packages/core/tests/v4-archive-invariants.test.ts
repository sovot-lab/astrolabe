import { describe, expect, it } from 'vitest';
import {
  ARCHIVE_FORMAT,
  BlobStore,
  canonicalJson,
  canonicalJsonSha256,
  defaultStageEnvironment,
  migrateDocumentToV4,
  normalizeProjectV4,
  packAstrolabeProjectV4,
  ProjectStore,
  readStoredArchiveZip,
  sha256Hex,
  unpackAstrolabeProjectV4,
  validateProjectV4,
  writeStoredArchiveZip,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type ClassicObjectSnapshot,
} from '@astrolabe/core';

const encoder = new TextEncoder();
const NOTE_BLOB = encoder.encode('synthetic v4 note');
const TERRAIN_BLOB = new Uint8Array([7, 7, 7, 7, 1, 2, 3]);

/** Invented block data; no ARENA2 content. */
const SYNTHETIC_SNAPSHOT: ClassicObjectSnapshot = {
  modelRefs: [{ modelId: '90001', modelIdNum: 90001, description: 'SYN' }],
  roots: [{ offset: 0, objects: [] }],
  width: 1,
  height: 1,
};

async function goldenV4(): Promise<AstrolabeProjectV4> {
  const noteHash = await sha256Hex(NOTE_BLOB);
  const terrainHash = await sha256Hex(TERRAIN_BLOB);
  const metadata = {
    name: 'Golden Crypt',
    regionIndex: 1,
    locationType: 0,
    dungeonType: 0,
    worldClimate: 0,
    pixelX: 10,
    pixelY: 20,
    discovered: true,
    entranceBlock: '',
    idRange: 0,
    dungeonNumber: 0,
  };
  return {
    schema: 'astrolabe-doc/4',
    id: 'golden-crypt',
    title: 'Golden Crypt',
    author: 'Astrolabe Tests',
    description: 'Synthetic fixture with no ARENA2 data.',
    entryStageId: 'stage-main',
    stageOrder: ['stage-main', 'yard'],
    stages: {
      'stage-main': {
        id: 'stage-main',
        name: 'Golden Crypt',
        kind: 'dungeon',
        metadata,
        environment: defaultStageEnvironment('dungeon'),
        nodes: {
          room: { id: 'room', parentId: null, name: 'Room', kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] },
          spawn: {
            id: 'spawn', parentId: 'room', name: 'Spawn', kind: 'spawn', t: [1, 0, 1], r: [0, 0, 0], s: [1, 1, 1],
            components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
          },
          lamp: {
            id: 'lamp', parentId: 'room', name: 'Lamp', kind: 'light', t: [0, 3, 0], r: [0, 0, 0], s: [1, 1, 1],
            components: [{ kind: 'light', radius: 8.5 }],
          },
          pin: {
            id: 'pin', parentId: 'room', name: 'Pin', kind: 'pin', t: [2, 0, 2], r: [0, 0, 0], s: [1, 1, 1],
            components: [{ kind: 'classicPin', bsaIndex: 0, blockName: 'SYN00001.RDB', rootIndex: 0, objectIndex: 0, mode: 'set', snapshotKey: 'SYN00001.RDB' }],
          },
        },
        rootOrder: ['room'],
        children: { room: ['spawn', 'lamp', 'pin'], spawn: [], lamp: [], pin: [] },
        blockSnapshots: { 'SYN00001.RDB': SYNTHETIC_SNAPSHOT },
        focusNodeId: 'room',
      },
      yard: {
        id: 'yard',
        name: 'Yard',
        kind: 'outdoor_parcel',
        metadata: { ...metadata, name: 'Yard' },
        environment: defaultStageEnvironment('outdoor_parcel'),
        nodes: { gate: { id: 'gate', parentId: null, name: 'Gate', kind: 'exit', t: [0, 0, 4], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'exit', tag: 'gate' }] } },
        rootOrder: ['gate'],
        children: { gate: [] },
      },
    },
    assets: {
      [noteHash]: { hash: noteHash, kind: 'binary', byteLength: NOTE_BLOB.byteLength, label: 'note' },
      [terrainHash]: { hash: terrainHash, kind: 'land', byteLength: TERRAIN_BLOB.byteLength, label: 'terrain' },
    },
  };
}

async function writeSchemaArchive(doc: Record<string, unknown>): Promise<Uint8Array> {
  const manifest = {
    format: ARCHIVE_FORMAT,
    schema: doc.schema,
    id: 'legacy-crypt',
    title: 'Legacy Crypt',
    documentSha256: await canonicalJsonSha256(doc),
    entries: ['document.json'],
  };
  return writeStoredArchiveZip([
    { name: 'manifest.json', data: encoder.encode(canonicalJson(manifest)) },
    { name: 'document.json', data: encoder.encode(canonicalJson(doc)) },
  ]);
}

function rezip(bytes: Uint8Array, mutate: (files: Map<string, Uint8Array>) => void): Uint8Array {
  const files = readStoredArchiveZip(bytes);
  mutate(files);
  return writeStoredArchiveZip([...files].map(([name, data]) => ({ name, data })));
}

/** Golden v4 output fingerprint; update only for a deliberate format change. */
const GOLDEN_V4_PROJECT_SHA = 'f70d80872e9cc00dc0d866fc13216cfc7e50260dc00bb2388a55ee0041013998';

describe('astrolabe-doc/4 archive invariants', () => {
  it('round-trips v4 golden archives with stable canonical hashes and rejects legacy v2/v3 archives', async () => {
    for (const legacySchema of ['astrolabe-doc/2', 'astrolabe-doc/3'] as const) {
      const legacyArchive = await writeSchemaArchive({ schema: legacySchema, id: 'legacy-crypt', title: 'Legacy Crypt' });
      await expect(unpackAstrolabeProjectV4(legacyArchive)).rejects.toThrow(/Unsupported document schema/);
    }
    expect(() => migrateDocumentToV4({ schema: 'astrolabe-doc/2', id: 'legacy-crypt' })).toThrow(/Unsupported document schema/);

    const v4 = await goldenV4();
    const v4Blobs = { [await sha256Hex(NOTE_BLOB)]: NOTE_BLOB, [await sha256Hex(TERRAIN_BLOB)]: TERRAIN_BLOB };
    const packedV4 = await packAstrolabeProjectV4(v4, v4Blobs);
    const packedDoc = JSON.parse(new TextDecoder().decode(readStoredArchiveZip(packedV4).get('document.json')!));
    expect('assetMode' in packedDoc).toBe(false);
    const first = await unpackAstrolabeProjectV4(packedV4);
    expect(first.project.stages['stage-main']!.nodes.lamp!.components).toEqual([{ kind: 'light', radius: 8.5 }]);
    const v4Sha = await canonicalJsonSha256(first.project);
    expect(v4Sha).toBe(GOLDEN_V4_PROJECT_SHA);
    const second = await unpackAstrolabeProjectV4(await packAstrolabeProjectV4(first.project, first.blobs));
    expect(await canonicalJsonSha256(second.project)).toBe(v4Sha);
    expect(second.blobs.keys()).toEqual(Object.keys(v4Blobs).sort());
  });

  it('drops pre-freeze speculative fields on read and never rescales v4 or in-memory v3 light radii', async () => {
    const v4 = await goldenV4();
    const stale = structuredClone(v4) as AstrolabeProjectV4 & Record<string, unknown>;
    Object.assign(stale, { assetMode: 'arena2', scenario: { rules: {} }, legacyAssets: {}, carried: [] });
    Object.assign(stale.stages['stage-main']!, { anchor: { x: 1 }, poi: [], carried: [] });
    const frozen = normalizeProjectV4(stale);
    expect(frozen).toEqual(v4);
    for (const key of ['assetMode', 'scenario', 'legacyAssets', 'carried']) expect(key in frozen).toBe(false);
    for (const key of ['anchor', 'poi', 'carried']) expect(key in frozen.stages['stage-main']!).toBe(false);

    const stage = v4.stages['stage-main']!;
    const inMemoryV3: AstrolabeDocument = {
      schema: 'astrolabe-doc/3',
      id: v4.id,
      title: v4.title,
      author: v4.author,
      description: v4.description,
      assetMode: 'fallback',
      focusNodeId: stage.focusNodeId,
      stage: stage.metadata,
      nodes: {
        ...stage.nodes,
        lamp: { ...stage.nodes.lamp!, components: [{ kind: 'light', radius: 10.5 }] },
      },
      rootOrder: stage.rootOrder,
      children: stage.children,
      blockSnapshots: stage.blockSnapshots,
      assets: {},
    };
    expect(migrateDocumentToV4(inMemoryV3).stages['stage-main']!.nodes.lamp!.components).toEqual([{ kind: 'light', radius: 10.5 }]);
    expect(() => normalizeProjectV4({ ...structuredClone(v4), assetMode: 'bogus' })).toThrow(/assetMode/);
  });

  it('keeps BlobStore contents in an ECMAScript private field and round-trips through toRecord', async () => {
    const store = new BlobStore();
    const hash = await store.put(NOTE_BLOB);
    expect({ ...store }).toEqual({});
    expect(Object.keys(store)).toEqual([]);
    expect(JSON.stringify(store)).toBe('{}');
    expect((store as unknown as { blobs?: unknown }).blobs).toBeUndefined();

    const record = store.toRecord();
    expect(Object.keys(record)).toEqual([hash]);
    expect([...record[hash]!]).toEqual([...NOTE_BLOB]);
    const again = BlobStore.fromRecord(record);
    expect(again.keys()).toEqual([hash]);
    expect(again.totalBytes()).toBe(NOTE_BLOB.byteLength);
  });

  it('writes and loads only referenced blobs and rejects SHA-256 or byteLength mismatches', async () => {
    const v4 = await goldenV4();
    const noteHash = await sha256Hex(NOTE_BLOB);
    const terrainHash = await sha256Hex(TERRAIN_BLOB);
    const stray = encoder.encode('unreferenced');
    const strayHash = await sha256Hex(stray);
    const packed = await packAstrolabeProjectV4(v4, { [noteHash]: NOTE_BLOB, [terrainHash]: TERRAIN_BLOB, [strayHash]: stray });
    const names = [...readStoredArchiveZip(packed).keys()].sort();
    expect(names).toEqual(['assets/' + noteHash, 'assets/' + terrainHash, 'document.json', 'manifest.json'].sort());

    const injected = rezip(packed, (files) => files.set(`assets/${strayHash}`, stray));
    expect((await unpackAstrolabeProjectV4(injected)).blobs.keys()).toEqual([noteHash, terrainHash].sort());

    const tampered = rezip(packed, (files) => {
      const bad = NOTE_BLOB.slice();
      bad[0] = bad[0]! ^ 0xff;
      files.set(`assets/${noteHash}`, bad);
    });
    await expect(unpackAstrolabeProjectV4(tampered)).rejects.toThrow(/SHA-256 mismatch/);

    const truncated = rezip(packed, (files) => files.set(`assets/${noteHash}`, NOTE_BLOB.slice(1)));
    await expect(unpackAstrolabeProjectV4(truncated)).rejects.toThrow(/byteLength mismatch/);

    const missing = rezip(packed, (files) => files.delete(`assets/${terrainHash}`));
    await expect(unpackAstrolabeProjectV4(missing)).rejects.toThrow(/missing referenced asset blob/);

    await expect(packAstrolabeProjectV4(v4, { [noteHash]: NOTE_BLOB })).rejects.toThrow(/Missing required asset blob/);
    await expect(packAstrolabeProjectV4(v4, { [noteHash]: NOTE_BLOB, [terrainHash]: NOTE_BLOB })).rejects.toThrow(/mismatch/);
  });

  it('rejects unknown stage kinds, a missing entryStageId, and malformed node graphs at every entry point', async () => {
    const valid = await goldenV4();
    expect(validateProjectV4(valid)).toBe(valid);

    const cases: Array<[string, (p: AstrolabeProjectV4) => void, RegExp]> = [
      ['unknown kind', (p) => { (p.stages.yard as { kind: string }).kind = 'moon_base'; }, /unknown kind 'moon_base'/],
      ['missing entry', (p) => { delete (p as Partial<AstrolabeProjectV4>).entryStageId; }, /entryStageId/],
      ['entry not a stage', (p) => { p.entryStageId = 'nowhere'; }, /entryStageId 'nowhere'/],
      ['order mismatch', (p) => { p.stageOrder = ['stage-main']; }, /same stage ids/],
      ['node key mismatch', (p) => { p.stages.yard!.nodes.gate!.id = 'other'; }, /mismatched id/],
      ['dangling parent', (p) => { p.stages.yard!.nodes.gate!.parentId = 'ghost'; }, /dangling parentId 'ghost'/],
      ['missing root', (p) => { p.stages.yard!.rootOrder.push('ghost'); }, /rootOrder references missing node 'ghost'/],
      ['missing child', (p) => { p.stages.yard!.children.gate = ['ghost']; }, /reference missing node 'ghost'/],
      ['bad asset key', (p) => { p.assets.nothex = { hash: 'nothex', kind: 'binary', byteLength: 1 }; }, /not a lowercase SHA-256/],
    ];
    for (const [label, mutate, pattern] of cases) {
      const broken = structuredClone(valid);
      mutate(broken);
      expect(() => validateProjectV4(broken), label).toThrow(pattern);
      expect(() => migrateDocumentToV4(broken), label).toThrow(pattern);
      expect(() => new ProjectStore(broken), label).toThrow(pattern);
    }

    const broken = structuredClone(valid);
    (broken.stages.yard as { kind: string }).kind = 'moon_base';
    const bogusArchive = writeStoredArchiveZip([
      {
        name: 'manifest.json',
        data: encoder.encode(canonicalJson({ format: ARCHIVE_FORMAT, schema: 'astrolabe-doc/4', id: broken.id, title: broken.title, documentSha256: await canonicalJsonSha256(broken), entries: ['document.json'] })),
      },
      { name: 'document.json', data: encoder.encode(canonicalJson(broken)) },
    ]);
    await expect(unpackAstrolabeProjectV4(bogusArchive)).rejects.toThrow(/unknown kind 'moon_base'/);
  });
});
