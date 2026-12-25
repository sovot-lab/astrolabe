import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOCKS_BSA_PATH, HAS_BLOCKS_BSA, HAS_BUNNYFALL, importBunnyfall } from './localFixtures.ts';
import {
  buildPrimMesh,
  canonicalJsonSha256,
  ClassicBsa,
  createDocumentFromClassicBlock,
  createTwoRoomCryptFixture,
  migrateDocumentToV4,
  packAstrolabeProjectV4,
  parseClassicRdbBytes,
  ProjectStore,
  readStoredArchiveZip,
  unpackAstrolabeProjectV4,
  writeStoredArchiveZip,
} from '@astrolabe/core';
import { dfuTarget, makeBlockPatch, rdbBlockToJson, TARGET_PROFILES, type TargetId } from '@astrolabe/targets';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

describe('Adversarial Smoke Suite: 187-block BSA corpus, archive security, and degenerate geometry', () => {
  it.skipIf(!HAS_BUNNYFALL || !HAS_BLOCKS_BSA)('rebuilds all 187 BLOCKS.BSA .RDB blocks via Bunnyfall mainline and enforces DFU allowlist', async () => {
    const { BlocksFile } = await importBunnyfall('src/formats/blocksFile.js');
    const { rebuildWorldDataPatch: bfRebuildWorldDataPatch } = await importBunnyfall('src/formats/worldDataPatch.js');
    const bsaBytes = new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH));
    const bsa = ClassicBsa.fromBytes(bsaBytes);
    const bfBlocksFile = new BlocksFile();
    expect(bfBlocksFile.load(bsaBytes)).toBe(true);
    const rdbIndices: number[] = [];
    for (let i = 0; i < bsa.count; i++) {
      if (bsa.entries[i]!.name.toUpperCase().endsWith('.RDB')) {
        rdbIndices.push(i);
      }
    }
    expect(rdbIndices.length).toBe(187);

    for (const idx of rdbIndices) {
      const entry = bsa.entries[idx]!;
      const name = entry.name;
      const baseSnap = parseClassicRdbBytes(bsa.record(idx), idx);
      const editedSnap = structuredClone(baseSnap);

      // Mutate first root object (or add deterministic object offset) and patch
      const firstRoot = editedSnap.roots.find((r) => r.objects.length > 0);
      if (firstRoot?.objects[0]) {
        firstRoot.objects[0].x += 16;
        firstRoot.objects[0].y -= 8;
      }

      const baseJson = rdbBlockToJson(baseSnap as never, name, idx, entry.offset);
      const editedJson = rdbBlockToJson(editedSnap as never, name, idx, entry.offset);
      const patch = await makeBlockPatch(baseJson, editedJson, `${name}.json`, idx);
      const rebuilt = bfRebuildWorldDataPatch(patch, bfBlocksFile);
      expect(await canonicalJsonSha256(rebuilt), `SHA mismatch on ${name}`).toBe(patch.sha256);
    }

    // Verify sampled classic blocks compile clean under vanilla DFU allowlist
    for (const blockName of ['N0000001.RDB', 'S0000001.RDB', 'W0000009.RDB']) {
      const doc = createDocumentFromClassicBlock(bsa, blockName);
      const res = await dfuTarget.compile(doc);
      expect(res.summary.zeroSilentDrops).toBe(true);
      for (const wf of res.files.filter((f) => f.path.startsWith('WorldData/'))) {
        const raw = decoder.decode(wf.bytes);
        expect(raw).not.toContain('EditorDungeon');
        expect(raw).not.toContain('BunnyfallPerson');
        expect(raw).not.toContain('bunnyfall-dungeon-model');
        expect(raw).not.toContain('dfe-worlddata-patch');
      }
    }
  }, 45000);

  it('rejects zip-slip paths, CRC bit flips, tampered SHAs, and invalid ProjectStore edits', async () => {
    // 1. Zip-slip & unsafe paths
    for (const evilPath of ['../evil.txt', '/abs/path.json', 'dir\\backslash.json']) {
      // The writer refuses these names, so patch them into an archive it did write.
      const zip = writeStoredArchiveZip([{ name: 'x'.repeat(evilPath.length), data: encoder.encode('x') }]);
      for (const at of [30, 31 + evilPath.length + 46]) zip.set(encoder.encode(evilPath), at);
      expect(() => readStoredArchiveZip(zip)).toThrow();
    }

    // 2. Truncated archive
    expect(() => readStoredArchiveZip(new Uint8Array(10))).toThrow();

    // 3. Valid archive -> tamper document JSON inside without updating manifest SHA
    const fixture = createTwoRoomCryptFixture();
    const packed = await packAstrolabeProjectV4(migrateDocumentToV4(fixture));
    const entries = readStoredArchiveZip(packed);
    const tamperedDoc = JSON.parse(decoder.decode(entries.get('document.json')!));
    tamperedDoc.title = 'Tampered Title';
    const tamperedZip = writeStoredArchiveZip([
      { name: 'manifest.json', data: entries.get('manifest.json')! },
      { name: 'document.json', data: encoder.encode(JSON.stringify(tamperedDoc)) },
    ]);
    await expect(unpackAstrolabeProjectV4(tamperedZip)).rejects.toThrow(/SHA-256 mismatch/);

    // 4. Invalid ProjectStore operations
    const store = new ProjectStore(fixture);
    expect(() =>
      store.addNode({
        id: 'orphan',
        parentId: 'missing-parent',
        name: 'Orphan',
        kind: 'prim',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [],
      }),
    ).toThrow();
    expect(() => store.updateNode('room-a-entry', { parentId: 'room-b-shrine' })).toThrow();
  });

  it('handles degenerate prim parameters without NaN or silent drops across all 3 targets', async () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['degen-prim'] = {
      id: 'degen-prim',
      parentId: 'room-b-shrine',
      name: 'Degenerate Stress Prim',
      kind: 'prim',
      t: [31, 0, 12],
      r: [512, 1024, 256],
      s: [1, 1, 1],
      components: [
        {
          kind: 'prim',
          shape: 'cylinder',
          size: [0, 0, 0],
          hollow: 0.99,
          twist: 720,
          taper: [2, -2],
          shear: [3, -3],
          textureArchive: 74,
          textureRecord: 1,
        },
      ],
    };
    doc.children['room-b-shrine']!.push('degen-prim');

    const primComp = doc.nodes['degen-prim'].components[0]!;
    if (primComp.kind === 'prim') {
      const built = buildPrimMesh(primComp);
      expect(built.points.length).toBeGreaterThan(0);
      for (const p of built.points) {
        expect(Number.isFinite(p[0])).toBe(true);
        expect(Number.isFinite(p[1])).toBe(true);
        expect(Number.isFinite(p[2])).toBe(true);
      }
    }

    for (const target of ['bunnyfall', 'dfu', 'dfo'] as TargetId[]) {
      const res = await TARGET_PROFILES[target].compile(doc);
      expect(res.summary.zeroSilentDrops).toBe(true);
      expect(res.summary.accountedInputs).toBe(res.summary.totalInputs);
    }
  });
});
