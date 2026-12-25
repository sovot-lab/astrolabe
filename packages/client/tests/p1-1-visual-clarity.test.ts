import { describe, expect, it, vi } from 'vitest';
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import { Window } from 'happy-dom';
import {
  createTwoRoomCryptFixture,
  STAGE_KIND_RULES,
  type Arch3dMesh,
  type AstrolabeDocument,
  type DocNode,
  type StageAmbientZone,
  type StageEnvironment,
} from '@astrolabe/core';
import { evaluateAmbientZones } from '@astrolabe/simulation';
import { SpatialWorld, type FloorLevelBookmark, type SpatialMeshInstance } from '@astrolabe/spatial';
import { renderReadabilityBar } from '../src/studio/panels/readabilityBar.ts';
import { setViewportDrawerOpen } from '../src/studio/panels/stageBars.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';
import { projectArch3dIsometric, renderArch3dIsometricThumbnail } from '../src/studio/render/archThumbRenderer.ts';
import {
  collectBorderBlockIds,
  isBorderBlockName,
  resolveHiddenBlockIds,
} from '../src/studio/render/borderBlocks.ts';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';
import {
  applyDungeonTextureTable,
  DEFAULT_DUNGEON_TEXTURE_TABLE,
  resolveStageDungeonTextureTable,
} from '../src/studio/render/dungeonTextureTables.ts';
import { buildOverlayClip, computeFocusY, renderViewportFrame, type FrameRenderContext } from '../src/studio/render/frameGraph.ts';
import { packBillboardInstances } from '../src/studio/render/gpuResources.ts';
import { GIZMO_AXIS_PX } from '../src/studio/render/gizmoOverlay.ts';
import {
  DEFAULT_OVERLAY_FILTERS,
  drawViewportOverlayHud,
  lookAtLH,
  mulMat4,
  perspectiveLH,
  type OverlayClip,
} from '../src/studio/render/overlayHud.ts';
import { createDefaultReadability } from '../src/studio/render/readability.ts';
import { FS_BILLBOARD, FS_MESH } from '../src/studio/render/shaders.ts';
import { computeFramingBounds } from '../src/studio/render/viewFraming.ts';
import { appendWorldGridLines, GRID_MINOR_M, nextSnapStep, SNAP_STEPS_M } from '../src/studio/render/worldGrid.ts';
import { WebGL2DungeonViewport } from '../src/studio/webglViewport.ts';

/** Adds a classic border cap root (B0000004.RDB) with one floor prim to the two-room crypt. */
function cryptWithBorderCap(): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  doc.nodes['cell-9-b0000004'] = {
    id: 'cell-9-b0000004',
    parentId: null,
    name: 'B0000004.RDB (1021)',
    kind: 'block',
    t: [-51.2, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'gridCell', x: -1, z: 0, isStartingBlock: false, blockName: 'B0000004.RDB' }],
  };
  doc.nodes['border-floor'] = {
    id: 'border-floor',
    parentId: 'cell-9-b0000004',
    name: 'Border Floor',
    kind: 'prim',
    t: [-80, -0.25, 12.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size: [12, 0.5, 12], textureArchive: 119, textureRecord: 0, surface: 'floor' }],
  };
  doc.nodes['border-loot'] = {
    id: 'border-loot',
    parentId: 'cell-9-b0000004',
    name: 'Border Loot',
    kind: 'loot',
    t: [-80, 0, 12.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'loot', containerName: 'Border Chest', lootTable: 'gold' }],
  };
  doc.rootOrder.push('cell-9-b0000004');
  doc.children['cell-9-b0000004'] = ['border-floor', 'border-loot'];
  return doc;
}

function makeFakeCtx() {
  const texts: string[] = [];
  const strokes: string[] = [];
  const ctx = {
    canvas: { width: 800, height: 600 },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    measureText: (t: string) => ({ width: t.length * 6 }),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    stroke: vi.fn(function (this: { strokeStyle: string }) {
      strokes.push(this.strokeStyle);
    }),
    fillText: (t: string) => texts.push(t),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts, strokes };
}

