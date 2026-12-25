import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildPrimMesh,
  ClassicBsa,
  createProceduralAssetKit,
  createTwoRoomCryptFixture,
  listAllNodes,
  migrateDocumentToV4,
  ProjectStore,
  unpackAstrolabeProjectV4,
  viewStage,
  type PrimComponent,
} from '@astrolabe/core';
import { DUNGEON_FACE_TEXTURES } from '../src/studio/assetCatalog.ts';
import { AutosaveManager, type StorageLike } from '../src/studio/app/autosave.ts';
import { exportFilesWithManifestCleanup } from '../src/studio/desktopBridge.ts';
import { buildDungeonFromPrompt } from '../src/studio/promptBuilder.ts';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('Wave 2 client studio architecture, chunking, 3D walk triggers, and hygiene', () => {
  it('merges static chunks and billboard groups on Woodcroft Reliquary into <= 300 draw calls', async () => {
    const wrPath = path.resolve(__dirname, '../../../exports/woodcroft-reliquary-classic/woodcroft-reliquary.astrolabe');
    const { project } = await unpackAstrolabeProjectV4(new Uint8Array(fs.readFileSync(wrPath)));
    const scene = collectSceneGeometry(viewStage(project), () => null, 'bunnyfall');

    const totalGroups = scene.staticChunks.length + scene.billboardGroups.length + scene.dynamicParts.length;
    expect(scene.spatialInstances.length).toBeGreaterThan(500);
    expect(totalGroups).toBeGreaterThan(0);
    expect(totalGroups).toBeLessThanOrEqual(300);
  });

  it('requires 3D Y proximity for WalkPlaytestRuntime triggers and interactables', () => {
    const doc = createTwoRoomCryptFixture();
    const trig = doc.nodes['room-b-shrine-trigger']!;
    trig.t = [32, 6.4, 12.8];
    const rt = new WalkPlaytestRuntime();

    // Player at same (x, z) on upper floor (y = 32.0) must NOT trigger y = 6.4 zone.
    rt.evaluateTriggersAndInteractables(doc, [32, 32.0 + 1.65, 12.8]);
    expect(rt.triggeredIds.has('room-b-shrine-trigger')).toBe(false);

    // Player on actual floor y = 6.4 (eye y = 8.05) stays gated until key is collected.
    rt.evaluateTriggersAndInteractables(doc, [32, 6.4 + 1.65, 12.8]);
    expect(rt.triggeredIds.has('room-b-shrine-trigger')).toBe(false);

    rt.collectedKeys.add('crypt-silver-key');
    rt.evaluateTriggersAndInteractables(doc, [32, 6.4 + 1.65, 12.8]);
    expect(rt.triggeredIds.has('room-b-shrine-trigger')).toBe(true);
  });

  it('passes FaceUvAlign through buildPrimMesh and chunkBatcher UVs', () => {
    const doc = createTwoRoomCryptFixture();
    const altar = doc.nodes['room-b-pedestal']!;
    const prim = altar.components.find((c) => c.kind === 'prim') as PrimComponent;
    prim.faceUvs = {
      1: { scale: [2, 3], offset: [0.5, 0.25], angle: 90 },
    };

    const built = buildPrimMesh(prim);
    expect(built.faces[1]?.uv).toEqual({ scale: [2, 3], offset: [0.5, 0.25], angle: 90 });

    const scene = collectSceneGeometry(doc, () => null, 'bunnyfall', {
      dynamicNodeIds: new Set(['room-b-pedestal']),
    });
    const part = scene.dynamicParts.find((p) => p.nodeId === 'room-b-pedestal');
    expect(part).toBeDefined();
    expect(part!.uvs.some((v) => Math.abs(v - 0.5) > 0.01)).toBe(true);
  });

  it('projects non-degenerate 2D UVs onto horizontal prim floors and avoids door/gable archives in crypt fixtures', () => {
    const doc = createTwoRoomCryptFixture();
    const scene = collectSceneGeometry(doc, () => null, 'bunnyfall', {
      dynamicNodeIds: new Set(['room-a-floor']),
    });
    const floor = scene.dynamicParts.find((p) => p.nodeId === 'room-a-floor');
    expect(floor).toBeDefined();

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let t = 0; t + 2 < floor!.indices.length; t += 3) {
      const i0 = floor!.indices[t]!;
      if (floor!.normals[i0 * 3 + 1]! < 0.9) continue;
      for (let k = 0; k < 3; k++) {
        const vi = floor!.indices[t + k]!;
        const u = floor!.uvs[vi * 2]!;
        const v = floor!.uvs[vi * 2 + 1]!;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }
    expect(maxU - minU).toBeGreaterThan(1.0);
    expect(maxV - minV).toBeGreaterThan(1.0);

    for (const node of listAllNodes(doc)) {
      for (const comp of node.components) {
        if (comp.kind === 'prim') {
          expect([74, 75]).not.toContain(comp.textureArchive);
        }
      }
    }
    for (const preset of createProceduralAssetKit()) {
      expect([74, 75]).not.toContain(preset.textureArchive);
    }
    for (const swatch of DUNGEON_FACE_TEXTURES) {
      expect([74, 75]).not.toContain(swatch.archive);
    }
  });

  it('saves, recovers, and clears AutosaveManager snapshots safely', () => {
    const map = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => {
        map.delete(k);
      },
    };
    const mgr = new AutosaveManager(storage, 'test.autosave', 50);
    const doc = createTwoRoomCryptFixture();
    doc.title = 'Unsaved Crypt Test';
    expect(mgr.flushSave(migrateDocumentToV4(doc))).toBe(true);

    const rec = mgr.readRecovery();
    expect(rec?.title).toBe('Unsaved Crypt Test');
    expect(rec?.project.schema).toBe('astrolabe-doc/4');
    expect(rec?.project.stages[rec.project.entryStageId]?.nodes['room-b-shrine']).toBeDefined();

    mgr.markClean();
    expect(mgr.readRecovery()).toBeNull();
  });

  it('cleans up stale exported files via manifest without deleting unrelated files', async () => {
    const files = new Map<string, Uint8Array | string>([
      ['user-notes.txt', 'keep me'],
    ]);
    const io = {
      read: async (rel: string) => {
        const v = files.get(rel);
        if (!v) return null;
        return typeof v === 'string' ? new TextEncoder().encode(v) : v;
      },
      write: async (rel: string, data: Uint8Array | string) => {
        files.set(rel, data);
      },
      remove: async (rel: string) => files.delete(rel),
    };

    await exportFilesWithManifestCleanup(io, [
      { path: 'stale-block.json', mime: 'application/json', bytes: new Uint8Array([1]) },
      { path: 'shared.json', mime: 'application/json', bytes: new Uint8Array([2]) },
    ]);
    expect(files.has('stale-block.json')).toBe(true);

    const second = await exportFilesWithManifestCleanup(io, [
      { path: 'shared.json', mime: 'application/json', bytes: new Uint8Array([3]) },
      { path: 'new-block.json', mime: 'application/json', bytes: new Uint8Array([4]) },
    ]);
    expect(second.written).toBe(2);
    expect(second.removed).toBe(1);
    expect(files.has('stale-block.json')).toBe(false);
    expect(files.has('new-block.json')).toBe(true);
    expect(files.get('user-notes.txt')).toBe('keep me');
  });

  it('builds a multi-block classic dungeon with zero generated prims when BLOCKS.BSA is available', () => {
    const arena2Dir = process.env.ASTROLABE_ARENA2 ?? '';
    const blocksPath = arena2Dir ? path.join(arena2Dir, 'BLOCKS.BSA') : '';
    if (!blocksPath || !fs.existsSync(blocksPath)) return;
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const res = buildDungeonFromPrompt(store, 'Build a 3-wing classic crypt with patrols and a 320 HP lich boss.', {
      blocksBsa: bsa,
    });
    expect(res.rooms).toBe(3);
    const primNodes = listAllNodes(store.activeDoc).filter((n) => n.components.some((c) => c.kind === 'prim'));
    expect(primNodes).toHaveLength(0);
    expect(listAllNodes(store.activeDoc).some((n) => n.kind === 'spawn')).toBe(true);
    expect(listAllNodes(store.activeDoc).some((n) => n.kind === 'exit')).toBe(true);
  });

  it('enforces zero dynamic innerHTML and module size <= 1200 LOC across studio', () => {
    const protoDir = path.resolve(__dirname, '../src/studio');
    const files = collectTsFiles(protoDir);
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      expect(text, `Forbidden innerHTML in ${path.basename(f)}`).not.toMatch(/\binnerHTML\b/);
      const lines = text.split('\n').length;
      expect(lines, `File ${path.basename(f)} exceeds 1200 LOC (${lines})`).toBeLessThanOrEqual(1200);
      if (path.basename(f) === 'webglViewport.ts') {
        expect(lines, `webglViewport.ts exceeds 750 LOC (${lines})`).toBeLessThanOrEqual(750);
      }
      if (path.basename(f) === 'shell.ts') {
        expect(lines, `shell.ts exceeds 920 LOC (${lines})`).toBeLessThanOrEqual(920);
      }
    }
  });
});
