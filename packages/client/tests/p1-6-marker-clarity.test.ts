// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, type DocNode, type Vec3 } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import { renderReadabilityBar } from '../src/studio/panels/readabilityBar.ts';
import { setViewportDrawerOpen } from '../src/studio/panels/stageBars.ts';
import { drawBlueprintSocketsHud } from '../src/studio/render/blueprintGhost.ts';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';
import {
  classifyClassic199Record,
  createOcclusionTester,
  drawEditorMarkerBadges,
  OCCLUDED_BADGE_ALPHA,
} from '../src/studio/render/editorMarkers.ts';
import { AXIS_COLORS, drawTransformGizmo, layoutTransformGizmo } from '../src/studio/render/gizmoOverlay.ts';
import { getViewportThemePalette } from '../src/studio/render/markerThemes.ts';
import { buildOverlayGizmoScene, type OverlayGizmoOptions } from '../src/studio/render/overlayGeometry.ts';
import {
  DEFAULT_OVERLAY_FILTERS,
  drawViewportOverlayHud,
  lookAtLH,
  mulMat4,
  perspectiveLH,
  WIRE_BRASS,
  WIRE_RUST,
  WIRE_VERDIGRIS,
} from '../src/studio/render/overlayHud.ts';
import { createPanelHost } from './support/panelHost.ts';

type Comp = DocNode['components'][number];

function makeNode(id: string, kind: DocNode['kind'], t: Vec3, components: unknown[]): DocNode {
  return { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components: components as Comp[] };
}

function docWith(nodes: DocNode[]) {
  const doc = createBlankDungeonDocument({ title: 'P1.6 Probe' });
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}

function makeVp(eye: Vec3, target: Vec3): Float32Array {
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0]!, f[1]!, f[2]!);
  const forward: Vec3 = [f[0]! / fl, f[1]! / fl, f[2]! / fl];
  const rl = Math.hypot(forward[2], forward[0]) || 1;
  const right: Vec3 = [forward[2] / rl, 0, -forward[0] / rl];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return mulMat4(perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450), lookAtLH(eye, right, up, forward));
}

function fakeCtx() {
  const texts: string[] = [];
  const fills: string[] = [];
  const strokes: string[] = [];
  const alphas: number[] = [];
  const radii: number[] = [];
  let closedCount = 0;
  let globalAlpha = 1;
  const ctx = {
    canvas: { width: 800, height: 600 },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    get globalAlpha() { return globalAlpha; },
    set globalAlpha(v: number) { globalAlpha = v; },
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (t: string) => ({ width: t.length * 6 }),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(() => { closedCount++; }),
    arc: vi.fn(),
    quadraticCurveTo: vi.fn(),
    roundRect: vi.fn((_x: number, _y: number, _w: number, _h: number, r?: number) => {
      if (typeof r === 'number') radii.push(r);
    }),
    fill: vi.fn(function (this: { fillStyle: string }) {
      fills.push(this.fillStyle);
      alphas.push(globalAlpha);
    }),
    stroke: vi.fn(function (this: { strokeStyle: string }) {
      strokes.push(this.strokeStyle);
      alphas.push(globalAlpha);
    }),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    strokeText: vi.fn(),
    fillText: (t: string) => {
      texts.push(t);
      alphas.push(globalAlpha);
    },
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    texts,
    fills,
    strokes,
    alphas,
    radii,
    get closedCount() { return closedCount; },
  };
}

function opts(over: Partial<OverlayGizmoOptions> = {}): OverlayGizmoOptions {
  return {
    target: [0, 0, 0],
    playabilityOverlay: true,
    overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
    subSelect: 'whole',
    pickedFaceTri: null,
    tool: 'select',
    ghostPreview: null,
    walkMode: false,
    selectedNodeId: null,
    ...over,
  };
}