function makeVp(eye: [number, number, number], target: [number, number, number]): Float32Array {
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0]!, f[1]!, f[2]!);
  const forward: [number, number, number] = [f[0]! / fl, f[1]! / fl, f[2]! / fl];
  const rl = Math.hypot(forward[2], forward[0]) || 1;
  const right: [number, number, number] = [forward[2] / rl, 0, -forward[0] / rl];
  const up: [number, number, number] = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return mulMat4(perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450), lookAtLH(eye, right, up, forward));
}

const HUD_BASE = {
  playabilityOverlay: true,
  overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
  ghostPreview: null,
  walkMode: false,
  hoveredAxis: null,
  draggingAxis: null,
} as const;

describe('Wave P1.1: DFU dungeon texture tables', () => {
  it('shifts archive 74 by the climate base type exactly like DungeonTextureTables.ApplyTextureTable', () => {
    // MapsFile.Climates: Ocean 223, Desert 224, Desert2 225, Mountain 226, Rainforest 227, Swamp 228,
    // Subtropical 229, MountainWoods 230, Woodlands 231, HauntedWoodlands 232.
    const expected: Record<number, number> = {
      223: 474, 224: 74, 225: 74, 226: 174, 227: 474, 228: 474, 229: 74, 230: 374, 231: 374, 232: 374,
    };
    for (const [climate, archive] of Object.entries(expected)) {
      expect(applyDungeonTextureTable(74, Number(climate)), `climate ${climate}`).toBe(archive);
    }
  });

  it('maps archives 119, 120, 122, 123, 124, and 168 onto table slots 0..5 and passes others through', () => {
    expect([...DEFAULT_DUNGEON_TEXTURE_TABLE]).toEqual([119, 120, 122, 123, 124, 168]);
    const swampTable = [419, 420, 422, 423, 424, 468];
    const desertTable = [19, 20, 22, 23, 24, 68];
    const sources = [119, 120, 122, 123, 124, 168];
    for (const climate of [224, 226, 228, 231]) {
      expect(sources.map((a) => applyDungeonTextureTable(a, climate))).toEqual(sources);
      expect(sources.map((a) => applyDungeonTextureTable(a, climate, swampTable))).toEqual(swampTable);
      expect(sources.map((a) => applyDungeonTextureTable(a, climate, desertTable))).toEqual(desertTable);
    }
    for (const other of [0, 19, 121, 125, 167, 169, 174, 374]) {
      expect(applyDungeonTextureTable(other, 231, swampTable)).toBe(other);
    }
    // Malformed tables fall back to the default table instead of producing undefined archives.
    expect(applyDungeonTextureTable(168, 231, [1, 2, 3])).toBe(168);
    expect(resolveStageDungeonTextureTable(createTwoRoomCryptFixture().stage)).toBe(DEFAULT_DUNGEON_TEXTURE_TABLE);
    const stage = { ...createTwoRoomCryptFixture().stage, textureTable: swampTable };
    expect(resolveStageDungeonTextureTable(stage)).toEqual(swampTable);
  });

  it('binds remapped archives on classic archRef submeshes in chunkBatcher', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['arch-node'] = {
      id: 'arch-node',
      parentId: null,
      name: 'Arch',
      kind: 'prim',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 1234 } as unknown as DocNode['components'][number]],
    };
    doc.rootOrder.push('arch-node');
    const mesh: Arch3dMesh = {
      modelId: 1234,
      positions: [0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 0, 10],
      normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
      subMeshes: [
        { textureArchive: 74, textureRecord: 3, startIndex: 0, primitiveCount: 1 },
        { textureArchive: 119, textureRecord: 2, startIndex: 3, primitiveCount: 1 },
      ],
    };
    const geo = collectSceneGeometry(doc, (id) => (id === 1234 ? mesh : null), 'dfu', {
      dungeonTextures: { worldClimate: 226, table: [319, 320, 322, 323, 324, 368] },
    });
    const archives = geo.staticChunks.filter((c) => c.texelUv).map((c) => c.archive).sort((a, b) => a - b);
    expect(archives).toEqual([174, 319]);
    const plain = collectSceneGeometry(doc, (id) => (id === 1234 ? mesh : null), 'dfu');
    expect(plain.staticChunks.filter((c) => c.texelUv).map((c) => c.archive).sort((a, b) => a - b)).toEqual([74, 119]);
  });
});

