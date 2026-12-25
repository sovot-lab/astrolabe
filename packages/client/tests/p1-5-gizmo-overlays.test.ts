// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, defaultStageAtmosphere, type DocNode, type StageAmbientZone, type StageEnvironment, type Vec3 } from '@astrolabe/core';
import { renderReadabilityBar } from '../src/studio/panels/readabilityBar.ts';
import { setViewportDrawerOpen } from '../src/studio/panels/stageBars.ts';
import {
  ARC_BAND,
  ARROW_VERTS,
  computeGroundMiter,
  computeMiter,
  DISC_SEGS,
  groundSide,
  LINE_FLOATS,
  MESH_FLOATS,
  MITER_MAX,
  packGizmoLines,
  packGizmoMesh,
  ribbonPeriod,
  ROUTE_BAND,
  screenRibbonLines,
  ViewportGizmoPass,
  type GizmoFlow,
  type GizmoRibbon,
  type GizmoScene,
  type GizmoView,
} from '../src/studio/render/gizmoPass.ts';
import { createOverlayDebugApi, EMPTY_OVERLAY_STATS, OverlayAnimLoop, shouldAnimateOverlays } from '../src/studio/render/overlayAnimLoop.ts';
import {
  ARC_DIM_ALPHA,
  ARC_LIT_ALPHA,
  buildOverlayGizmoScene,
  parabolicArcPoints,
  PATROL_LIFT_M,
  WIRE_STEEL,
  type OverlayGizmoOptions,
} from '../src/studio/render/overlayGeometry.ts';
import { DEFAULT_OVERLAY_FILTERS, WIRE_BRASS, WIRE_VERDIGRIS } from '../src/studio/render/overlayHud.ts';
import { createDefaultReadability } from '../src/studio/render/readability.ts';
import { createPanelHost } from './support/panelHost.ts';

const PROTO_DIR = path.resolve(import.meta.dirname, '../src/studio');

type Comp = DocNode['components'][number];

function makeNode(id: string, t: Vec3, components: unknown[]): DocNode {
  return { id, parentId: null, name: id, kind: 'prop' as DocNode['kind'], t, r: [0, 0, 0], s: [1, 1, 1], components: components as Comp[] };
}