function sameRgb(c: readonly number[], ref: readonly number[]): boolean {
  return Math.abs(c[0]! - ref[0]!) < 1e-4 && Math.abs(c[1]! - ref[1]!) < 1e-4 && Math.abs(c[2]! - ref[2]!) < 1e-4;
}

describe('P1.6 chunkBatcher and SpatialWorld marker cleanup', () => {
  it('removes legacy trigger boxes, tags editor billboards, and adds script/sound pick proxies', () => {
    const doc = docWith([
      makeNode('trig', 'trigger', [0, 0, 0], [{ kind: 'trigger', shape: 'box', halfExtents: [2, 1.5, 1.2], radius: 2, action: { kind: 'message' } }]),
      makeNode('spawn', 'spawn', [2, 0, 0], [{ kind: 'spawn', isStartingSpawn: true, tag: 's' }]),
      makeNode('exit', 'exit', [4, 0, 0], [{ kind: 'exit', label: 'e' }]),
      makeNode('lamp', 'light', [6, 2, 0], [{ kind: 'light', radius: 8 }]),
      makeNode('beat', 'scenario', [8, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'T', text: 'T' }]),
      makeNode('flat199', 'flat', [10, 0, 0], [{ kind: 'flat', textureArchive: 199, textureRecord: 18 }]),
      makeNode('flatReal', 'flat', [12, 0, 0], [{ kind: 'flat', textureArchive: 399, textureRecord: 15 }]),
      makeNode('script', 'script', [14, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'spawn', actions: [] }]),
      makeNode('snd', 'sound', [16, 0, 0], [{ kind: 'ambientSound', soundIndex: 7, radius: 5, volume: 1, loop: true }]),
    ]);
    const scene = collectSceneGeometry(doc, () => null, 'bunnyfall');

    expect(scene.staticChunks.length).toBe(0);
    expect(scene.dynamicParts.length).toBe(0);
    const trigProxy = scene.spatialInstances.find((s) => s.nodeId === 'trig');
    expect(trigProxy?.editorOnly).toBe(true);

    const scriptProxy = scene.spatialInstances.find((s) => s.nodeId === 'script');
    expect(scriptProxy?.editorOnly).toBe(true);
    expect(scriptProxy?.isBillboard).toBe(true);
    const soundProxy = scene.spatialInstances.find((s) => s.nodeId === 'snd');
    expect(soundProxy?.editorOnly).toBe(true);
    expect(soundProxy?.isBillboard).toBe(true);

    const isMarker = (id: string) => scene.billboardGroups.some((g) => g.isEditorMarker && g.items.some((it) => it.nodeId === id));
    expect(isMarker('spawn')).toBe(true);
    expect(isMarker('exit')).toBe(true);
    expect(isMarker('lamp')).toBe(true);
    expect(isMarker('beat')).toBe(true);
    expect(isMarker('flat199')).toBe(true);
    expect(isMarker('flatReal')).toBe(false);

    const world = new SpatialWorld(scene.spatialInstances);
    const tb = world.nodeBounds('trig');
    expect(tb).not.toBeNull();
    expect(tb!.max[0] - tb!.min[0]).toBeCloseTo(4, 5);
    const occludedByProxy = createOcclusionTester([0, 0.1, -10], world);
    expect(occludedByProxy([0, 0.1, 10])).toBe(false);
  });

  it('ignores editorOnly pick proxies when raycasting with excludeEditorOnly', () => {
    const doc = docWith([
      makeNode('wall', 'prim', [0, 0, 0], [{ kind: 'prim', shape: 'box', size: [4, 4, 0.5], textureArchive: 323, textureRecord: 2 }]),
      makeNode('trig', 'trigger', [0, 0, -4], [{ kind: 'trigger', shape: 'box', halfExtents: [2, 2, 2], radius: 2, action: { kind: 'message' } }]),
    ]);
    const scene = collectSceneGeometry(doc, () => null, 'bunnyfall');
    const world = new SpatialWorld(scene.spatialInstances);
    const hitWithProxy = world.raycast([0, 0.05, -10], [0, 0, 1], { includeShell: true, includeBillboards: false });
    expect(hitWithProxy?.nodeId).toBe('trig');
    const hitSolid = world.raycast([0, 0.05, -10], [0, 0, 1], { includeShell: true, includeBillboards: false, excludeEditorOnly: true });
    expect(hitSolid?.nodeId).toBe('wall');
    const occludes = createOcclusionTester([0, 1.5, -10], world);
    expect(occludes([0, 1.5, 5])).toBe(true);
    expect(occludes([0, 1.5, -2])).toBe(false);
  });
});