describe('Wave P1.1: B*.RDB border caps', () => {
  it('detects border caps by gridCell block name and defaults showBorders to off', () => {
    expect(isBorderBlockName('B0000004.RDB')).toBe(true);
    expect(isBorderBlockName('b0000012.rdb')).toBe(true);
    expect(isBorderBlockName('N0000004.RDB')).toBe(false);
    expect(isBorderBlockName('B0000004.RMB')).toBe(false);
    expect(isBorderBlockName('BORDER.RDB')).toBe(false);
    const doc = cryptWithBorderCap();
    expect([...collectBorderBlockIds(doc)]).toEqual(['cell-9-b0000004']);
    expect(createDefaultReadability().showBorders).toBe(false);
    expect([...resolveHiddenBlockIds(doc, false)]).toEqual(['cell-9-b0000004']);
    expect(resolveHiddenBlockIds(doc, true).size).toBe(0);
    expect(resolveHiddenBlockIds(doc, false, true).size).toBe(0);
  });

  it('excludes border chunks, billboards, picks, and framing bounds when showBorders is off', () => {
    const doc = cryptWithBorderCap();
    const geo = collectSceneGeometry(doc, () => null, 'dfu');
    const borderIdx = geo.blockIndexById.get('cell-9-b0000004')!;
    expect(geo.staticChunks.some((c) => c.blockIdx === borderIdx)).toBe(true);

    const fakeGl = new Proxy({ drawElements: vi.fn() } as Record<string, unknown>, {
      get: (t, k) => (k in t ? t[k as string] : typeof k === 'string' && k.toUpperCase() === k ? 1 : vi.fn()),
    }) as unknown as WebGL2RenderingContext;
    const scene = {
      staticChunks: geo.staticChunks.map((d) => ({ data: d, vao: {}, indexCount: d.indices.length, buffers: [] })),
      dynamicBatches: [],
      billboardGroups: [],
      glTextures: new Map(),
      loadedSpriteSizes: new Map(),
      blockIndexById: geo.blockIndexById,
      overworldSlotInfo: null,
      editableBoundsInfo: null,
    } as unknown as FrameRenderContext['scene'];
    const drawCount = (showBorders: boolean) => {
      const drawSpy = (fakeGl as unknown as { drawElements: ReturnType<typeof vi.fn> }).drawElements;
      drawSpy.mockClear();
      const { ctx } = makeFakeCtx();
      renderViewportFrame({
        gl: fakeGl,
        meshProg: {} as WebGLProgram,
        uLoc: {} as FrameRenderContext['uLoc'],
        bbProg: {} as WebGLProgram,
        bbLoc: {} as FrameRenderContext['bbLoc'],
        lineProg: {} as WebGLProgram,
        lineVpLoc: null,
        lineVao: {} as WebGLVertexArrayObject,
        lineVbo: {} as WebGLBuffer,
        overlayCtx: ctx,
        scene,
        assets: {} as FrameRenderContext['assets'],
        blueprintCache: {} as FrameRenderContext['blueprintCache'],
        doc,
        compile: null,
        width: 800,
        height: 600,
        farClipM: 450,
        cam: { eye: [0, 30, -30], right: [1, 0, 0], up: [0, 0.7, 0.7], forward: [0, -0.7, 0.7] },
        target: [0, 0, 0],
        walkPos: [0, 1.65, 0],
        walkMode: false,
        tool: 'select',
        subSelect: 'whole',
        selectedNodeId: null,
        selectedNodeIds: new Set(),
        recentAgentNodeIds: new Set(),
        hoveredAxis: null,
        draggingAxis: null,
        pickedFaceTri: null,
        ghostPreview: null,
        blueprintGhost: null,
        openSockets: [],
        activeSocketId: null,
        patrolPreview: false,
        walkAnimOffsets: new Map(),
        patrolPreviewOffsets: new Map(),
        readability: { ...createDefaultReadability(), showBorders },
        soloParentBlockId: null,
        hiddenBlockIds: resolveHiddenBlockIds(doc, showBorders),
      });
      return drawSpy.mock.calls.length;
    };
    const borderChunkCount = geo.staticChunks.filter((c) => c.blockIdx === borderIdx).length;
    expect(drawCount(true) - drawCount(false)).toBe(borderChunkCount);

    const loot = geo.billboardGroups.flatMap((g) => g.items).find((it) => it.nodeId === 'border-loot');
    expect(loot).toBeDefined();
    const grp = geo.billboardGroups.find((g) => g.items.some((it) => it.nodeId === 'border-loot'))!;
    const shown = packBillboardInstances(grp, new Map()).length / 11;
    const hidden = packBillboardInstances(grp, new Map(), { hiddenBlockIdxs: new Set([borderIdx]) }).length / 11;
    expect(shown - hidden).toBe(1);

    const world = new SpatialWorld(geo.spatialInstances);
    const withBorders = computeFramingBounds(doc, world, resolveHiddenBlockIds(doc, true));
    const without = computeFramingBounds(doc, world, resolveHiddenBlockIds(doc, false));
    expect(withBorders.min[0]).toBeLessThan(-70);
    expect(without.min[0]).toBeGreaterThan(0);
    const down: [number, number, number] = [0, -1, 0];
    expect(world.raycast([-80, 20, 12.8], down, { includeShell: true })?.nodeId).toBeDefined();
    expect(world.raycast([-80, 20, 12.8], down, { includeShell: true, hiddenParentBlockIds: new Set(['cell-9-b0000004']) })).toBeNull();
  });

  it('adds a Borders toggle to the readability strip and lifts the five-bookmark cap', () => {
    const win = new Window();
    const prevDoc = globalThis.document;
    globalThis.document = win.document as unknown as Document;
    try {
      const readability = createDefaultReadability();
      const bookmarks: FloorLevelBookmark[] = Array.from({ length: 7 }, (_, i) => ({
        id: `level-${i + 1}`,
        label: `Level ${i + 1}`,
        floorY: i * 6.4,
        sliceY: i * 6.4 + 2.8,
        nodeCount: 4,
      }));
      const render = vi.fn();
      const host = {
        renderer: { walkMode: false, getFloorBookmarks: () => bookmarks, render, camera: { target: [0, 0, 0] } },
        store: { activeDoc: createTwoRoomCryptFixture() },
        session: { readability, setReadability: (p: object) => Object.assign(readability, p) },
        selectedNodeId: null,
        overlayPopoverOpen: false,
        minimapOpen: false,
        syncUi: vi.fn(),
      } as unknown as StudioPanelHost;
      setViewportDrawerOpen(true);
      const bar = win.document.createElement('div') as unknown as HTMLElement;
      renderReadabilityBar(host, bar);
      expect(bar.querySelectorAll('.floor-bookmark-btn').length).toBe(7);
      const btn = bar.querySelector('#toggle-borders-btn') as HTMLButtonElement;
      expect(btn).not.toBeNull();
      expect(btn.textContent).toBe('Borders');
      expect(btn.classList.contains('teal-on')).toBe(false);
      btn.click();
      expect(readability.showBorders).toBe(true);
      expect(render).toHaveBeenCalled();
    } finally {
      setViewportDrawerOpen(false);
      globalThis.document = prevDoc;
    }
  });
});