function docWith(nodes: DocNode[]) {
  const doc = createBlankDungeonDocument({ title: 'P1.5 Probe' });
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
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

function ribbon(a: Vec3, b: Vec3, flow: GizmoFlow, over: Partial<GizmoRibbon> = {}): GizmoRibbon {
  const total = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  return { a, b, color: [1, 1, 1, 1], style: ROUTE_BAND, flow, chain: 0, s: 0, total, ...over };
}

function sameRgb(c: readonly number[], ref: readonly number[]): boolean {
  return Math.abs(c[0]! - ref[0]!) < 1e-6 && Math.abs(c[1]! - ref[1]!) < 1e-6 && Math.abs(c[2]! - ref[2]!) < 1e-6;
}

/** Tip positions (P.x) and along offsets (O.x) for each packed chevron. */
function arrowsOf(mesh: ReturnType<typeof packGizmoMesh>) {
  const out: Array<{ x: number; along: number[]; side: number[] }> = [];
  for (let i = 0; i < mesh.arrows; i++) {
    const base = (mesh.arrowAt + i * ARROW_VERTS) * MESH_FLOATS;
    const along: number[] = [], side: number[] = [];
    for (let v = 0; v < ARROW_VERTS; v++) {
      along.push(mesh.data[base + v * MESH_FLOATS + 6]!);
      side.push(mesh.data[base + v * MESH_FLOATS + 7]!);
    }
    out.push({ x: mesh.data[base]!, along, side });
  }
  return out;
}

describe('P1.5 gizmo packing', () => {
  it('packs six vertices per screen-width line and clamps sharp joins at MITER_MAX', () => {
    expect(MITER_MAX).toBe(2);
    const a: Vec3 = [0, 0, 0], b: Vec3 = [1, 0, 0];
    const square = packGizmoLines([
      { a, b, color: [1, 0, 0, 1], w: 3, prev: [0, 0, -1], next: [1, 0, 1] },
      { a: b, b: [2, 0, 0], color: [1, 0, 0, 1] },
      { a: [2, 0, 0], b: [3, 0, 0], color: [1, 0, 0, 1], w: 4 },
    ]);
    expect(square.count).toBe(18);
    expect(square.data.length).toBeGreaterThanOrEqual(18 * LINE_FLOATS);
    // 90 degree joins keep their neighbours for a miter.
    expect(Array.from(square.data.slice(14, 17))).toEqual([0, 0, -1]);
    expect(Array.from(square.data.slice(17, 20))).toEqual([1, 0, 1]);
    expect(square.data[12]).toBe(3);
    // A near reversal exceeds MITER_MAX and falls back to a square end.
    const sharp = packGizmoLines([{ a, b, color: [1, 1, 1, 1], prev: [2, 0, 0.1] }]);
    expect(Array.from(sharp.data.slice(14, 17))).toEqual([0, 0, 0]);

    const right = computeMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [1, 0, 1] });
    expect(right?.scale).toBeCloseTo(Math.SQRT2, 6);
    const limit = computeMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [1 + Math.cos((2 * Math.PI) / 3), 0, Math.sin((2 * Math.PI) / 3)] });
    expect(limit?.scale).toBeCloseTo(MITER_MAX, 6);
    const tooSharp = computeMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [1 + Math.cos((13 * Math.PI) / 18), 0, Math.sin((13 * Math.PI) / 18)] });
    expect(tooSharp).toBeNull();
    expect(computeMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [5, 0, 0], b: [6, 0, 0] })).toBeNull();
  });

  it('packs triangle meshes and ribbon bodies with miters, round caps, and clamped join widths', () => {
    const tris = packGizmoMesh([{ a: [0, 0, 0], b: [1, 0, 0], c: [0, 0, 1], color: [1, 1, 1, 0.14] }, { a: [0, 0, 0], b: [0, 1, 0], c: [0, 0, 1], color: [1, 1, 1, 0.1], n: [[1, 0, 0], [1, 0, 0], [1, 0, 0]] }], [], 0);
    expect(tris.count).toBe(6);
    expect(tris.arrows).toBe(0);
    expect(tris.data[5 * MESH_FLOATS + 14]).toBe(1);

    const H = ROUTE_BAND.width / 2;
    const bent = packGizmoMesh([], [ribbon([0, 0, 0], [2, 0, 0], 'once', { total: 4 }), ribbon([2, 0, 0], [2, 0, 2], 'once', { s: 2, total: 4 })], 0);
    expect(bent.arrowAt).toBe(12 + 2 * DISC_SEGS * 3);
    let maxSide = 0;
    for (let v = 0; v < 12; v++) maxSide = Math.max(maxSide, Math.abs(bent.data[v * MESH_FLOATS + 7]!));
    expect(maxSide).toBeCloseTo(H * Math.SQRT2, 6);
    expect(maxSide).toBeLessThanOrEqual(H * MITER_MAX + 1e-9);

    const hairpin = packGizmoMesh([], [ribbon([0, 0, 0], [2, 0, 0], 'once'), ribbon([2, 0, 0], [0.2, 0, 0.3], 'once')], 0);
    expect(hairpin.arrowAt).toBe(12 + 4 * DISC_SEGS * 3);

    // Separate chains never join even when endpoints touch.
    const split = packGizmoMesh([], [ribbon([0, 0, 0], [2, 0, 0], 'once', { chain: 1 }), ribbon([2, 0, 0], [2, 0, 2], 'once', { chain: 2 })], 0);
    expect(split.arrowAt).toBe(12 + 4 * DISC_SEGS * 3);
  });

  it('emits single-lane loop and once chevrons and dual-lane opposing pingpong chevrons', () => {
    const once = packGizmoMesh([], [ribbon([0, 0, 0], [5.0, 0, 0], 'once')], 0);
    const ping = packGizmoMesh([], [ribbon([0, 0, 0], [5.0, 0, 0], 'pingpong')], 0);
    expect(once.arrows).toBe(4);
    expect(ping.arrows).toBe(2 * once.arrows);
    expect(once.count).toBe(once.arrowAt + once.arrows * ARROW_VERTS);

    const onceArrows = arrowsOf(once);
    for (const a of onceArrows) {
      expect(Math.max(...a.along)).toBeLessThanOrEqual(1e-9);
      expect(a.side.reduce((s, v) => s + v, 0)).toBeCloseTo(0, 9);
    }
    const pingArrows = arrowsOf(ping);
    const forward = pingArrows.filter((a) => Math.max(...a.along) <= 1e-9);
    const backward = pingArrows.filter((a) => Math.min(...a.along) >= -1e-9);
    expect(forward.length).toBe(4);
    expect(backward.length).toBe(4);
    const laneCentre = (a: { side: number[] }) => a.side.reduce((s, v) => s + v, 0) / a.side.length;
    expect(laneCentre(forward[0]!)).toBeCloseTo(-ROUTE_BAND.width / 4, 6);
    expect(laneCentre(backward[0]!)).toBeCloseTo(ROUTE_BAND.width / 4, 6);

    const square: Vec3[] = [[0, 0, 0], [2.25, 0, 0], [2.25, 0, 2.25], [0, 0, 2.25]];
    const loopRibbons = square.map((p, i) => ribbon(p, square[(i + 1) % 4]!, 'loop', { s: i * 2.25, total: 9 }));
    const loop = packGizmoMesh([], loopRibbons, 0);
    expect(loop.arrowAt).toBe(4 * 6);
    expect(loop.arrows).toBeGreaterThanOrEqual(7);
    for (const a of arrowsOf(loop)) expect(Math.max(...a.along)).toBeLessThanOrEqual(1e-9);
    expect(ribbonPeriod({ style: ROUTE_BAND, flow: 'loop', total: 2 })).toBeCloseTo(1, 9);
    expect(ribbonPeriod({ style: ROUTE_BAND, flow: 'once', total: 2 })).toBe(ROUTE_BAND.spacing);
    expect(ribbonPeriod({ style: ARC_BAND, flow: 'once', total: 9 })).toBe(1.0);
  });

  it('computes horizontal ground frames, miter slopes, and screen-space arc splines', () => {
    expect(ROUTE_BAND.orientation).toBe('ground');
    expect(ARC_BAND.orientation).toBe('screen');
    expect(groundSide([0, 0, 0], [3, 4, 0])).toEqual([-0, 0, 1]);
    expect(groundSide([0, 0, 0], [0, 0, 5])).toEqual([-1, 0, 0]);
    expect(groundSide([1, 0, 2], [1, 5, 2])).toBeNull();

    const rightTurn = computeGroundMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [1, 0, 1] });
    expect(rightTurn?.side[1]).toBe(0);
    expect(rightTurn?.scale).toBeCloseTo(Math.SQRT2, 6);
    expect(rightTurn?.tanPrev).toBeCloseTo(-1, 6);
    expect(rightTurn?.tanNext).toBeCloseTo(1, 6);

    const leftTurn = computeGroundMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [1, 0, -1] });
    expect(leftTurn?.side[1]).toBe(0);
    expect(leftTurn?.scale).toBeCloseTo(Math.SQRT2, 6);
    expect(leftTurn?.tanPrev).toBeCloseTo(1, 6);
    expect(leftTurn?.tanNext).toBeCloseTo(-1, 6);

    const slopeOnly = computeGroundMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [2, 1, 0] });
    expect(slopeOnly?.scale).toBeCloseTo(1, 6);
    expect(slopeOnly?.tanPrev).toBeCloseTo(0, 6);
    expect(slopeOnly?.tanNext).toBeCloseTo(0, 6);

    expect(computeGroundMiter({ a: [0, 0, 0], b: [2, 0, 0] }, { a: [2, 0, 0], b: [0.2, 0, 0.3] })).toBeNull();
    expect(computeGroundMiter({ a: [0, 0, 0], b: [1, 0, 0] }, { a: [1, 0, 0], b: [1, 4, 0] })).toBeNull();

    // Ground mitered corner emits y = 0 lateral vectors, miter clip slopes, and overlapping corner chevrons.
    const corner = packGizmoMesh([], [ribbon([0, 0, 0], [2, 0, 0], 'once', { s: 0, total: 4 }), ribbon([2, 0, 0], [2, 0, 2], 'once', { s: 2, total: 4 })], 0);
    expect(corner.data[2 * MESH_FLOATS + 21]).toBeCloseTo(-Math.SQRT1_2, 6);
    expect(corner.data[2 * MESH_FLOATS + 22]).toBe(0);
    expect(corner.data[2 * MESH_FLOATS + 23]).toBeCloseTo(Math.SQRT1_2, 6);
    const arrowTanB0 = corner.data[corner.arrowAt * MESH_FLOATS + 25]!;
    expect(arrowTanB0).toBeCloseTo(-1, 6);
    expect(corner.arrows).toBeGreaterThanOrEqual(4);

    // Screen arcs emit mitered line splines and unclipped screen-space arrowheads with endpoint margins.
    const arcPts = parabolicArcPoints([0, 0, 0], [6, 0, 0], 6);
    let acc = 0;
    const total = arcPts.slice(0, -1).reduce((sum, p, idx) => sum + Math.hypot(arcPts[idx + 1]![0] - p[0], arcPts[idx + 1]![1] - p[1], arcPts[idx + 1]![2] - p[2]), 0);
    const arcRibbons: GizmoRibbon[] = arcPts.slice(0, -1).map((p, idx) => {
      const q = arcPts[idx + 1]!;
      const r: GizmoRibbon = { a: p, b: q, color: [0.8, 0.6, 0.3, 0.96], style: ARC_BAND, flow: 'once', chain: 7, s: acc, total };
      acc += Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
      return r;
    });
    const litLines = screenRibbonLines(arcRibbons);
    expect(litLines.length).toBe(6);
    expect(litLines[0]!.prev).toBeNull();
    expect(litLines[0]!.next).toEqual(arcPts[2]);
    expect(litLines[0]!.w).toBe(ARC_BAND.minPx);
    const dimLines = screenRibbonLines(arcRibbons.map((r) => ({ ...r, color: [0.8, 0.6, 0.3, 0.26] as const })));
    expect(dimLines[0]!.w).toBeCloseTo(Math.max(2.4, ARC_BAND.minPx * 0.72), 6);

    const arcMesh = packGizmoMesh([], arcRibbons, 0);
    expect(arcMesh.arrowAt).toBe(0);
    expect(arcMesh.arrows).toBeGreaterThan(0);
    for (let i = 0; i < arcMesh.arrows; i++) {
      const base = i * ARROW_VERTS * MESH_FLOATS;
      expect(Array.from(arcMesh.data.slice(base + 21, base + 24))).toEqual([0, 0, 0]);
      expect(arcMesh.data[base + 17]).toBe(-1e9);
      expect(arcMesh.data[base + 18]).toBe(1e9);
    }
  });

  it('advances chevrons deterministically with the time phase', () => {
    const r = [ribbon([0, 0, 0], [6, 0, 0], 'once')];
    const at0 = arrowsOf(packGizmoMesh([], r, 0)).map((a) => Number(a.x.toFixed(4)));
    const at05 = arrowsOf(packGizmoMesh([], r, 0.5)).map((a) => Number(a.x.toFixed(4)));
    const again = arrowsOf(packGizmoMesh([], r, 0.5)).map((a) => Number(a.x.toFixed(4)));
    expect(at0).toContain(1.25);
    expect(at05).toContain(1.625);
    expect(at05).not.toContain(1.25);
    expect(again).toEqual(at05);
    // One full period later the pattern repeats.
    const period = arrowsOf(packGizmoMesh([], r, ROUTE_BAND.spacing / ROUTE_BAND.speed)).map((a) => Number(a.x.toFixed(4)));
    expect(period).toEqual(at0);
  });
});

