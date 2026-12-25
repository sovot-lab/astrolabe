import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  encodePoimBlob,
  packAstrolabeProjectV4,
  ProjectStore,
  unpackAstrolabeProjectV4,
  type DocNode,
} from '@astrolabe/core';
import { parseObjToPoim } from '@astrolabe/spatial';
import { buildKitFromSelection, parseAstrolabeKitJson, stampKitIntoStore, type AstrolabeKitV1 } from '../src/index.ts';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const blank = () => new ProjectStore(createBlankDungeonDocument({ title: 'Kit Blobs' }));
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

async function sourceProject() {
  const store = blank();
  const mesh = await store.blobs.put(encodePoimBlob(parseObjToPoim('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', 'Tri')));
  const texture = await store.blobs.put(PNG);
  const node: DocNode = {
    id: 'mesh-1', parentId: null, name: 'Tri', kind: 'poim', t: [2, 0, 2], r: [0, 0, 0], s: [1, 1, 1],
    components: [{ kind: 'poimMesh', assetHash: mesh, physicsShape: 'prim', materialOverrides: { 0: { textureSha: texture } } }],
  };
  store.addNode(node);
  const kit = buildKitFromSelection(store.activeDoc, ['mesh-1'], { name: 'Tri Kit' }, store.blobs);
  return { kit, mesh, texture };
}

describe('kits carry the binary assets their nodes reference', () => {
  it('stamps an exported kit into another project that then packs and reads back', async () => {
    const { kit, mesh, texture } = await sourceProject();
    const target = blank();
    stampKitIntoStore(target, parseAstrolabeKitJson(JSON.parse(JSON.stringify(kit))), [0, 0, 0]);
    const read = await unpackAstrolabeProjectV4(await packAstrolabeProjectV4(target.snapshot, target.blobs));
    expect(read.blobs.keys()).toEqual([mesh, texture].sort());
  });

  it('refuses a kit without its assets before changing the document, unless the target holds them', async () => {
    const { kit } = await sourceProject();
    const old = parseAstrolabeKitJson({ ...kit, blobs: undefined });
    const target = blank();
    const before = target.version;
    expect(() => stampKitIntoStore(target, old, [0, 0, 0])).toThrow(/Missing data for asset/);
    expect(target.version).toBe(before);
    expect(target.blobs.keys()).toEqual([]);

    for (const [hash, text] of Object.entries(kit.blobs!)) target.blobs.putSyncHash(hash, Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
    expect(stampKitIntoStore(target, old, [0, 0, 0]).rootIds.length).toBe(1);
  });

  it('rejects kit files with bad asset data', async () => {
    const { kit, mesh, texture } = await sourceProject();
    const reject = (patch: Partial<Record<keyof AstrolabeKitV1, unknown>>, pattern: RegExp) =>
      expect(() => parseAstrolabeKitJson({ ...kit, ...patch })).toThrow(pattern);
    reject({ blobs: [] }, /must be an object/);
    reject({ blobs: { nothex: 'AAAA' } }, /SHA-256 hashes/);
    reject({ blobs: { [mesh]: 12 } }, /valid base64/);
    reject({ blobs: { [mesh]: 'not base64!!' } }, /valid base64/);
    reject({ blobs: { [mesh]: base64(PNG) } }, /SHA-256 check/);
    reject({ blobs: { [texture]: 'A'.repeat(200 * 1024 * 1024) } }, /size limit/);

    const text = new TextEncoder().encode('<svg/>');
    const scratch = blank();
    const textHash = await scratch.blobs.put(text);
    const payload = structuredClone(kit.payload);
    const comp = payload.nodes['mesh-1']!.components[0]!;
    if (comp.kind === 'poimMesh') comp.materialOverrides = { 0: { textureSha: textHash } };
    reject({ payload, blobs: { [textHash]: base64(text) } }, /Not a PNG/);
    if (comp.kind === 'poimMesh') comp.assetHash = textHash;
    reject({ payload, blobs: { [textHash]: base64(text) } }, /POIM/);
  });

  it('ignores blobs smuggled inside the payload of a kit file', async () => {
    const { kit, mesh } = await sourceProject();
    const parsed = parseAstrolabeKitJson({ ...kit, blobs: undefined, payload: { ...kit.payload, blobs: { [mesh]: 'x' } } });
    expect(parsed.payload.blobs).toBeUndefined();
  });
});