describe('Wave P1.1: ambient zone falloff', () => {
  it('clamps box falloff per axis so a zone thinner than its falloff reaches full weight', () => {
    const mist: StageAmbientZone = {
      key: 'crypt-mist',
      shape: 'box',
      center: [32.6, 1.6, 12.8],
      halfExtents: [6.4, 3.2, 5.6],
      falloffMeters: 4,
      fogOverride: { mode: 'linear', color: [0.3, 0.4, 0.5], start: 2, end: 20, density: 0, excludeSky: true },
    };
    expect(evaluateAmbientZones([mist], [32.6, 1.6, 12.8]).weight).toBe(1);
    const edge = evaluateAmbientZones([mist], [32.6, 1.6 + 3.0, 12.8]).weight;
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
    expect(evaluateAmbientZones([mist], [32.6, 1.6 + 3.3, 12.8]).weight).toBe(0);
    // Zones larger than their falloff keep the previous smoothstep response.
    const big: StageAmbientZone = { key: 'big', shape: 'box', center: [0, 0, 0], halfExtents: [10, 10, 10], falloffMeters: 4 };
    const t = 2 / 4;
    expect(evaluateAmbientZones([big], [8, 0, 0]).weight).toBeCloseTo(t * t * (3 - 2 * t), 6);
  });
});