describe('P1.6 Direction 1 3D markers, trigger inner outline, and bounds-fitted selection', () => {
  it('emits ground pads, lines-only light/script anchors, trigger quantize outline, and removes cyan tones', () => {
    const doc = docWith([
      makeNode('spawn', 'spawn', [0, 0, 0], [{ kind: 'spawn', isStartingSpawn: true, tag: 's' }]),
      makeNode('exit', 'exit', [4, 0, 0], [{ kind: 'exit', label: 'e' }]),
      makeNode('lamp', 'light', [8, 2, 0], [{ kind: 'light', radius: 6 }]),
      makeNode('script', 'script', [12, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'spawn', actions: [] }]),
      makeNode('trigBad', 'trigger', [16, 0, 0], [{ kind: 'trigger', shape: 'box', halfExtents: [2, 1.5, 1.2], radius: 2, action: { kind: 'message' } }]),
      makeNode('trigOk', 'trigger', [24, 0, 0], [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'message' } }]),
      makeNode('sock', 'pin', [28, 0, 0], [{ kind: 'doorSocket', edge: 'E', slot: 0 }]),
      makeNode('prop', 'prim', [32, 0, 0], [{ kind: 'prim', shape: 'box', size: [2, 2, 2], textureArchive: 323, textureRecord: 2 }]),
      makeNode('patrol', 'waypoint', [40, 0, 0], [{ kind: 'waypointPath', points: [[40, 0, 0], [44, 0, 0]], loop: false, waitSec: 0, speed: 1 }]),
    ]);
    const scene = buildOverlayGizmoScene(doc, opts({
      tool: 'place',
      ghostPreview: { pos: [36, 0, 0], label: 'Box' },
      slotInfo: { entrancePos: [0, 0, 20], spawnPos: [0, 0, 14], halfExtentM: 10, surfaceY: 0, label: 'Slot' },
    }));

    const heraldic = getViewportThemePalette('heraldic');
    expect(scene.lines.some((l) => sameRgb(l.color, heraldic.markers.spawn.rgb) && Math.hypot(l.a[0], l.a[2]) > 0.55 && Math.hypot(l.a[0], l.a[2]) < 0.7)).toBe(true);
    expect(scene.lines.some((l) => sameRgb(l.color, heraldic.markers.exit.rgb) && Math.abs(l.a[0] - 4) <= 0.65 && Math.abs(l.b[1] - l.a[1] - 1.32) < 1e-6)).toBe(true);
    // Light emits crosshair plus compact 0.15 m inner core orb when idle.
    expect(scene.tris.some((t) => Math.abs(t.a[0] - 8) < 0.25 && Math.abs(t.a[1] - 2) < 0.25 && t.color[3] === 0.36)).toBe(true);
    expect(scene.lines.some((l) => Math.abs(l.a[0] - 8) < 0.3 && Math.abs(l.a[1] - 2) < 0.3)).toBe(true);
    // Script emits 3D diamond outline plus lit crystal octahedron at y + 0.85.
    expect(scene.lines.some((l) => Math.abs(l.a[0] - 12) < 0.3 && Math.abs(l.a[1] - 1.07) < 1e-4)).toBe(true);
    expect(scene.tris.some((t) => t.n && Math.abs(t.a[0] - 12) < 0.3 && t.color[3] === 0.30)).toBe(true);
    // Non-4.00 m2 box trigger draws inner 2 x 2 m rust outline; 4.00 m2 trigger does not.
    expect(scene.lines.some((l) => sameRgb(l.color, WIRE_RUST) && Math.abs(l.a[0] - 15) < 1e-5 && Math.abs(l.b[0] - 17) < 1e-5)).toBe(true);
    expect(scene.lines.some((l) => sameRgb(l.color, WIRE_RUST) && Math.abs(l.a[0] - 23) < 1e-5)).toBe(false);
    // Zero legacy neon cyanWIRE_TEAL / WIRE_SLOT colors anywhere in lines or tris.
    for (const l of scene.lines) {
      expect(sameRgb(l.color, [0.44, 0.92, 0.86])).toBe(false);
      expect(sameRgb(l.color, [0.36, 0.92, 0.96])).toBe(false);
    }

    // Bounds-fitted brass selection frame for prop, skipped for patrol route.
    const propSel = buildOverlayGizmoScene(doc, opts({
      selectedNodeId: 'prop',
      selectedNodeBounds: { min: [31, 0, -1], max: [33, 2, 1] },
    }));
    expect(propSel.lines.some((l) => sameRgb(l.color, WIRE_BRASS) && Math.abs(l.a[0] - 30.84) < 1e-4 && Math.abs(l.b[0] - 33.16) < 1e-4)).toBe(true);

    const patrolSel = buildOverlayGizmoScene(doc, opts({
      selectedNodeId: 'patrol',
      selectedNodeBounds: { min: [39, 0, -1], max: [45, 2, 1] },
    }));
    expect(patrolSel.tris.some((t) => Math.abs(t.a[0] - 40) < 2 && t.color[3] === 0.08)).toBe(false);
  });
});