function stageEnv(zones: StageAmbientZone[]): StageEnvironment {
  return { ground: { mode: 'grid' }, liquids: [], atmosphere: { ...defaultStageAtmosphere('dungeon'), ambientZones: zones } } as StageEnvironment;
}

describe('P1.5 overlay gizmo scene', () => {
  const patrolLoop = makeNode('patrol-loop', [0, 0, 0], [{ kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0], [4, 0, 4]], loop: true, waitSec: 0, speed: 1 }]);
  const patrolOpen = makeNode('patrol-open', [10, 0, 0], [{ kind: 'waypointPath', points: [[10, 0, 0], [14, 0, 0]], loop: false, waitSec: 0, speed: 1 }]);

  it('draws patrol ribbons verdigris unselected and brass selected, lifted, with loop or pingpong flow', () => {
    const doc = docWith([patrolLoop, patrolOpen]);
    const scene = buildOverlayGizmoScene(doc, opts());
    expect(scene.hasAnimation).toBe(true);
    const loopR = scene.ribbons.filter((r) => r.a[0] <= 4);
    const openR = scene.ribbons.filter((r) => r.a[0] >= 10);
    expect(loopR.length).toBe(3);
    expect(loopR.every((r) => r.flow === 'loop' && r.style === ROUTE_BAND && sameRgb(r.color, WIRE_VERDIGRIS))).toBe(true);
    expect(openR.every((r) => r.flow === 'pingpong')).toBe(true);
    expect(scene.ribbons.every((r) => Math.abs(r.a[1] - PATROL_LIFT_M) < 1e-9 && Math.abs(r.b[1] - PATROL_LIFT_M) < 1e-9)).toBe(true);
    expect(new Set(loopR.map((r) => r.chain)).size).toBe(1);
    expect(loopR[0]!.total).toBeCloseTo(8 + Math.hypot(4, 4), 6);
    // Base rings and posts use bold 3.5px lines.
    expect(scene.lines.some((l) => l.w === 3.5 && Math.abs(l.b[1] - l.a[1] - 1.15) < 1e-9)).toBe(true);

    const sel = buildOverlayGizmoScene(doc, opts({ selectedNodeId: 'patrol-loop' }));
    expect(sel.ribbons.filter((r) => r.a[0] <= 4).every((r) => sameRgb(r.color, WIRE_BRASS))).toBe(true);
    expect(sel.ribbons.filter((r) => r.a[0] >= 10).every((r) => sameRgb(r.color, WIRE_VERDIGRIS))).toBe(true);

    // Terrain above the path lifts the ribbon over the ground.
    const hill = buildOverlayGizmoScene(doc, opts({ sampleLandHeight: (x) => (x > 1 && x < 3 ? 1 : -5) }));
    const overHill = hill.ribbons.filter((r) => r.a[0] > 1 && r.a[0] < 3 && Math.abs(r.a[2]) < 1e-9);
    expect(overHill.length).toBeGreaterThan(0);
    expect(overHill.every((r) => r.a[1] >= 1 + PATROL_LIFT_M - 1e-9)).toBe(true);

    expect(buildOverlayGizmoScene(doc, opts({ overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, patrols: false } })).ribbons.length).toBe(0);
    expect(buildOverlayGizmoScene(doc, opts({ walkMode: true })).ribbons.length).toBe(0);
    expect(buildOverlayGizmoScene(doc, opts({ clip: { sliceY: -1, sliceMinY: -Infinity } })).hasAnimation).toBe(false);
  });

  it('builds ground footprints for triggers, sounds, zones, and lights plus 3D shells when selected', () => {
    const trigger = makeNode('trig', [20, 0, 0], [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'message' } }]);
    const sound = makeNode('snd', [30, 0, 0], [{ kind: 'ambientSound', soundIndex: 3, radius: 6, volume: 1, loop: true }]);
    const light = makeNode('lamp', [40, 3, 0], [{ kind: 'light', radius: 8 }]);
    const doc = docWith([trigger, sound, light]);
    const zone: StageAmbientZone = { key: 'mist', shape: 'box', center: [60, 2, 0], halfExtents: [3, 2, 3], falloffMeters: 1 } as StageAmbientZone;
    const env = stageEnv([zone]);
    const near = (x: number) => (t: { a: Vec3 }) => Math.abs(t.a[0] - x) < 12;
    const flatAlpha = (scene: ReturnType<typeof buildOverlayGizmoScene>, x: number) =>
      new Set(scene.tris.filter((t) => !t.n && Math.abs(t.a[0] - x) < 7).map((t) => t.color[3]));
    const litCount = (scene: ReturnType<typeof buildOverlayGizmoScene>, x: number) => scene.tris.filter((t) => t.n && near(x)(t)).length;

    const idle = buildOverlayGizmoScene(doc, opts({ stageEnv: env }));
    expect(flatAlpha(idle, 20)).toEqual(new Set([0.14]));
    expect(flatAlpha(idle, 30)).toEqual(new Set([0.14]));
    expect(flatAlpha(idle, 60)).toEqual(new Set([0.12]));
    const idleLightTris = idle.tris.filter((t) => Math.abs(t.a[0] - 40) < 2);
    expect(idleLightTris.length).toBeGreaterThan(0);
    expect(idleLightTris.every((t) => t.n && t.color[3] === 0.36 && Math.hypot(t.a[0] - 40, t.a[1] - 3, t.a[2]) <= 0.22)).toBe(true);
    expect(idle.tris.some((t) => Math.abs(t.a[0] - 40) > 0.5 && Math.abs(t.a[0] - 40) < 9)).toBe(false);
    for (const x of [20, 30, 60]) expect(idle.tris.filter((t) => t.n && Math.abs(t.a[0] - x) < 7).length).toBe(0);
    expect(idle.lines.some((l) => l.w === 3.5 && Math.abs(l.a[0] - 20) <= 1.01 && Math.abs(l.a[1] - 0.08) < 1e-9)).toBe(true);

    const trigSel = buildOverlayGizmoScene(doc, opts({ selectedNodeId: 'trig' }));
    expect(trigSel.tris.filter((t) => t.n && near(20)(t)).every((t) => t.color[3] === 0.12)).toBe(true);
    expect(litCount(trigSel, 20)).toBe(12);

    const sndSel = buildOverlayGizmoScene(doc, opts({ selectedNodeId: 'snd' }));
    expect(flatAlpha(sndSel, 30)).toEqual(new Set([0.14, 0.1]));
    const dome = sndSel.tris.filter((t) => t.n && Math.abs(t.a[0] - 30) < 7);
    expect(dome.length).toBeGreaterThan(0);
    expect(dome.every((t) => t.color[3] === 0.09 && t.a[1] >= -1e-9)).toBe(true);

    const lampSel = buildOverlayGizmoScene(doc, opts({ selectedNodeId: 'lamp' }));
    const shell = lampSel.tris.filter((t) => t.n && Math.abs(t.a[0] - 40) <= 8.01);
    expect(shell.length).toBeGreaterThan(0);
    expect(shell.every((t) => t.color[3] === 0.08)).toBe(true);
    expect(lampSel.tris.some((t) => !t.n && t.color[3] === 0.1 && Math.abs(t.a[0] - 40) <= 8.01)).toBe(true);
    expect(lampSel.lines.some((l) => l.w === 3 && sameRgb(l.color, WIRE_BRASS) && Math.abs(Math.hypot(l.a[0] - 40, l.a[2]) - 8) < 1e-6)).toBe(true);

    const zoneActive = buildOverlayGizmoScene(doc, opts({ stageEnv: env, target: [60, 2, 0] }));
    const zoneShell = zoneActive.tris.filter((t) => t.n && Math.abs(t.a[0] - 60) <= 3.01);
    expect(zoneShell.length).toBe(12);
    expect(zoneShell.every((t) => t.color[3] === 0.1)).toBe(true);

    const filtered = buildOverlayGizmoScene(doc, opts({ stageEnv: env, overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, triggers: false, sounds: false } }));
    expect(filtered.tris.some((t) => Math.abs(t.a[0] - 20) < 2 || Math.abs(t.a[0] - 30) < 7)).toBe(false);
  });

  it('draws parabolic causal arcs that lift above the higher endpoint, dim when idle, and brighten when selected', () => {
    const lever = makeNode('lever', [0, 0, 0], [{ kind: 'actionLink', triggerFlag: 0, actionFlag: 0, axis: 0, duration: 1, magnitude: 1, targetNodeId: 'door' }]);
    const door = makeNode('door', [8, 2, 0], []);
    const script = makeNode('script', [0, 0, 8], [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'lever', actions: [{ type: 'unlock', targetNodeId: 'door' }] }]);
    const path = makeNode('route', [20, 0, 0], [{ kind: 'waypointPath', points: [[20, 0, 0], [24, 0, 0]], loop: false, waitSec: 0, speed: 1 }]);
    const guard = makeNode('guard', [25, 0, 3], [{ kind: 'encounter', enemyName: 'Guard', patrolPathId: 'route' }]);
    const npc = makeNode('npc', [19, 0, 3], [{ kind: 'flat', textureArchive: 1, textureRecord: 0, npcProfile: { name: 'Npc', lines: [], routeNodeId: 'route' } }]);
    const beat = makeNode('beat', [0, 0, -8], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Go', text: 'Go', targetNodeId: 'door' }]);
    const doc = docWith([lever, door, script, path, guard, npc, beat]);
    const noPatrols = { ...DEFAULT_OVERLAY_FILTERS, patrols: false };
    const arcs = (scene: ReturnType<typeof buildOverlayGizmoScene>) => {
      const byChain = new Map<number, GizmoRibbon[]>();
      for (const r of scene.ribbons) byChain.set(r.chain, [...(byChain.get(r.chain) ?? []), r]);
      return [...byChain.values()];
    };

    const idle = buildOverlayGizmoScene(doc, opts({ overlayFilters: noPatrols }));
    const idleArcs = arcs(idle);
    // actionLink, scriptRule source and action, encounter, npc route, and beat.
    expect(idleArcs.length).toBe(6);
    for (const chain of idleArcs) {
      expect(chain.length).toBe(14);
      expect(chain.every((r) => r.style === ARC_BAND && r.flow === 'once' && r.color[3] === ARC_DIM_ALPHA)).toBe(true);
      const a = chain[0]!.a, b = chain.at(-1)!.b;
      const top = Math.max(...chain.map((r) => r.a[1]));
      expect(top).toBeGreaterThanOrEqual(Math.max(a[1], b[1]) + 1.1 * 0.9);
    }
    const leverArc = idleArcs.find((c) => sameRgb(c[0]!.color, WIRE_BRASS) && c[0]!.a[2] === 0)!;
    expect(leverArc[0]!.a).toEqual([0, 0.85, 0]);
    expect(leverArc.at(-1)!.b).toEqual([8, 2.85, 0]);
    expect(idleArcs.filter((c) => sameRgb(c[0]!.color, WIRE_VERDIGRIS)).length).toBe(3);
    expect(idleArcs.filter((c) => sameRgb(c[0]!.color, WIRE_STEEL)).length).toBe(1);
    const guardArc = idleArcs.find((c) => c[0]!.a[0] === 25)!;
    expect(guardArc.at(-1)!.b[0]).toBe(24);

    const pts = parabolicArcPoints([0, 0, 0], [20, 4, 0]);
    expect(pts.length).toBe(15);
    const apex = 4 + Math.min(4.5, Math.max(1.1, Math.hypot(20, 4) * 0.28));
    const peak = Math.max(...pts.map((p) => p[1]));
    expect(peak).toBeLessThanOrEqual(apex + 1e-9);
    expect(peak).toBeGreaterThan(apex - 0.1);
    const flat = parabolicArcPoints([0, 0, 0], [2, 0, 0]);
    expect(flat[7]![1]).toBeCloseTo(1.1, 9);

    const sel = buildOverlayGizmoScene(doc, opts({ overlayFilters: noPatrols, selectedNodeId: 'door' }));
    const lit = arcs(sel).filter((c) => c[0]!.color[3] === ARC_LIT_ALPHA);
    expect(lit.length).toBe(3);

    expect(buildOverlayGizmoScene(doc, opts({ overlayFilters: { ...noPatrols, links: false } })).ribbons.length).toBe(0);
    expect(buildOverlayGizmoScene(doc, opts({ overlayFilters: noPatrols, playabilityOverlay: false })).ribbons.length).toBe(0);
    // Slicing below the door hides every arc that ends there.
    const sliced = arcs(buildOverlayGizmoScene(doc, opts({ overlayFilters: noPatrols, clip: { sliceY: 1, sliceMinY: -Infinity } })));
    expect(sliced.length).toBe(3);
    const solo = arcs(buildOverlayGizmoScene(doc, opts({ overlayFilters: noPatrols, clip: { sliceY: Infinity, sliceMinY: -Infinity, soloParentBlockId: 'lever' } })));
    expect(solo.length).toBe(0);
  });
});