describe('Wave P1.1: Direction 1 room thumbnails', () => {
  const roomMesh = (): Arch3dMesh => ({
    modelId: 777,
    // Floor quad at y = 0 (normals up) and ceiling quad at y = 3 (normals down).
    positions: [0, 0, 0, 4, 0, 0, 4, 0, 4, 0, 0, 4, 0, 3, 0, 4, 3, 0, 4, 3, 4, 0, 3, 4],
    normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0],
    uvs: new Array(16).fill(0),
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7],
    subMeshes: [{ textureArchive: 119, textureRecord: 0, startIndex: 0, primitiveCount: 4 }],
  });

  it('culls downward ceilings and keeps upward floors regardless of winding', () => {
    const proj = projectArch3dIsometric(roomMesh(), { size: 72 });
    expect(proj.triangles.length).toBe(2);
    const flipped = roomMesh();
    flipped.indices = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6];
    expect(projectArch3dIsometric(flipped, { size: 72 }).triangles.length).toBe(2);
    const ceilingOnly = roomMesh();
    ceilingOnly.indices = [4, 5, 6, 4, 6, 7];
    expect(projectArch3dIsometric(ceilingOnly, { size: 72 }).triangles.length).toBe(0);
  });

  it('emits Direction 1 colors with a 2 px radius in SVG thumbnails', () => {
    for (const url of [renderArch3dIsometricThumbnail(roomMesh(), { size: 72 }), renderArch3dIsometricThumbnail(null, { size: 72 })]) {
      const svg = decodeURIComponent(url.slice(url.indexOf(',') + 1));
      expect(svg).toContain('#1B1A18');
      expect(svg).toContain('rx="2"');
      for (const legacy of ['#0d1016', '#232934', '#181e28', '#0b0e14', 'rx="6"']) expect(svg).not.toContain(legacy);
    }
  });
});

describe('Wave P1.1: non-destructive stage environment and framing', () => {
  const env: StageEnvironment = { ground: { mode: 'grid' }, liquids: [], atmosphere: {} as StageEnvironment['atmosphere'] };

  function bareViewport(): WebGL2DungeonViewport {
    const vpObj = Object.create(WebGL2DungeonViewport.prototype) as WebGL2DungeonViewport;
    Object.assign(vpObj, {
      stageKind: 'dungeon',
      stageId: '',
      stageEnv: null,
      farClipM: 450,
      maxOrbitDistM: 160,
      readability: createDefaultReadability(),
      scene: null,
      gl: null,
      framedDocKey: '',
      actionPreview: { clear: () => undefined },
      canvas: { clientWidth: 1280, clientHeight: 720, parentElement: null },
      camera: { yaw: -0.78, pitch: 0.48, dist: 26.5, target: [0, 0, 0], walkPos: [0, 1.65, 0], walkYaw: 0, walkPitch: 0 },
    });
    return vpObj;
  }

  it('keeps cutaway, surroundings, and the orbit limit through live edits of the same stage', () => {
    const v = bareViewport();
    v.applyStageEnvironment('dungeon', env, 'stage-1');
    expect(v.readability.cutaway).toBe(STAGE_KIND_RULES.dungeon.defaultCutaway);
    v.readability.cutaway = !STAGE_KIND_RULES.dungeon.defaultCutaway;
    v.readability.overworldSurroundings = true;
    v.maxOrbitDistM = 1400;
    v.applyStageEnvironment('dungeon', { ...env, liquids: [] }, 'stage-1');
    expect(v.readability.cutaway).toBe(!STAGE_KIND_RULES.dungeon.defaultCutaway);
    expect(v.readability.overworldSurroundings).toBe(true);
    expect(v.maxOrbitDistM).toBe(1400);
    // Entering a different stage applies that stage kind's defaults.
    v.applyStageEnvironment('outdoor_parcel', env, 'stage-2');
    expect(v.readability.overworldSurroundings).toBe(true);
    expect(v.maxOrbitDistM).toBe(320);
  });

  it('frames without clobbering a user slice on the same document and resets it for a new one', () => {
    const v = bareViewport();
    const doc = createTwoRoomCryptFixture();
    v.frameDocument(doc);
    const defaultSlice = v.readability.sliceY;
    v.readability.sliceEnabled = true;
    v.readability.sliceY = 1.5;
    v.frameDocument(doc);
    expect(v.readability.sliceY).toBe(1.5);
    v.frameDocument(doc, { resetSlice: true });
    expect(v.readability.sliceY).toBe(defaultSlice);
    v.readability.sliceY = 1.5;
    v.frameDocument({ ...doc, id: `${doc.id}-other` });
    expect(v.readability.sliceY).toBe(defaultSlice);
    expect(v.camera.dist).toBeLessThanOrEqual(v.maxOrbitDistM);
  });
});