describe('P1.6 editor marker badges, wall occlusion, classic199 toggle, gizmo, and blueprint chrome', () => {
  it('classifies classic 199.* records and respects the classic199 toggle', () => {
    expect(classifyClassic199Record(10).kind).toBe('spawn');
    expect(classifyClassic199Record(8).kind).toBe('exit');
    expect(classifyClassic199Record(11).kind).toBe('scenario');
    expect(classifyClassic199Record(16).kind).toBe('monster');
    expect(classifyClassic199Record(18).kind).toBe('questItem');
    expect(classifyClassic199Record(19).kind).toBe('treasure');
    expect(classifyClassic199Record(99).label).toBe('199.99');

    const doc = docWith([
      makeNode('spawn', 'spawn', [-4, 0, 0], [{ kind: 'spawn', isStartingSpawn: true, tag: 's' }]),
      makeNode('exit', 'exit', [-1, 0, 0], [{ kind: 'exit', label: 'e' }]),
      makeNode('lamp', 'light', [1, 1.5, 0], [{ kind: 'light', radius: 6 }]),
      makeNode('beat', 'scenario', [3, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 2, title: 'T', text: 'T' }]),
      makeNode('script', 'script', [5, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'spawn', actions: [] }]),
      makeNode('flat199', 'flat', [7, 0, 0], [{ kind: 'flat', textureArchive: 199, textureRecord: 16 }]),
    ]);
    const vp = makeVp([1, 4, -14], [1, 0.5, 0]);

    const d1 = fakeCtx();
    drawEditorMarkerBadges(d1.ctx, doc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null,
    });
    expect(d1.texts).toEqual(expect.arrayContaining(['Spawn', 'Exit', '#2']));
    expect(d1.closedCount).toBeGreaterThanOrEqual(6);
    expect(d1.strokes.length).toBeGreaterThanOrEqual(12);

    const c199 = fakeCtx();
    drawEditorMarkerBadges(c199.ctx, doc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: true, occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null,
    });
    expect(c199.texts).toEqual([]);
    // Script badge still renders in Earthy Heraldic violet when classic199 is on since scripts have no 199.* billboard.
    expect(c199.strokes.some((s) => s === '#9B76B3')).toBe(true);
  });

  it('dims occluded waypoint handles in X-Ray mode and hides them from hits in Hide mode', () => {
    const doc = docWith([
      makeNode('patrol', 'waypoint', [0, 0, 0], [{ kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: false, waitSec: 0, speed: 1 }]),
    ]);
    const vp = makeVp([2, 4, -12], [2, 0.5, 0]);
    const isOccluded = (p: Vec3) => p[0] > 2;

    const xray = fakeCtx();
    const xrayRes = drawViewportOverlayHud(xray.ctx, doc, null, vp, 800, 600, 1, {
      playabilityOverlay: true, overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
      tool: 'select', ghostPreview: null, walkMode: false, selectedNodeId: null,
      hoveredAxis: null, draggingAxis: null, occlusion: 'xray', isOccluded,
    });
    expect(xrayRes.waypointHits.length).toBe(2);
    expect(xray.alphas).toContain(OCCLUDED_BADGE_ALPHA);

    const hide = fakeCtx();
    const hideRes = drawViewportOverlayHud(hide.ctx, doc, null, vp, 800, 600, 1, {
      playabilityOverlay: true, overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
      tool: 'select', ghostPreview: null, walkMode: false, selectedNodeId: null,
      hoveredAxis: null, draggingAxis: null, occlusion: 'occlude', isOccluded,
    });
    expect(hideRes.waypointHits.length).toBe(1);
    expect(hideRes.waypointHits[0]!.pointIndex).toBe(0);
  });

  it('exposes the Classic 199 Flats checkbox defaulting off in the overlay popover', () => {
    expect(DEFAULT_OVERLAY_FILTERS.classic199).toBe(false);
    const { host } = createPanelHost();
    host.overlayPopoverOpen = true;
    setViewportDrawerOpen(true);
    const bar = document.createElement('div');
    renderReadabilityBar(host, bar);
    setViewportDrawerOpen(false);
    const cb = bar.querySelector('input[data-overlay-filter="classic199"]') as HTMLInputElement;
    expect(cb.parentElement?.textContent).toBe('Classic 199 Flats');
    expect(cb.checked).toBe(false);
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    expect(host.session.readability.overlayFilters.classic199).toBe(true);
  });

  it('renders Direction 1 Move arrowheads and 2px blueprint socket/status chrome', () => {
    expect(AXIS_COLORS).toEqual({ x: '#C96856', y: '#6E9C86', z: '#6F92B8' });
    const node = makeNode('prop', 'prim', [0, 0, 0], []);
    const vp = makeVp([0, 4, -10], [0, 0.7, 0]);
    const layout = layoutTransformGizmo(node, 'move', vp, 800, 600, (48 * Math.PI) / 180)!;
    const gCtx = fakeCtx();
    const hits = drawTransformGizmo(gCtx.ctx, layout, 'x', null);
    expect(hits.length).toBe(3);
    expect(gCtx.closedCount).toBe(3);
    expect(gCtx.texts).toContain('X');

    const bCtx = fakeCtx();
    drawBlueprintSocketsHud(bCtx.ctx, vp, 800, 600, [
      { socketId: 's1', nodeId: 'prop', modelId: 1, kit: 'crypt', socketIndex: 0, worldPos: [0, 0, 0], facing: 'N', floorY: 0 },
    ], 's1', {
      modelId: 1, label: 'Hall', t: [0, 0, 0], rDeg: [0, 0, 0], valid: true, collides: false,
      worldBounds: { min: [-1, 0, -1], max: [1, 2, 1] }, outgoingSockets: [],
    });
    expect(bCtx.fills).toContain('#C89B54');
    expect(bCtx.radii).toContain(2);
    expect(bCtx.strokes).toContain('#6E9C86');
  });
});