function createMockGl() {
  const calls: Array<[string, unknown[]]> = [];
  const consts = new Map<string, number>();
  const special: Record<string, (...args: unknown[]) => unknown> = {
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getUniformLocation: (_p, name) => name,
    createVertexArray: () => ({ vao: true }),
    createBuffer: () => ({ buffer: true }),
    createProgram: () => ({ program: true }),
    createShader: () => ({ shader: true }),
  };
  const gl = new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => {
      if (typeof k !== 'string') return undefined;
      if (/^[A-Z_0-9]+$/.test(k)) {
        if (!consts.has(k)) consts.set(k, 1000 + consts.size);
        return consts.get(k);
      }
      return (...args: unknown[]) => {
        calls.push([k, args]);
        return special[k]?.(...args);
      };
    },
  }) as unknown as WebGL2RenderingContext;
  return { gl, calls };
}

describe('P1.5 ViewportGizmoPass depth passes', () => {
  const scene: GizmoScene = {
    lines: [{ a: [0, 0, 0], b: [1, 0, 0], color: [1, 1, 1, 1], w: 3 }],
    ribbons: [ribbon([0, 0, 0], [6, 0, 0], 'once')],
    tris: [{ a: [0, 0, 0], b: [1, 0, 0], c: [0, 0, 1], color: [1, 1, 1, 0.14] }],
  };
  const view = (occlusion: GizmoView['occlusion']): GizmoView => ({
    vp: new Float32Array(16),
    eye: [0, 5, -5],
    right: [1, 0, 0],
    up: [0, 1, 0],
    forward: [0, 0, 1],
    viewport: [800, 600],
    focal: 300 / Math.tan(Math.PI / 8),
    timeSec: 0,
    occlusion,
  });
  const depthSeq = (gl: WebGL2RenderingContext, calls: Array<[string, unknown[]]>) =>
    calls.filter(([k]) => k === 'depthFunc').map(([, a]) => (a[0] === gl.LESS ? 'LESS' : a[0] === gl.GEQUAL ? 'GEQUAL' : String(a[0])));
  const alphaSeq = (calls: Array<[string, unknown[]]>) => calls.filter(([k, a]) => k === 'uniform1f' && a[0] === 'uAlpha').map(([, a]) => a[1]);

  it('x-ray mode draws a LESS pass at alpha 1.0 then a GEQUAL pass at alpha 0.25 and restores GL state', () => {
    const { gl, calls } = createMockGl();
    const pass = new ViewportGizmoPass(gl);
    calls.length = 0;
    const res = pass.draw(scene, view('xray'));
    expect(res.passes).toBe(2);
    expect(res.drawCalls).toBe(4);
    expect(res.arrows).toBe(5);
    expect(depthSeq(gl, calls)).toEqual(['LESS', 'GEQUAL', 'LESS']);
    expect(alphaSeq(calls)).toEqual([1, 1, 0.25, 0.25]);
    const idx = (name: string, arg?: unknown) => calls.findIndex(([k, a]) => k === name && (arg === undefined || a[0] === arg));
    expect(idx('depthMask', false)).toBeLessThan(idx('drawArrays'));
    expect(calls.some(([k, a]) => k === 'disable' && a[0] === gl.CULL_FACE)).toBe(true);
    expect(calls.some(([k, a]) => k === 'blendFunc' && a[0] === gl.SRC_ALPHA && a[1] === gl.ONE_MINUS_SRC_ALPHA)).toBe(true);
    const tail = calls.slice(calls.map(([k]) => k).lastIndexOf('drawArrays') + 1).map(([k, a]) => `${k}:${String(a[0])}`);
    expect(tail).toEqual(expect.arrayContaining([`depthFunc:${gl.LESS}`, 'depthMask:true', `disable:${gl.BLEND}`, `enable:${gl.CULL_FACE}`]));
    const toEye = calls.filter(([k, a]) => k === 'uniform1f' && a[0] === 'uToEye').map(([, a]) => a[1]);
    expect(new Set(toEye)).toEqual(new Set([0.06]));
  });

  it('occlude mode draws only the LESS pass and still restores GL state', () => {
    const { gl, calls } = createMockGl();
    const pass = new ViewportGizmoPass(gl);
    calls.length = 0;
    const res = pass.draw(scene, view('occlude'));
    expect(res.passes).toBe(1);
    expect(depthSeq(gl, calls)).toEqual(['LESS', 'LESS']);
    expect(depthSeq(gl, calls)).not.toContain('GEQUAL');
    expect(alphaSeq(calls)).toEqual([1, 1]);
    const tail = calls.slice(calls.map(([k]) => k).lastIndexOf('drawArrays') + 1).map(([k, a]) => `${k}:${String(a[0])}`);
    expect(tail).toEqual(expect.arrayContaining([`depthFunc:${gl.LESS}`, 'depthMask:true', `disable:${gl.BLEND}`, `enable:${gl.CULL_FACE}`]));
  });

  it('binds uViewport on meshProg and routes ARC_BAND splines through lineProg', () => {
    const { gl, calls } = createMockGl();
    const pass = new ViewportGizmoPass(gl);
    calls.length = 0;
    const arcScene: GizmoScene = {
      lines: [],
      ribbons: [ribbon([0, 0, 0], [5, 0, 0], 'once', { style: ARC_BAND })],
      tris: [],
    };
    const res = pass.draw(arcScene, view('occlude'));
    expect(res.lineVerts).toBe(6);
    expect(res.arrows).toBeGreaterThan(0);
    expect(res.meshVerts).toBe(res.arrows * ARROW_VERTS);
    expect(res.drawCalls).toBe(2);
    const vpUploads = calls.filter(([k, a]) => k === 'uniform2f' && a[0] === 'uViewport');
    expect(vpUploads.length).toBe(2);
  });

  it('disposes every buffer, vertex array, and program once', () => {
    const { gl, calls } = createMockGl();
    const pass = new ViewportGizmoPass(gl);
    pass.dispose();
    pass.dispose();
    const count = (k: string) => calls.filter(([n]) => n === k).length;
    expect(count('deleteBuffer')).toBe(2);
    expect(count('deleteVertexArray')).toBe(2);
    expect(count('deleteProgram')).toBe(2);
    calls.length = 0;
    expect(pass.draw(scene, view('xray')).drawCalls).toBe(0);
    expect(calls.length).toBe(0);
  });
});