describe('Wave P1.1: shader readability', () => {
  it('declares focus band, orbit torch, cardinal, and verdigris section-cut terms', () => {
    for (const src of [FS_MESH, FS_BILLBOARD]) {
      expect(src).toContain('uniform float uFocusY;');
      expect(src).toContain('uniform float uOrbitFocus;');
      expect(src).toContain('float cardinal');
      expect(src).toContain('uOrbitFocus > 0.5 ? 0.0');
    }
    expect(FS_MESH).toContain('cutDist < 0.12');
    expect(FS_MESH).toContain('vec3(0.431, 0.612, 0.525)');
  });

  it('centres the focus band on the isolated level, the slice floor, or the orbit target', () => {
    const r = createDefaultReadability();
    expect(computeFocusY(r, [0, 7, 0])).toBe(7);
    expect(computeFocusY({ ...r, sliceEnabled: true, sliceY: 9.2 }, [0, 0, 0])).toBeCloseTo(7.6, 6);
    expect(computeFocusY({ ...r, sliceEnabled: true, isolateLevel: true, sliceY: 9.2, sliceMinY: 5.8 }, [0, 0, 0])).toBeCloseTo(7.5, 6);
  });
});

describe('Wave P1.1: world grid and snap cycle', () => {
  it('anchors 3.2 m and 51.2 m lines to the world instead of the camera', () => {
    const a: number[] = [];
    const b: number[] = [];
    appendWorldGridLines(a, [10, 0, 10], 0.01);
    appendWorldGridLines(b, [40, 0, 30], 0.01);
    expect(a).toEqual(b);
    for (let i = 0; i < a.length; i += 7) {
      const x = a[i]!;
      const z = a[i + 2]!;
      expect(Math.abs(x / GRID_MINOR_M - Math.round(x / GRID_MINOR_M))).toBeLessThan(1e-6);
      expect(Math.abs(z / GRID_MINOR_M - Math.round(z / GRID_MINOR_M))).toBeLessThan(1e-6);
    }
    const majors = new Set<number>();
    for (let i = 0; i < a.length; i += 14) if (a[i + 6]! > 0.3 && a[i] === a[i + 7]) majors.add(a[i]!);
    expect([...majors].sort((p, q) => p - q)).toEqual([-51.2, 0, 51.2, 102.4]);
  });

  it('cycles Daggerfall-modular snap steps', () => {
    expect([...SNAP_STEPS_M]).toEqual([0.2, 0.8, 1.6, 3.2, 0]);
    let s = 0.2;
    const seen = [s];
    for (let i = 0; i < 5; i++) seen.push((s = nextSnapStep(s)));
    expect(seen).toEqual([0.2, 0.8, 1.6, 3.2, 0, 0.2]);
    expect(nextSnapStep(0.25)).toBe(0.2);
  });
});

