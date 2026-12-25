import fs from 'node:fs';
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import { brushLineVerts } from './support/overlayLines.ts';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createFlatTerrainData,
  createTwoRoomCryptFixture,
  encodePoimBlob,
  encodeTerrainBlob,
  type AstrolabeDocument,
  type DocNode,
  type PoimMeshComponent,
  type StageGround,
  type Vec3,
} from '@astrolabe/core';
import { parseObjToPoim } from '@astrolabe/spatial';
import { buildLandTerrainChunks } from '../src/studio/render/terrainMeshBuilder.ts';
import { buildPoimNodeGeometry } from '../src/studio/render/poimRender.ts';
import { decodeBlobImageToRgba, SceneGpuCache } from '../src/studio/render/sceneCache.ts';
import {
  bindViewportInput,
  projectRayToTerrain,
  shouldEmitSculptDab,
  type ViewportInputHost,
} from '../src/studio/viewport/inputController.ts';
import type { AssetSource } from '../src/studio/assetSource.ts';
import { OrbitCameraRig } from '../src/studio/viewport/orbitCameraRig.ts';

function crossY(positions: Float32Array, indices: Uint32Array, triOffset = 0): number {
  const i0 = indices[triOffset]! * 3;
  const i1 = indices[triOffset + 1]! * 3;
  const i2 = indices[triOffset + 2]! * 3;
  const ax = positions[i1]! - positions[i0]!;
  const az = positions[i1 + 2]! - positions[i0 + 2]!;
  const bx = positions[i2]! - positions[i0]!;
  const bz = positions[i2 + 2]! - positions[i0 + 2]!;
  return az * bx - ax * bz;
}

function collectTsFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectTsFiles(full, out);
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function createFakeCanvasAndListeners() {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const canvas = {
    clientWidth: 800,
    clientHeight: 600,
    style: { cursor: '' },
    classList: { add: vi.fn(), remove: vi.fn() },
    setPointerCapture: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    emit: (type: string, event: unknown) => {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
  return canvas;
}

describe('Wave E: per-splat terrain, surface-draped sculpt brush, and POIM blob/override textures', () => {
  it('emits one StaticChunkData per active splat index with smooth seam normals, +Y CW winding, and unified spatial collider', () => {
    const data = createFlatTerrainData(5, 5, 2, 0);
    // Raise a tilted ridge so seam normals at x = 2 tilt away from pure +Y.
    for (let z = 0; z < 5; z++) {
      for (let x = 0; x < 5; x++) {
        const idx = z * 5 + x;
        data.heights[idx] = x * 1.2 + Math.sin((z / 4) * Math.PI) * 1.5;
        data.splats[idx] = x < 2 ? 0 : x < 3 ? 2 : 99; // 99 clamps to 15
      }
    }
    const blobBytes = encodeTerrainBlob(data);
    const palette = Array.from({ length: 16 }, (_, i) => ({
      name: `splat_${i}`,
      dfTexture: [300 + i, i + 1] as [number, number],
      tileMeters: i === 2 ? 8 : 4,
    }));
    const ground: Extract<StageGround, { mode: 'land' }> = {
      mode: 'land',
      terrainBlobHash: 'hash-multi-splat',
      config: {
        terrainFile: 'terrain.bin',
        gridX: 5,
        gridZ: 5,
        origin: [0, 0],
        cellSize: 2,
        baseY: 0,
        splatPalette: palette,
      },
    };

    const built = buildLandTerrainChunks(ground, blobBytes, { assetMode: 'arena2' });
    expect(built.chunks).toHaveLength(3);
    expect(built.spatial).toHaveLength(1);
    expect(built.spatial[0]!.indices.length / 3).toBe(4 * 4 * 2);

    const [c0, c2, c15] = built.chunks;
    expect(c0!.archive).toBe(300);
    expect(c0!.record).toBe(1);
    expect(c0!.textureKey).toBe('arena2:300:1');
    expect(c2!.archive).toBe(302);
    expect(c2!.record).toBe(3);
    expect(c2!.textureKey).toBe('arena2:302:3');
    // Splat 99 clamped to 15.
    expect(c15!.archive).toBe(315);
    expect(c15!.record).toBe(16);
    expect(c15!.textureKey).toBe('arena2:315:16');

    // Outward +Y CW winding across every triangle in every splat chunk.
    for (const chunk of built.chunks) {
      for (let t = 0; t < chunk.indices.length; t += 3) {
        expect(crossY(chunk.positions, chunk.indices, t)).toBeGreaterThan(0);
      }
    }

    // Tile meters UV scaling differs between splat 0 (tileMeters=4) and splat 2 (tileMeters=8).
    const findUv = (chunk: typeof c0, wx: number, wz: number): [number, number] | null => {
      for (let i = 0; i < chunk!.positions.length / 3; i++) {
        if (Math.abs(chunk!.positions[i * 3]! - wx) < 1e-4 && Math.abs(chunk!.positions[i * 3 + 2]! - wz) < 1e-4) {
          return [chunk!.uvs[i * 2]!, chunk!.uvs[i * 2 + 1]!];
        }
      }
      return null;
    };
    expect(findUv(c0, 4, 0)).toEqual([1, 0]); // 4m / 4m = 1
    expect(findUv(c2, 4, 0)).toEqual([0.5, 0]); // 4m / 8m = 0.5

    // Shared seam vertex (x = 4, z = 4) has identical smooth normal in splat 0 and splat 2 chunks.
    const findNormal = (chunk: typeof c0, wx: number, wz: number): Vec3 | null => {
      for (let i = 0; i < chunk!.positions.length / 3; i++) {
        if (Math.abs(chunk!.positions[i * 3]! - wx) < 1e-4 && Math.abs(chunk!.positions[i * 3 + 2]! - wz) < 1e-4) {
          return [chunk!.normals[i * 3]!, chunk!.normals[i * 3 + 1]!, chunk!.normals[i * 3 + 2]!];
        }
      }
      return null;
    };
    const nA = findNormal(c0, 4, 4);
    const nB = findNormal(c2, 4, 4);
    expect(nA).not.toBeNull();
    expect(nB).not.toBeNull();
    expect(nA![0]).toBeCloseTo(nB![0], 5);
    expect(nA![1]).toBeCloseTo(nB![1], 5);
    expect(nA![2]).toBeCloseTo(nB![2], 5);
    expect(Math.abs(nA![0])).toBeGreaterThan(0.1);

    // Empty stage palette resolves active splats via DEFAULT_SPLAT_PALETTE and falls back to [302, 2].
    const emptyGround: Extract<StageGround, { mode: 'land' }> = {
      ...ground,
      config: { ...ground.config, splatPalette: [] },
    };
    const fallbackBuilt = buildLandTerrainChunks(emptyGround, blobBytes, { assetMode: 'fallback' });
    expect(fallbackBuilt.chunks.length).toBe(3);
    expect(fallbackBuilt.chunks[0]!.archive).toBe(302);
    expect(fallbackBuilt.chunks[0]!.record).toBe(2);
    expect(fallbackBuilt.chunks[0]!.textureKey).toBe('fallback:302:2');
    expect(fallbackBuilt.chunks[1]!.archive).toBe(302);
    expect(fallbackBuilt.chunks[1]!.record).toBe(46);
    expect(fallbackBuilt.chunks[1]!.textureKey).toBe('fallback:302:46');
    expect(fallbackBuilt.chunks[2]!.archive).toBe(302);
    expect(fallbackBuilt.chunks[2]!.record).toBe(2);
    expect(fallbackBuilt.chunks[2]!.textureKey).toBe('fallback:302:2');
  });

  it('drapes sculpt brush ring onto live terrain height and applies mode colors', () => {
    const slopeFn = (wx: number, wz: number) => 2 + wx * 0.5 + wz * 0.25;
    const hover: Vec3 = [4, 0, 2];

    const raiseVerts = brushLineVerts(
      { active: true, mode: 'raise', radiusM: 4, strength: 1, targetHeight: 0 },
      hover,
      slopeFn,
    );
    // First ring vertex sits at (hover.x + radius, slopeFn(x, z) + 0.14, hover.z).
    expect(raiseVerts[0]).toBeCloseTo(8, 4);
    expect(raiseVerts[2]).toBeCloseTo(2, 4);
    expect(raiseVerts[1]).toBeCloseTo(slopeFn(8, 2) + 0.14, 4);
    // Direction 1 brass #C89B54.
    expect(raiseVerts[3]).toBeCloseTo(0xc8 / 255, 3);
    expect(raiseVerts[4]).toBeCloseTo(0x9b / 255, 3);
    expect(raiseVerts[5]).toBeCloseTo(0x54 / 255, 3);

    const paintVerts = brushLineVerts(
      { active: true, mode: 'paintSplat', radiusM: 4, strength: 1, targetHeight: 0, splatIndex: 3 },
      hover,
      slopeFn,
    );
    // Direction 1 verdigris #6E9C86.
    expect(paintVerts[3]).toBeCloseTo(0x6e / 255, 3);
    expect(paintVerts[4]).toBeCloseTo(0x9c / 255, 3);
    expect(paintVerts[5]).toBeCloseTo(0x86 / 255, 3);

    const scatterVerts = brushLineVerts(
      { active: true, mode: 'scatter', radiusM: 4, strength: 1, targetHeight: 0, scatterPreset: 'trees', scatterCount: 5 },
      hover,
      slopeFn,
    );
    // Direction 1 graphite #8F877D.
    expect(scatterVerts[3]).toBeCloseTo(0x8f / 255, 3);
    expect(scatterVerts[4]).toBeCloseTo(0x87 / 255, 3);
    expect(scatterVerts[5]).toBeCloseTo(0x7d / 255, 3);

    // Opposite ring vertex at angle PI sits lower along X slope than angle 0.
    const halfVertOffset = 16 * 2 * 7;
    expect(raiseVerts[1]!).toBeGreaterThan(raiseVerts[halfVertOffset + 1]! + 3);

    // collectOverlayLineVerts forwards sampleLandHeight in editor mode.
    const doc = createTwoRoomCryptFixture();
    const overlayVerts = collectOverlayLineVerts(doc, {
      target: [0, 0, 0],
      playabilityOverlay: false,
      subSelect: 'whole',
      pickedFaceTri: null,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
      sculptBrush: { active: true, mode: 'scatter', radiusM: 4, strength: 1, targetHeight: 0 },
      sculptHoverPos: hover,
      sampleLandHeight: slopeFn,
    });
    expect(overlayVerts.length).toBeGreaterThan(0);
    // Find ring start vertex (x=8, z=2) inside overlay buffer.
    let foundDraped = false;
    for (let i = 0; i < overlayVerts.length; i += 7) {
      if (Math.abs(overlayVerts[i]! - 8) < 1e-3 && Math.abs(overlayVerts[i + 2]! - 2) < 1e-3) {
        expect(overlayVerts[i + 1]).toBeCloseTo(slopeFn(8, 2) + 0.14, 3);
        foundDraped = true;
        break;
      }
    }
    expect(foundDraped).toBe(true);
  });

  it('refines sculpt ray hits onto raised hills and throttles drag dabs with strengthScale', () => {
    // Hill centered at (0, 0) peaking at y = 5.
    const hillHeight = (wx: number, wz: number) => 5 * Math.exp(-(wx * wx + wz * wz) / 36);
    const eye: Vec3 = [10, 12, 0];
    const target: Vec3 = [0, 5, 0];
    const dx = target[0] - eye[0];
    const dy = target[1] - eye[1];
    const dz = target[2] - eye[2];
    const len = Math.hypot(dx, dy, dz);
    const dir: Vec3 = [dx / len, dy / len, dz / len];

    const hit = projectRayToTerrain(eye, dir, 0, [0, 0, 0], hillHeight, 400);
    const flatHit = projectRayToTerrain(eye, dir, 0, [0, 0, 0], undefined, 400);
    expect(Math.abs(hit[0])).toBeLessThan(Math.abs(flatHit[0]) * 0.25);
    expect(hit[2]).toBeCloseTo(0, 1);
    expect(hit[1]).toBeGreaterThan(4.5);
    expect(hit[1]).toBeCloseTo(hillHeight(hit[0], hit[2]), 2);

    // Distance/time throttle gates: minTravel = max(0.35, radiusM * 0.22).
    expect(shouldEmitSculptDab([0, 0, 0], [0.2, 0, 0], 1000, 1020, 4)).toBe(false);
    expect(shouldEmitSculptDab([0, 0, 0], [0.9, 0, 0], 1000, 1020, 4)).toBe(true); // 0.9 >= 0.88
    expect(shouldEmitSculptDab([0, 0, 0], [0.1, 0, 0], 1000, 1085, 4)).toBe(true); // 85ms >= 80ms

    // End-to-end bindViewportInput test verifying strengthScale 1.0 on pointerdown and 0.35 on throttled drag.
    const prevDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      pointerLockElement: null,
      addEventListener: vi.fn(),
    };
    try {
      const canvas = createFakeCanvasAndListeners();
      const sculptCalls: Array<{ pos: Vec3; finished: boolean; scale: number | undefined }> = [];
      const doc: AstrolabeDocument = createTwoRoomCryptFixture();
      const host: ViewportInputHost = {
        canvas: canvas as unknown as HTMLCanvasElement,
        cb: {
          onSelect: vi.fn(),
          onDragDelta: vi.fn(),
          onTerrainSculpt: (pos, finished, strengthScale) => {
            sculptCalls.push({ pos, finished, scale: strengthScale });
          },
          sampleLandHeight: hillHeight,
        },
        camera: {
          yaw: 0,
          pitch: 0.75,
          dist: 24,
          target: [0, 0, 0],
          walkPos: [0, 1.6, 0],
          walkYaw: 0,
          walkPitch: 0,
        },
        walkMode: false,
        tool: 'select',
        subSelect: 'whole',
        selectedNodeId: null,
        selectedNodeIds: new Set(),
        hoveredAxis: null,
        hoveredWaypoint: null,
        sculptBrush: { active: true, mode: 'raise', radiusM: 4, strength: 1, targetHeight: 0 },
        sculptHoverPos: null,
        snapStepM: 0,
        snapAngleDeg: 15,
        maxOrbitDistM: 200,
        ghostPreview: null,
        gizmoHits: [],
        waypointHits: [],
        socketHits: [],
        dragging: null,
        movedOnDrag: false,
        lastDoc: doc,
        lastCompile: null,
        walkStep: vi.fn(),
        cameraRig: new OrbitCameraRig(),
        raycastPlacementPoint: vi.fn(() => null),
        pickAt: vi.fn(),
        render: vi.fn(),
      };
      bindViewportInput(host);

      const nowSpy = vi.spyOn(performance, 'now');
      nowSpy.mockReturnValue(1000);
      canvas.emit('pointerdown', { button: 0, pointerId: 1, clientX: 400, clientY: 300, shiftKey: false });
      expect(sculptCalls).toHaveLength(1);
      expect(sculptCalls[0]!.finished).toBe(false);
      expect(sculptCalls[0]!.scale).toBe(1.0);
      // Hover hit should sit on the hill, not y = 0.
      expect(sculptCalls[0]!.pos[1]).toBeGreaterThan(2);

      // Tiny move within distance and time threshold is throttled out.
      nowSpy.mockReturnValue(1010);
      canvas.emit('pointermove', { clientX: 401, clientY: 300 });
      expect(sculptCalls).toHaveLength(1);

      // Larger move crosses spacing threshold and emits with strengthScale 0.35.
      nowSpy.mockReturnValue(1020);
      canvas.emit('pointermove', { clientX: 520, clientY: 300 });
      expect(sculptCalls).toHaveLength(2);
      expect(sculptCalls[1]!.finished).toBe(false);
      expect(sculptCalls[1]!.scale).toBe(0.35);

      // Release emits finished = true.
      nowSpy.mockReturnValue(1030);
      canvas.emit('pointerup', { button: 0, clientX: 520, clientY: 300, shiftKey: false });
      expect(sculptCalls).toHaveLength(3);
      expect(sculptCalls[2]!.finished).toBe(true);
      nowSpy.mockRestore();
    } finally {
      (globalThis as { document?: unknown }).document = prevDocument;
    }
  });

  it('emits blob:<sha>, textureArchive/textureRecord, and fallback 74:2 texture keys in poimRender and handles headless blob decoding', async () => {
    const objText = [
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'usemtl mat_blob',
      'f 1 2 3',
      'usemtl mat_classic',
      'f 1 3 4',
      'usemtl mat_default',
      'f 2 3 4',
    ].join('\n');
    const mesh = parseObjToPoim(objText, 'MultiMat');
    const blobBytes = encodePoimBlob(mesh);
    const idxBlob = mesh.groups.find((g) => g.name === 'mat_blob')!.materialIndex;
    const idxClassic = mesh.groups.find((g) => g.name === 'mat_classic')!.materialIndex;

    const comp: PoimMeshComponent = {
      kind: 'poimMesh',
      assetHash: 'poim-multi',
      physicsShape: 'none',
      materialOverrides: {
        [idxBlob]: { textureSha: 'deadbeef1234' },
        [idxClassic]: { textureArchive: 304, textureRecord: 7 },
      },
    };
    const node: DocNode = {
      id: 'poim-multi-1',
      parentId: null,
      name: 'MultiMat Prop',
      kind: 'poim',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [comp],
    };

    const built = buildPoimNodeGeometry(node, comp, blobBytes, 'root', 0, { assetMode: 'arena2' });
    expect(built.parts).toHaveLength(3);
    expect(built.parts[0]!.textureKey).toBe('blob:deadbeef1234');
    expect(built.parts[0]!.archive).toBe(74);
    expect(built.parts[0]!.record).toBe(2);
    expect(built.parts[1]!.textureKey).toBe('arena2:304:7');
    expect(built.parts[1]!.archive).toBe(304);
    expect(built.parts[1]!.record).toBe(7);
    expect(built.parts[2]!.textureKey).toBe('arena2:74:2');
    expect(built.parts[2]!.archive).toBe(74);
    expect(built.parts[2]!.record).toBe(2);

    // Headless decode returns null without throwing.
    const decoded = await decodeBlobImageToRgba(new Uint8Array([137, 80, 78, 71]));
    expect(decoded).toBeNull();

    // SceneGpuCache.ensureTexture caches blob:<sha> entries cleanly without throwing in headless Node.
    const glStub = {
      TEXTURE_2D: 0x0de1,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      LINEAR_MIPMAP_LINEAR: 0x2703,
      NEAREST: 0x2600,
      REPEAT: 0x2901,
      CLAMP_TO_EDGE: 0x812f,
      UNPACK_ALIGNMENT: 0x0cf5,
      createTexture: () => ({ id: Math.random() }),
      bindTexture: vi.fn(),
      pixelStorei: vi.fn(),
      texImage2D: vi.fn(),
      texParameteri: vi.fn(),
      generateMipmap: vi.fn(),
      deleteTexture: vi.fn(),
    } as unknown as WebGL2RenderingContext;
    const assetsStub = {
      getProceduralTexture: () => ({ width: 2, height: 2, rgba: new Uint8Array(16) }),
      getProceduralSprite: () => ({ width: 2, height: 2, rgba: new Uint8Array(16) }),
      connected: false,
    } as unknown as AssetSource;
    const cache = new SceneGpuCache(glStub, assetsStub, vi.fn());
    const blobProvider = vi.fn(() => new Uint8Array([137, 80, 78, 71]));
    cache.setBlobProvider(blobProvider);
    const t1 = cache.ensureTexture('blob:deadbeef1234', 74, 2, 'arena2');
    const t2 = cache.ensureTexture('blob:deadbeef1234', 74, 2, 'arena2');
    expect(t1).toBe(t2);
    expect(blobProvider).toHaveBeenCalledTimes(1);
    expect(blobProvider).toHaveBeenCalledWith('deadbeef1234');
  });

  it('enforces LOC and zero innerHTML budgets across studio', () => {
    const protoRoot = path.resolve(__dirname, '../src/studio');
    const files = collectTsFiles(protoRoot);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      const lines = text.split(/\r?\n/).length;
      expect(lines, `${file} exceeds 1200 LOC`).toBeLessThanOrEqual(1200);
      expect(text, `${file} contains innerHTML`).not.toMatch(/\binnerHTML\b/);
    }
    const vpLines = fs.readFileSync(path.join(protoRoot, 'webglViewport.ts'), 'utf8').split(/\r?\n/).length;
    expect(vpLines).toBeLessThanOrEqual(750);
  });
});