describe('P1.5 Occluded overlays toggle and texture popover width', () => {
  it('switches readability.overlayOcclusion from the overlay popover X-Ray and Hide buttons', () => {
    expect(createDefaultReadability().overlayOcclusion).toBe('xray');
    const { host } = createPanelHost();
    host.overlayPopoverOpen = true;
    setViewportDrawerOpen(true);
    const bar = document.createElement('div');
    renderReadabilityBar(host, bar);
    setViewportDrawerOpen(false);
    const pop = bar.querySelector('#overlay-filter-popover')!;
    expect(pop.textContent).toContain('Occluded');
    const xray = pop.querySelector('button[data-overlay-occlusion="xray"]') as HTMLButtonElement;
    const hide = pop.querySelector('button[data-overlay-occlusion="occlude"]') as HTMLButtonElement;
    expect(xray.textContent).toBe('X-Ray');
    expect(hide.textContent).toBe('Hide');
    expect(xray.classList.contains('active')).toBe(true);
    const render = host.renderer.render as unknown as ReturnType<typeof vi.fn>;
    render.mockClear?.();
    hide.click();
    expect(host.session.readability.overlayOcclusion).toBe('occlude');
    expect(hide.classList.contains('active')).toBe(true);
    expect(xray.classList.contains('active')).toBe(false);
    expect(render).toHaveBeenCalled();
    xray.click();
    expect(host.session.readability.overlayOcclusion).toBe('xray');
    expect(xray.getAttribute('aria-pressed')).toBe('true');
  });

  it('widens .tp-popover and keeps texture mode labels on one line', () => {
    const css = fs.readFileSync(path.join(PROTO_DIR, 'styles/topbar.css'), 'utf8');
    const block = (sel: string) => css.match(new RegExp(`\\n${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    const pop = block('.tp-popover');
    expect(pop).toContain('min-width: 336px;');
    expect(pop).toContain('width: max-content;');
    expect(pop).toContain('max-width: 390px;');
    const modes = block('.tp-modes button');
    expect(modes).toContain('flex: 1;');
    expect(modes).toContain('white-space: nowrap;');
  });
});

describe('P1.5 overlay animation loop', () => {
  function harness() {
    const frames: Array<(now: number) => void> = [];
    const cancelled: number[] = [];
    let hidden = false;
    const render = vi.fn();
    const loop = new OverlayAnimLoop({
      render,
      raf: (cb) => frames.push(cb),
      caf: (id) => cancelled.push(id),
      now: () => 4000,
      isHidden: () => hidden,
      events: null,
    });
    return { loop, frames, cancelled, render, setHidden: (h: boolean) => { hidden = h; } };
  }

  it('runs only for animated overlays outside Walk Mode and Patrol Preview', () => {
    const base = { walkMode: false, patrolPreview: false, hasAnimation: true, hidden: false, disposed: false, frozen: false };
    expect(shouldAnimateOverlays(base)).toBe(true);
    expect(shouldAnimateOverlays({ ...base, walkMode: true })).toBe(false);
    expect(shouldAnimateOverlays({ ...base, patrolPreview: true })).toBe(false);
    expect(shouldAnimateOverlays({ ...base, hasAnimation: false })).toBe(false);
    expect(shouldAnimateOverlays({ ...base, hidden: true })).toBe(false);
    expect(shouldAnimateOverlays({ ...base, disposed: true })).toBe(false);

    const { loop, frames, render } = harness();
    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: false });
    expect(loop.running).toBe(false);
    loop.sync({ walkMode: true, patrolPreview: false, hasAnimation: true });
    expect(loop.running).toBe(false);
    loop.sync({ walkMode: false, patrolPreview: true, hasAnimation: true });
    expect(loop.running).toBe(false);
    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: true });
    expect(loop.running).toBe(true);
    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: true });
    expect(frames.length).toBe(1);
    frames[0]!(16);
    expect(render).toHaveBeenCalledTimes(1);
    expect(loop.running).toBe(true);
    expect(frames.length).toBe(2);
    expect(loop.timeSec()).toBe(4);
  });

  it('pauses when inactive, hidden, frozen, or disposed', () => {
    const { loop, frames, cancelled, render, setHidden } = harness();
    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: true });
    expect(loop.running).toBe(true);
    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: false });
    expect(loop.running).toBe(false);
    expect(cancelled.length).toBe(1);

    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: true });
    setHidden(true);
    loop.sync();
    expect(loop.running).toBe(false);
    setHidden(false);
    loop.sync();
    expect(loop.running).toBe(true);

    loop.setTimeSecOverride(2.5);
    expect(loop.timeSec()).toBe(2.5);
    expect(loop.running).toBe(false);
    expect(render).toHaveBeenCalledTimes(1);
    loop.setTimeSecOverride(null);
    expect(loop.running).toBe(true);

    loop.dispose();
    expect(loop.running).toBe(false);
    const pending = frames.at(-1)!;
    render.mockClear();
    pending(32);
    expect(render).not.toHaveBeenCalled();
    loop.sync({ walkMode: false, patrolPreview: false, hasAnimation: true });
    expect(loop.running).toBe(false);
  });

  it('exposes setTimeSec and getStats through the overlay debug helper', () => {
    const { loop } = harness();
    const host = { overlayAnim: loop, overlayStats: { ...EMPTY_OVERLAY_STATS, ribbonCount: 3, hasAnimation: true } };
    const api = createOverlayDebugApi(host);
    api.setTimeSec(1.25);
    expect(loop.timeSecOverride).toBe(1.25);
    expect(api.getStats()).toEqual({ lineCount: 0, ribbonCount: 3, triCount: 0, arrowCount: 0, hasAnimation: true, occlusion: 'xray', timeSec: 0 });
    const main = fs.readFileSync(path.join(PROTO_DIR, 'main.ts'), 'utf8');
    expect(main).toContain('overlays: createOverlayDebugApi(shell.renderer)');
  });
});