describe('Wave P1.1: gizmo and overlay clipping', () => {
  it('shows transform handles only for Move, Rotate, and Scale at a constant screen size', () => {
    const doc = createTwoRoomCryptFixture();
    const vpNear = makeVp([28, 10, 0], [33.6, 0.7, 12.8]);
    const vpFar = makeVp([10, 40, -40], [33.6, 0.7, 12.8]);
    const run = (tool: 'select' | 'move' | 'rotate' | 'scale', vp: Float32Array) =>
      drawViewportOverlayHud(makeFakeCtx().ctx, doc, null, vp, 800, 600, 1, { ...HUD_BASE, tool, selectedNodeId: 'room-b-pedestal' });
    expect(run('select', vpNear).gizmoHits).toEqual([]);
    for (const tool of ['move', 'rotate', 'scale'] as const) {
      expect(run(tool, vpNear).gizmoHits.map((g) => g.axis).sort()).toEqual(['x', 'y', 'z']);
    }
    const yLen = (vp: Float32Array) => {
      const hits = run('move', vp).gizmoHits;
      const sel = doc.nodes['room-b-pedestal']!;
      const c = vp;
      const p = [sel.t[0], sel.t[1] + 0.7, sel.t[2]];
      const cw = c[3]! * p[0]! + c[7]! * p[1]! + c[11]! * p[2]! + c[15]!;
      const ox = ((c[0]! * p[0]! + c[4]! * p[1]! + c[8]! * p[2]! + c[12]!) / cw * 0.5 + 0.5) * 800;
      const oy = (0.5 - (c[1]! * p[0]! + c[5]! * p[1]! + c[9]! * p[2]! + c[13]!) / cw * 0.5) * 600;
      const y = hits.find((g) => g.axis === 'y')!;
      return Math.hypot(y.x - ox, y.y - oy);
    };
    // The vertical handle is unforeshortened only head-on, so compare against the pixel budget loosely.
    expect(yLen(vpNear)).toBeLessThanOrEqual(GIZMO_AXIS_PX + 1);
    expect(yLen(vpFar)).toBeLessThanOrEqual(GIZMO_AXIS_PX + 1);
    expect(yLen(vpFar)).toBeGreaterThan(GIZMO_AXIS_PX * 0.5);
  });

  it('places the selection callout clear of the handles', () => {
    const doc = createTwoRoomCryptFixture();
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    const fake = makeFakeCtx();
    (fake.ctx as unknown as { roundRect: unknown }).roundRect = (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h });
    const vp = makeVp([33.6, 6, 0], [33.6, 1.5, 12.8]);
    const { gizmoHits } = drawViewportOverlayHud(fake.ctx, doc, null, vp, 800, 600, 1, {
      ...HUD_BASE,
      playabilityOverlay: false,
      tool: 'move',
      selectedNodeId: 'room-b-pedestal',
    });
    expect(gizmoHits.length).toBe(3);
    const callout = rects.at(-1)!;
    for (const g of gizmoHits) {
      const inside = g.x >= callout.x - 6 && g.x <= callout.x + callout.w + 6 && g.y >= callout.y - 6 && g.y <= callout.y + callout.h + 6;
      expect(inside, `handle ${g.axis} under callout`).toBe(false);
    }
  });

  it('clips overlay lines and badges to the slice band, solo block, and hidden border caps', () => {
    const doc = cryptWithBorderCap();
    doc.nodes['room-b-shrine-trigger']!.t = [33.6, 5, 12.8];
    const base = {
      target: [30, 0, 12.8] as [number, number, number],
      playabilityOverlay: true,
      overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, grid: false },
      subSelect: 'whole' as const,
      pickedFaceTri: null,
      tool: 'select' as const,
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
    };
    const trigY = 5 + 0.08;
    const countAtY = (verts: Float32Array, y: number) => {
      let n = 0;
      for (let i = 0; i < verts.length; i += 7) if (Math.abs(verts[i + 1]! - y) < 1e-4) n++;
      return n;
    };
    const open = collectOverlayLineVerts(doc, { ...base, clip: buildOverlayClip({ walkMode: false, readability: createDefaultReadability(), soloParentBlockId: null }) });
    expect(countAtY(open, trigY)).toBe(8);
    const sliced: OverlayClip = { sliceY: 3, sliceMinY: -Infinity };
    expect(countAtY(collectOverlayLineVerts(doc, { ...base, clip: sliced }), trigY)).toBe(0);
    const soloA: OverlayClip = { sliceY: Infinity, sliceMinY: -Infinity, soloParentBlockId: 'room-a-entry' };
    expect(countAtY(collectOverlayLineVerts(doc, { ...base, clip: soloA }), trigY)).toBe(0);

    const vp = makeVp([30, 18, -10], [30, 0, 12.8]);
    const hud = (clip: OverlayClip | undefined, selectedNodeId: string | null = null) => {
      const fake = makeFakeCtx();
      drawViewportOverlayHud(fake.ctx, doc, null, vp, 800, 600, 1, { ...HUD_BASE, tool: 'select', selectedNodeId, clip });
      return fake;
    };
    expect(hud(undefined).texts.some((t) => t.startsWith('Trigger '))).toBe(false);
    expect(hud(sliced).texts.some((t) => t.startsWith('Trigger '))).toBe(false);
    // A selected trigger keeps its pill even when the slice would hide it.
    expect(hud(sliced, 'room-b-shrine-trigger').texts.some((t) => t.startsWith('Trigger '))).toBe(true);

    const hiddenClip = buildOverlayClip({
      walkMode: false,
      readability: createDefaultReadability(),
      soloParentBlockId: null,
      hiddenBlockIds: resolveHiddenBlockIds(doc, false),
    });
    expect(hiddenClip.hiddenBlockIds?.has('cell-9-b0000004')).toBe(true);
    expect(buildOverlayClip({ walkMode: true, readability: { ...createDefaultReadability(), sliceEnabled: true, sliceY: 1 }, soloParentBlockId: 'x' }))
      .toEqual({ sliceY: Infinity, sliceMinY: -Infinity, soloParentBlockId: null, hiddenBlockIds: undefined });
  });

  it('hides the idle trigger pill and shows the rust delta pill on hover or selection', () => {
    const doc = createTwoRoomCryptFixture();
    const vp = makeVp([30, 18, -10], [30, 0, 12.8]);
    const run = (opts: { selectedNodeId?: string | null; hoveredNodeId?: string | null }) => {
      const fake = makeFakeCtx();
      drawViewportOverlayHud(fake.ctx, doc, null, vp, 800, 600, 1, {
        ...HUD_BASE,
        overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, markers: false },
        tool: 'select',
        selectedNodeId: opts.selectedNodeId ?? null,
        hoveredNodeId: opts.hoveredNodeId ?? null,
      });
      return fake;
    };
    const idle = run({});
    expect(idle.texts.some((t) => t.includes('m2 -> 4.00 m2'))).toBe(false);
    const hovered = run({ hoveredNodeId: 'room-b-shrine-trigger' });
    expect(hovered.texts.some((t) => t.includes('m2 -> 4.00 m2'))).toBe(true);
    expect(hovered.strokes).toContain('#B5654A');
    const selected = run({ selectedNodeId: 'room-b-shrine-trigger' });
    expect(selected.texts.some((t) => t.includes('m2 -> 4.00 m2'))).toBe(true);
    expect(selected.strokes).toContain('#B5654A');
  });

  it('drops the spawn-to-trigger and spawn-to-exit ray fan', () => {
    const doc = createTwoRoomCryptFixture();
    const verts = collectOverlayLineVerts(doc, {
      target: [30, 0, 12.8],
      playabilityOverlay: true,
      overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, grid: false },
      subSelect: 'whole',
      pickedFaceTri: null,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
    });
    const spawn = doc.nodes['room-a-start']!;
    for (let i = 0; i < verts.length; i += 14) {
      const fromSpawn = verts[i] === spawn.t[0] && verts[i + 2] === spawn.t[2] && (verts[i + 1] === spawn.t[1] + 0.5 || verts[i + 1] === spawn.t[1] + 0.35);
      expect(fromSpawn).toBe(false);
    }
  });
});

