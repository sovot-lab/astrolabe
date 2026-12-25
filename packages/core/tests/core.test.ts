import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUTHORING_SCHEMA_VERSION,
  canonicalJsonSha256,
  ClassicBsa,
  createDocumentFromClassicBlock,
  createProceduralAssetKit,
  createTwoRoomCryptFixture,
  degToFileRot,
  fileRotToQuat,
  migrateDocumentToV4,
  packAstrolabeProjectV4,
  parseClassicRdbBytes,
  ProjectStore,
  quatToFileRot,
  sha256Hex,
  unpackAstrolabeProjectV4,
} from '@astrolabe/core';

const CORE_SRC_DIR = path.resolve(__dirname, '../src');
const CLASSIC_DIR = path.join(CORE_SRC_DIR, 'classic');
const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_BSA_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectTsFiles(full));
    else if (ent.isFile() && ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('G1: @astrolabe/core standalone isolation, BSA import, and .astrolabe archive', () => {
  it('G1a: has zero fork names, 700 LOC files, and split budgets across packages/core/src/**', () => {
    const files = collectTsFiles(CORE_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);
    expect(files.some((f) => path.dirname(f) === CLASSIC_DIR)).toBe(true);

    const forkSubstring = /(bunnyfall|dfo|dfu)/i;
    let topLevelLoc = 0;
    let classicLoc = 0;
    for (const full of files) {
      expect([CORE_SRC_DIR, CLASSIC_DIR], `unbudgeted core folder for ${full}`).toContain(path.dirname(full));
      const text = fs.readFileSync(full, 'utf8');
      const lines = text.split('\n').length;
      expect(lines, `core file ${path.relative(CORE_SRC_DIR, full)} exceeds 700 LOC (${lines})`).toBeLessThanOrEqual(700);
      expect(text, `fork substring found in ${full}`).not.toMatch(forkSubstring);
      if (path.dirname(full) === CORE_SRC_DIR) topLevelLoc += lines;
      else if (path.dirname(full) === CLASSIC_DIR) classicLoc += lines;
    }

    expect(topLevelLoc, 'packages/core/src/*.ts total LOC').toBeLessThanOrEqual(3800);
    expect(classicLoc, 'packages/core/src/classic/*.ts total LOC').toBeLessThanOrEqual(3600);
  });

  it.skipIf(!BLOCKS_BSA_PATH || !fs.existsSync(BLOCKS_BSA_PATH))('G1b: parses real BLOCKS.BSA .RDB records cleanly and converts S0000001.RDB into neutral document', () => {
    expect(fs.existsSync(BLOCKS_BSA_PATH), `Missing ${BLOCKS_BSA_PATH}`).toBe(true);
    const bytes = new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH));
    const bsa = ClassicBsa.fromBytes(bytes);
    expect(bsa.count).toBeGreaterThan(1000);

    let rdbParsed = 0;
    for (let i = 0; i < bsa.count; i++) {
      const entry = bsa.entries[i]!;
      if (!entry.name.toUpperCase().endsWith('.RDB')) continue;
      const parsed = parseClassicRdbBytes(bsa.record(i), i);
      expect(parsed.width).toBeGreaterThan(0);
      expect(parsed.height).toBeGreaterThan(0);
      expect(parsed.modelRefs.length).toBe(750);
      rdbParsed++;
    }
    expect(rdbParsed).toBe(187);

    const doc = createDocumentFromClassicBlock(bsa, 'S0000001.RDB');
    expect(doc.schema).toBe(AUTHORING_SCHEMA_VERSION);
    expect(doc.rootOrder.length).toBe(1);
    const rootChildren = doc.children[doc.rootOrder[0]!] ?? [];
    expect(rootChildren.length).toBeGreaterThan(5);
  });

  it('G1c: supports no-ARENA2 fallback, quaternion/file-angle round-trip, undo/redo, and archive SHA verification', async () => {
    const kit = createProceduralAssetKit();
    expect(kit.length).toBeGreaterThanOrEqual(5);

    const rot = degToFileRot([18, 35, 12]);
    const q = fileRotToQuat(rot);
    const back = quatToFileRot(q);
    expect(Math.abs(back[0] - rot[0])).toBeLessThanOrEqual(2);
    expect(Math.abs(back[1] - rot[1])).toBeLessThanOrEqual(2);
    expect(Math.abs(back[2] - rot[2])).toBeLessThanOrEqual(2);

    const fixture = createTwoRoomCryptFixture();
    const initialSha = await canonicalJsonSha256(fixture.nodes);
    const store = new ProjectStore(fixture);

    store.setAssetMode('arena2');
    store.updateNode('room-b-pedestal', { t: [34.0, 0.25, 12.8] }, 'Shift pedestal');
    expect(store.canUndo()).toBe(true);

    expect(store.undo()).toBe(true);
    expect(store.undo()).toBe(false);
    expect(await canonicalJsonSha256(store.activeDoc.nodes)).toBe(initialSha);

    expect(store.redo()).toBe(true);
    expect(store.activeDoc.assetMode).toBe('arena2');

    const project = migrateDocumentToV4(fixture);
    const preview = new TextEncoder().encode('stone-crypt');
    const previewHash = await sha256Hex(preview);
    project.assets[previewHash] = { hash: previewHash, kind: 'binary', byteLength: preview.byteLength, label: 'preview.txt' };
    const packed = await packAstrolabeProjectV4(project, { [previewHash]: preview });
    const unpacked = await unpackAstrolabeProjectV4(packed);
    expect(await canonicalJsonSha256(unpacked.project)).toBe(await canonicalJsonSha256(project));
    expect(new TextDecoder().decode(unpacked.blobs.get(previewHash))).toBe('stone-crypt');

    // Corrupt a single byte in payload and verify archive CRC/SHA check rejects it.
    const corrupted = packed.slice();
    corrupted[120] = (corrupted[120]! + 1) & 0xff;
    await expect(unpackAstrolabeProjectV4(corrupted)).rejects.toThrow();
  });
});