describe('Wave P1.1: floor bookmarks', () => {
  it('reports every distinct stacked floor without a five-level cap', () => {
    const doc = createTwoRoomCryptFixture();
    const instances: SpatialMeshInstance[] = [];
    doc.rootOrder = [];
    for (let level = 0; level < 7; level++) {
      const id = `lvl-${level}`;
      const y = level * 6.4;
      doc.nodes[id] = { id, parentId: null, name: id, kind: 'block', t: [0, y, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] };
      doc.rootOrder.push(id);
      const positions = new Float32Array([0, y, 0, 0, y, 20, 20, y, 20, 20, y, 0]);
      instances.push({
        id: `${id}#0`,
        nodeId: id,
        parentBlockId: id,
        positions,
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        bounds: { min: [0, y, 0], max: [20, y, 20] },
      });
    }
    for (const k of Object.keys(doc.nodes)) if (!k.startsWith('lvl-')) delete doc.nodes[k];
    const bms = new SpatialWorld(instances).computeFloorBookmarks(doc);
    expect(bms.map((b) => b.floorY)).toEqual([0, 6.4, 12.8, 19.2, 25.6, 32, 38.4]);
    expect(bms.every((b) => Math.abs(b.sliceY - (b.floorY + 2.8)) < 0.05)).toBe(true);
  });
});
