import {
  applyMat3,
  buildPrimMesh,
  EDGE_DIR,
  listAllNodes,
  METRES_PER_UNIT,
  nodeRotationMat3,
  type AstrolabeDocument,
  type DocNode,
  type StageAmbientZone,
  type StageEnvironment,
  type Vec3,
} from '@astrolabe/core';
import { isClassicTeleportAction, sampleRoadSpline } from '@astrolabe/spatial';
import { computeActionTargetOffset, computeActionTargetRotationRad, isRotateActionFlag } from '@astrolabe/simulation';
import type { SculptBrushState, SubSelectMode, ToolMode } from '../viewport/types.ts';
import { classifyClassic199Record } from './editorMarkers.ts';
import { getViewportThemePalette, type MarkerPalette, type ViewportThemePalette } from './markerThemes.ts';
import {
  ARC_BAND,
  ROUTE_BAND,
  type GizmoBandStyle,
  type GizmoFlow,
  type GizmoLine,
  type GizmoRGBA,
  type GizmoRibbon,
  type GizmoScene,
  type GizmoTri,
} from './gizmoPass.ts';
import { createOverlayNodeFilter, yInOverlayClip, zoneInOverlayClip, type OverlayClip } from './overlayClip.ts';
import {
  DEFAULT_OVERLAY_FILTERS,
  resolveAmbientZoneTint,
  sculptBrushTint,
  WIRE_BRASS,
  WIRE_RUST,
  WIRE_VERDIGRIS,
  type OverlayFilters,
} from './overlayHud.ts';
import type { EditableBoundsOverlayInfo, OverworldSlotOverlayInfo } from './overworldTerrain.ts';

type RGB = readonly [number, number, number];
type HeightSampler = (worldX: number, worldZ: number) => number | null;

export const WIRE_STEEL: RGB = [0x9a / 255, 0xa8 / 255, 0xb4 / 255]; // #9AA8B4

export const PATROL_LIFT_M = 0.12;
export const WAYPOINT_RING_M = 0.45;
export const WAYPOINT_POST_M = 1.15;
export const ARC_SEGMENTS = 14;
export const ARC_DIM_ALPHA = 0.26;
export const ARC_LIT_ALPHA = 0.96;
const W_BOLD = 3.5;
const W_LINE = 3;
const W_FINE = 2;
const RING_SEGS = 32;
const MAX_TERRAIN_STEP_M = 2;
const MAX_RING_RADIUS_M = 60;

export interface OverlayGizmoScene extends GizmoScene {
  lines: GizmoLine[];
  ribbons: GizmoRibbon[];
  tris: GizmoTri[];
  /** True when moving chevrons are visible, so the animation loop should run. */
  hasAnimation: boolean;
}

export interface OverlayGizmoOptions {
  target: Vec3;
  clip?: OverlayClip;
  playabilityOverlay: boolean;
  overlayFilters?: OverlayFilters;
  markerPalette?: MarkerPalette;
  highContrast?: boolean;
  subSelect: SubSelectMode;
  selectedFaceIndex?: number;
  pickedFaceTri: [Vec3, Vec3, Vec3] | null;
  tool: ToolMode;
  ghostPreview: { pos: Vec3; label: string } | null;
  walkMode: boolean;
  selectedNodeId: string | null;
  hoveredNodeId?: string | null;
  selectedNodeIds?: ReadonlySet<string>;
  selectedNodeBounds?: { min: Vec3; max: Vec3 } | null;
  recentAgentNodeIds?: ReadonlySet<string>;
  slotInfo?: OverworldSlotOverlayInfo | null;
  editableBounds?: EditableBoundsOverlayInfo | null;
  stageEnv?: StageEnvironment | null;
  sculptBrush?: SculptBrushState | null;
  sculptHoverPos?: Vec3 | null;
  sampleLandHeight?: HeightSampler;
  /** Extra segments in the 1px line vertex format (`x y z r g b a` per vertex), drawn as 3px quads. */
  extraLineVerts?: ArrayLike<number>;
}

const rgba = (c: RGB, a: number): GizmoRGBA => [c[0], c[1], c[2], a];

class SceneBuilder {
  readonly lines: GizmoLine[] = [];
  readonly ribbons: GizmoRibbon[] = [];
  readonly tris: GizmoTri[] = [];
  private chain = 0;

  line(a: Vec3, b: Vec3, color: GizmoRGBA, w = W_LINE): void {
    this.lines.push({ a, b, color, w });
  }

  /** Mitered polyline; closed loops join the last point back to the first. */
  polyline(pts: readonly Vec3[], color: GizmoRGBA, w = W_LINE, closed = false): void {
    const n = pts.length;
    if (n < 2) return;
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!;
      const prev = i > 0 ? pts[i - 1]! : closed ? pts[n - 1]! : null;
      const next = i + 2 < n ? pts[i + 2]! : closed ? pts[(i + 2) % n]! : null;
      this.lines.push({ a, b, color, w, prev, next });
    }
  }

  ring(cx: number, y: number, cz: number, r: number, color: GizmoRGBA, w = W_BOLD, sampleY?: (x: number, z: number) => number): void {
    this.polyline(ringPoints(cx, y, cz, r, sampleY), color, w, true);
  }

  rect(x0: number, z0: number, x1: number, z1: number, y: number, color: GizmoRGBA, w = W_BOLD): void {
    this.polyline([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], color, w, true);
  }

  tri(a: Vec3, b: Vec3, c: Vec3, color: GizmoRGBA, n?: readonly [Vec3, Vec3, Vec3]): void {
    this.tris.push(n ? { a, b, c, color, n } : { a, b, c, color });
  }

  /** Flat unlit ground disc as a triangle fan; `sampleY` makes it follow terrain. */
  disc(cx: number, y: number, cz: number, r: number, color: GizmoRGBA, sampleY?: (x: number, z: number) => number): void {
    const rim = ringPoints(cx, y, cz, r, sampleY);
    const centre: Vec3 = [cx, sampleY ? sampleY(cx, cz) : y, cz];
    for (let i = 0; i < rim.length; i++) this.tri(centre, rim[i]!, rim[(i + 1) % rim.length]!, color);
  }

  quad(x0: number, z0: number, x1: number, z1: number, y: number, color: GizmoRGBA): void {
    this.tri([x0, y, z0], [x1, y, z0], [x1, y, z1], color);
    this.tri([x0, y, z0], [x1, y, z1], [x0, y, z1], color);
  }

  /** Lit translucent box shell with face normals. */
  boxShell(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, color: GizmoRGBA): void {
    const x = [cx - hx, cx + hx], y = [cy - hy, cy + hy], z = [cz - hz, cz + hz];
    const corner = (i: number, j: number, k: number): Vec3 => [x[i]!, y[j]!, z[k]!];
    const faces: Array<[Vec3, Vec3, Vec3, Vec3, Vec3]> = [
      [corner(0, 0, 0), corner(0, 1, 0), corner(0, 1, 1), corner(0, 0, 1), [-1, 0, 0]],
      [corner(1, 0, 0), corner(1, 0, 1), corner(1, 1, 1), corner(1, 1, 0), [1, 0, 0]],
      [corner(0, 0, 0), corner(0, 0, 1), corner(1, 0, 1), corner(1, 0, 0), [0, -1, 0]],
      [corner(0, 1, 0), corner(1, 1, 0), corner(1, 1, 1), corner(0, 1, 1), [0, 1, 0]],
      [corner(0, 0, 0), corner(1, 0, 0), corner(1, 1, 0), corner(0, 1, 0), [0, 0, -1]],
      [corner(0, 0, 1), corner(0, 1, 1), corner(1, 1, 1), corner(1, 0, 1), [0, 0, 1]],
    ];
    for (const [a, b, c, d, n] of faces) {
      this.tri(a, b, c, color, [n, n, n]);
      this.tri(a, c, d, color, [n, n, n]);
    }
  }

  /** Lit translucent sphere shell, or the upper hemisphere when `dome` is set. */
  sphereShell(cx: number, cy: number, cz: number, r: number, color: GizmoRGBA, dome = false, lon = 24, lat = dome ? 6 : 12): void {
    const vtx = (i: number, j: number): [Vec3, Vec3] => {
      const theta = dome ? (j / lat) * (Math.PI / 2) : (j / lat) * Math.PI - Math.PI / 2;
      const phi = (i / lon) * Math.PI * 2;
      const n: Vec3 = [Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)];
      return [[cx + n[0] * r, cy + n[1] * r, cz + n[2] * r], n];
    };
    for (let j = 0; j < lat; j++) {
      for (let i = 0; i < lon; i++) {
        const [p00, n00] = vtx(i, j), [p10, n10] = vtx(i + 1, j), [p01, n01] = vtx(i, j + 1), [p11, n11] = vtx(i + 1, j + 1);
        this.tri(p00, p10, p11, color, [n00, n10, n11]);
        this.tri(p00, p11, p01, color, [n00, n11, n01]);
      }
    }
  }

  /** Lit translucent 3D octahedron crystal with outward face normals. */
  octahedronShell(cx: number, cy: number, cz: number, r: number, color: GizmoRGBA): void {
    const s = 1 / Math.sqrt(3);
    const top: Vec3 = [cx, cy + r, cz], bot: Vec3 = [cx, cy - r, cz];
    const eq: Vec3[] = [[cx - r, cy, cz], [cx, cy, cz - r], [cx + r, cy, cz], [cx, cy, cz + r]];
    const topN: Vec3[] = [[-s, s, -s], [s, s, -s], [s, s, s], [-s, s, s]];
    const botN: Vec3[] = [[-s, -s, -s], [s, -s, -s], [s, -s, s], [-s, -s, s]];
    for (let i = 0; i < 4; i++) {
      const a = eq[i]!, b = eq[(i + 1) % 4]!;
      const tn = topN[i]!, bn = botN[i]!;
      this.tri(top, a, b, color, [tn, tn, tn]);
      this.tri(bot, b, a, color, [bn, bn, bn]);
    }
  }

  /** Starts a new ribbon chain so joins never bridge separate paths. */
  ribbonChain(pts: readonly Vec3[], color: GizmoRGBA, style: GizmoBandStyle, flow: GizmoFlow, closed = false): void {
    const n = pts.length;
    if (n < 2) return;
    const segs = closed ? n : n - 1;
    let total = 0;
    for (let i = 0; i < segs; i++) total += dist(pts[i]!, pts[(i + 1) % n]!);
    if (total < 1e-4) return;
    const chain = this.chain++;
    let s = 0;
    for (let i = 0; i < segs; i++) {
      const a = pts[i]!, b = pts[(i + 1) % n]!, len = dist(a, b);
      if (len > 1e-6) this.ribbons.push({ a, b, color, style, flow, chain, s, total });
      s += len;
    }
  }

  build(): OverlayGizmoScene {
    return { lines: this.lines, ribbons: this.ribbons, tris: this.tris, hasAnimation: this.ribbons.length > 0 };
  }
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

function ringPoints(cx: number, y: number, cz: number, r: number, sampleY?: (x: number, z: number) => number, segs = RING_SEGS): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    out.push([x, sampleY ? sampleY(x, z) : y, z]);
  }
  return out;
}

/** Quadratic Bezier arc whose apex sits `min(4.5, max(1.1, dist * 0.28))` metres above the higher endpoint. */
export function parabolicArcPoints(a: Vec3, b: Vec3, segments = ARC_SEGMENTS): Vec3[] {
  const d = dist(a, b);
  const apexY = Math.max(a[1], b[1]) + Math.min(4.5, Math.max(1.1, d * 0.28));
  // Control height whose curve maximum is exactly `apexY`: solves (ya * yb - c^2) / (ya - 2c + yb) = apexY.
  const c: Vec3 = [(a[0] + b[0]) * 0.5, apexY + Math.sqrt((apexY - a[1]) * (apexY - b[1])), (a[2] + b[2]) * 0.5];
  const out: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments, u = 1 - t;
    out.push([
      u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
      u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
      u * u * a[2] + 2 * u * t * c[2] + t * t * b[2],
    ]);
  }
  return out;
}

/** Lifts a point above terrain when the land rises over it. */
function liftAboveLand(p: Vec3, lift: number, sample?: HeightSampler): Vec3 {
  const h = sample?.(p[0], p[2]);
  const base = h !== null && h !== undefined && Number.isFinite(h) ? Math.max(p[1], h) : p[1];
  return [p[0], base + lift, p[2]];
}

/** Patrol route points lifted `PATROL_LIFT_M`; with terrain, long legs subdivide so the ribbon never dips under ground. */
function patrolRibbonPoints(a: Vec3, b: Vec3, sample?: HeightSampler): Vec3[] {
  const steps = sample ? Math.min(32, Math.max(1, Math.ceil(dist(a, b) / MAX_TERRAIN_STEP_M))) : 1;
  const out: Vec3[] = [];
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    out.push(liftAboveLand([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], PATROL_LIFT_M, sample));
  }
  return out;
}

function nearestPoint(from: Vec3, pts: readonly Vec3[], clip?: OverlayClip): Vec3 | null {
  let best: Vec3 | null = null, bestD = Infinity;
  for (const p of pts) {
    if (!yInOverlayClip(p[1], clip)) continue;
    const d = dist(from, p);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

/**
 * Patrol route: lifted chevron ribbon (`loop` for closed routes, `pingpong` otherwise) plus a base ring and post
 * per waypoint. Legs with a clipped endpoint are dropped and the remaining legs split into separate chains.
 */
function addPatrol(
  sb: SceneBuilder,
  pts: readonly Vec3[],
  loop: boolean,
  sel: boolean,
  clip: OverlayClip | undefined,
  theme: ViewportThemePalette,
  lw: (w: number) => number,
  sample?: HeightSampler,
): void {
  const color = rgba(sel ? theme.patrolSelRgb : theme.patrolIdleRgb, sel ? 0.98 : 0.86);
  const flow: GizmoFlow = loop ? 'loop' : 'pingpong';
  const n = pts.length;
  const vis = pts.map((p) => yInOverlayClip(p[1], clip));
  for (let i = 0; i < n; i++) {
    if (!vis[i]) continue;
    const base = liftAboveLand(pts[i]!, 0.06, sample);
    sb.ring(base[0], base[1], base[2], WAYPOINT_RING_M, color, lw(W_BOLD));
    sb.line(base, [base[0], base[1] + WAYPOINT_POST_M, base[2]], color, lw(W_BOLD));
  }
  const closed = loop && n > 2;
  if (closed && vis.every(Boolean)) {
    const ring: Vec3[] = [];
    for (let i = 0; i < n; i++) ring.push(...patrolRibbonPoints(pts[i]!, pts[(i + 1) % n]!, sample));
    sb.ribbonChain(ring, color, ROUTE_BAND, flow, true);
    return;
  }
  let run: Vec3[] = [];
  const flush = () => {
    sb.ribbonChain(run, color, ROUTE_BAND, flow);
    run = [];
  };
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const j = (i + 1) % n;
    if (!vis[i] || !vis[j]) { flush(); continue; }
    if (run.length) run.pop();
    run.push(...patrolRibbonPoints(pts[i]!, pts[j]!, sample), liftAboveLand(pts[j]!, PATROL_LIFT_M, sample));
  }
  flush();
}

function zoneContains(zone: StageAmbientZone, p: Vec3): boolean {
  const dx = p[0] - zone.center[0], dy = p[1] - zone.center[1], dz = p[2] - zone.center[2];
  if (zone.shape === 'sphere') return Math.hypot(dx, dy, dz) <= Math.max(0.25, zone.radius ?? 4);
  const [hx, hy, hz] = zone.halfExtents ?? [4, 2, 4];
  return Math.abs(dx) <= hx && Math.abs(dy) <= hy && Math.abs(dz) <= hz;
}

function addAmbientZone(sb: SceneBuilder, zone: StageAmbientZone, active: boolean): void {
  const tint = resolveAmbientZoneTint(zone);
  const [cx, cy, cz] = zone.center;
  const falloff = Math.max(0, zone.falloffMeters ?? 0);
  const edge = rgba(tint, active ? 0.95 : 0.78);
  const inner = rgba(tint, 0.42);
  if (zone.shape === 'sphere') {
    const r = Math.max(0.25, zone.radius ?? 4);
    sb.ring(cx, cy, cz, r, edge, W_BOLD);
    sb.disc(cx, cy, cz, r, rgba(tint, 0.12));
    if (falloff > 0 && r - falloff >= 0.25) sb.ring(cx, cy, cz, r - falloff, inner, W_FINE);
    if (active) {
      sb.sphereShell(cx, cy, cz, r, rgba(tint, 0.1));
      sb.polyline(ringPoints(cx, cy, cz, r).map((p): Vec3 => [p[0], cy + (p[2] - cz), cz]), rgba(tint, 0.6), W_FINE, true);
      sb.polyline(ringPoints(cx, cy, cz, r).map((p): Vec3 => [cx, cy + (p[0] - cx), p[2]]), rgba(tint, 0.6), W_FINE, true);
    }
    return;
  }
  const [hx, hy, hz] = zone.halfExtents ?? [4, 2, 4];
  const fy = cy - hy + 0.04;
  sb.rect(cx - hx, cz - hz, cx + hx, cz + hz, fy, edge, W_BOLD);
  sb.quad(cx - hx, cz - hz, cx + hx, cz + hz, fy, rgba(tint, 0.12));
  const ix = hx - falloff, iz = hz - falloff;
  if (falloff > 0 && ix >= 0.25 && iz >= 0.25 && hy - falloff >= 0.25) sb.rect(cx - ix, cz - iz, cx + ix, cz + iz, fy, inner, W_FINE);
  if (active) {
    sb.boxShell(cx, cy, cz, hx, hy, hz, rgba(tint, 0.1));
    sb.rect(cx - hx, cz - hz, cx + hx, cz + hz, cy + hy, rgba(tint, 0.7), W_LINE);
    for (const [x, z] of [[cx - hx, cz - hz], [cx + hx, cz - hz], [cx + hx, cz + hz], [cx - hx, cz + hz]] as const) {
      sb.line([x, cy - hy, z], [x, cy + hy, z], rgba(tint, 0.7), W_LINE);
    }
  }
}

function addFaceOutline(sb: SceneBuilder, doc: AstrolabeDocument, opts: OverlayGizmoOptions): void {
  const sel = opts.selectedNodeId ? doc.nodes[opts.selectedNodeId] : undefined;
  const color = rgba(WIRE_VERDIGRIS, 1);
  if (sel && opts.selectedFaceIndex !== undefined) {
    const prim = sel.components.find((c) => c.kind === 'prim');
    const meshComp = sel.components.find((c) => c.kind === 'mesh');
    const mesh = prim?.kind === 'prim' ? buildPrimMesh(prim) : meshComp?.kind === 'mesh' ? meshComp : null;
    const face = mesh?.faces[opts.selectedFaceIndex];
    if (mesh && face && face.points.length >= 3) {
      const rot = nodeRotationMat3(sel);
      const pts: Vec3[] = face.points.map((idx) => {
        const p = mesh.points[idx]!;
        const rp = applyMat3(rot, [p[0] * METRES_PER_UNIT * sel.s[0], p[1] * METRES_PER_UNIT * sel.s[1], p[2] * METRES_PER_UNIT * sel.s[2]]);
        return [sel.t[0] + rp[0], sel.t[1] + rp[1], sel.t[2] + rp[2]];
      });
      const [p0, p1, p2] = [pts[0]!, pts[1]!, pts[2]!];
      const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
      const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      sb.polyline(pts.map((p): Vec3 => [p[0] + (nx / nl) * 0.015, p[1] + (ny / nl) * 0.015, p[2] + (nz / nl) * 0.015]), color, W_LINE, true);
      return;
    }
  }
  if (opts.pickedFaceTri) sb.polyline(opts.pickedFaceTri, color, W_LINE, true);
}

function addEditableBounds(sb: SceneBuilder, b: EditableBoundsOverlayInfo): void {
  const { minX, maxX, minZ, maxZ, y } = b;
  const pad = 1.6, postH = 2.2, bracketLen = 4.0, step = 12.8;
  const brass = rgba(WIRE_BRASS, 0.95);
  const outer = b.forkConnected ? rgba(WIRE_VERDIGRIS, 0.75) : rgba(WIRE_RUST, 0.62);
  sb.rect(minX, minZ, maxX, maxZ, y + 0.12, brass, W_BOLD);
  sb.rect(minX - pad, minZ - pad, maxX + pad, maxZ + pad, y + 0.06, outer, W_FINE);
  for (const [cx, cz, sx, sz] of [[minX, minZ, 1, 1], [maxX, minZ, -1, 1], [maxX, maxZ, -1, -1], [minX, maxZ, 1, -1]] as const) {
    sb.line([cx, y, cz], [cx, y + postH, cz], brass, W_BOLD);
    sb.polyline([[cx + sx * bracketLen, y + 0.2, cz], [cx, y + 0.2, cz], [cx, y + 0.2, cz + sz * bracketLen]], brass, W_LINE);
  }
  for (let x = minX; x <= maxX + 0.05; x += step) {
    const cx = Math.min(maxX, x);
    sb.line([cx, y + 0.07, minZ], [cx, y + 0.07, minZ - pad], outer, W_FINE);
    sb.line([cx, y + 0.07, maxZ], [cx, y + 0.07, maxZ + pad], outer, W_FINE);
  }
  for (let z = minZ; z <= maxZ + 0.05; z += step) {
    const cz = Math.min(maxZ, z);
    sb.line([minX, y + 0.07, cz], [minX - pad, y + 0.07, cz], outer, W_FINE);
    sb.line([maxX, y + 0.07, cz], [maxX + pad, y + 0.07, cz], outer, W_FINE);
  }
}

function addSculptBrush(sb: SceneBuilder, brush: SculptBrushState, hover: Vec3, sample?: HeightSampler): void {
  const tint = sculptBrushTint(brush.mode);
  const radius = Math.max(0.25, brush.radiusM);
  const sampleY = (x: number, z: number): number => {
    const h = sample?.(x, z);
    return (h !== null && h !== undefined && Number.isFinite(h) ? h : hover[1]) + 0.14;
  };
  sb.ring(hover[0], hover[1], hover[2], radius, rgba(tint, 0.96), W_BOLD, sampleY);
  sb.disc(hover[0], hover[1], hover[2], radius, rgba(tint, 0.14), sampleY);
  const inner = Math.max(0.25, radius * 0.25);
  const [hx, , hz] = hover;
  sb.line([hx - inner, sampleY(hx - inner, hz), hz], [hx + inner, sampleY(hx + inner, hz), hz], rgba(tint, 0.88), W_LINE);
  sb.line([hx, sampleY(hx, hz - inner), hz - inner], [hx, sampleY(hx, hz + inner), hz + inner], rgba(tint, 0.88), W_LINE);
}

function addDiamond3D(sb: SceneBuilder, cx: number, cy: number, cz: number, r: number, color: GizmoRGBA, w = W_FINE): void {
  const top: Vec3 = [cx, cy + r, cz], bot: Vec3 = [cx, cy - r, cz];
  const eq: Vec3[] = [[cx - r, cy, cz], [cx, cy, cz - r], [cx + r, cy, cz], [cx, cy, cz + r]];
  sb.polyline(eq, color, w, true);
  for (const p of eq) {
    sb.line(top, p, color, w);
    sb.line(bot, p, color, w);
  }
}

function nodeForwardXZ(n: DocNode): readonly [number, number] {
  const f = applyMat3(nodeRotationMat3(n), [0, 0, -1]);
  const l = Math.hypot(f[0], f[2]);
  return l > 1e-4 ? [f[0] / l, f[2] / l] : [0, -1];
}

function addSpawnPad(
  sb: SceneBuilder,
  n: DocNode,
  sel: boolean,
  theme: ViewportThemePalette,
  lw: (w: number) => number,
  sample?: HeightSampler,
): void {
  const [x, , z] = n.t;
  const gy = liftAboveLand(n.t, 0.07, sample)[1];
  const tint = sel ? theme.focusRgb : theme.markers.spawn.rgb;
  sb.ring(x, gy, z, 0.62, rgba(tint, sel ? 0.98 : 0.88), lw(W_BOLD));
  sb.ring(x, gy + 0.005, z, 0.30, rgba(tint, 0.62), lw(W_FINE));
  sb.disc(x, gy - 0.005, z, 0.62, rgba(tint, 0.15));
  sb.line([x, gy, z], [x, gy + 0.68, z], rgba(tint, 0.72), lw(W_FINE));
  const [fx, fz] = nodeForwardXZ(n);
  const sx = -fz, sz = fx;
  const tip: Vec3 = [x + fx * 0.56, gy + 0.01, z + fz * 0.56];
  sb.polyline([
    [x + fx * 0.24 + sx * 0.2, gy + 0.01, z + fz * 0.24 + sz * 0.2],
    tip,
    [x + fx * 0.24 - sx * 0.2, gy + 0.01, z + fz * 0.24 - sz * 0.2],
  ], rgba(tint, 0.96), lw(W_LINE));
}

function addExitPad(
  sb: SceneBuilder,
  n: DocNode,
  sel: boolean,
  theme: ViewportThemePalette,
  lw: (w: number) => number,
  sample?: HeightSampler,
): void {
  const [x, , z] = n.t;
  const gy = liftAboveLand(n.t, 0.07, sample)[1];
  const tint = sel ? theme.focusRgb : theme.markers.exit.rgb;
  const r = 0.64;
  const diamond: Vec3[] = [[x, gy, z - r], [x + r, gy, z], [x, gy, z + r], [x - r, gy, z]];
  sb.polyline(diamond, rgba(tint, sel ? 0.98 : 0.88), lw(W_BOLD), true);
  sb.tri(diamond[0]!, diamond[1]!, diamond[2]!, rgba(tint, 0.15));
  sb.tri(diamond[0]!, diamond[2]!, diamond[3]!, rgba(tint, 0.15));
  const [fx, fz] = nodeForwardXZ(n);
  const sx = -fz * 0.34, sz = fx * 0.34;
  const h = 1.32;
  const bl: Vec3 = [x - sx, gy, z - sz];
  const tl: Vec3 = [x - sx, gy + h, z - sz];
  const tr: Vec3 = [x + sx, gy + h, z + sz];
  const br: Vec3 = [x + sx, gy, z + sz];
  sb.polyline([bl, tl, tr, br], rgba(tint, 0.82), lw(W_LINE));
  const nf: Vec3 = [fx, 0, fz];
  const nb: Vec3 = [-fx, 0, -fz];
  const veil = rgba(tint, 0.22);
  sb.tri(bl, tl, tr, veil, [nf, nf, nf]);
  sb.tri(bl, tr, br, veil, [nf, nf, nf]);
  sb.tri(br, tr, tl, veil, [nb, nb, nb]);
  sb.tri(br, tl, bl, veil, [nb, nb, nb]);
}

function addTeleportPad(
  sb: SceneBuilder,
  n: DocNode,
  sel: boolean,
  isDestination: boolean,
  theme: ViewportThemePalette,
  lw: (w: number) => number,
  sample?: HeightSampler,
): void {
  const [x, , z] = n.t;
  const gy = liftAboveLand(n.t, 0.07, sample)[1];
  const tint = sel ? theme.focusRgb : theme.markers.teleport.rgb;
  if (isDestination) {
    sb.ring(x, gy, z, 0.64, rgba(tint, sel ? 0.98 : 0.88), lw(W_BOLD));
    sb.ring(x, gy + 0.006, z, 0.30, rgba(tint, 0.7), lw(W_FINE));
    sb.disc(x, gy - 0.005, z, 0.64, rgba(tint, 0.14));
    const tk = 0.22;
    sb.line([x - 0.64, gy + 0.01, z], [x - 0.64 + tk, gy + 0.01, z], rgba(tint, 0.92), lw(W_LINE));
    sb.line([x + 0.64 - tk, gy + 0.01, z], [x + 0.64, gy + 0.01, z], rgba(tint, 0.92), lw(W_LINE));
    sb.line([x, gy + 0.01, z - 0.64], [x, gy + 0.01, z - 0.64 + tk], rgba(tint, 0.92), lw(W_LINE));
    sb.line([x, gy + 0.01, z + 0.64 - tk], [x, gy + 0.01, z + 0.64], rgba(tint, 0.92), lw(W_LINE));
    sb.polyline([[x - 0.2, gy + 0.76, z], [x, gy + 0.55, z], [x + 0.2, gy + 0.76, z]], rgba(tint, 0.95), lw(W_LINE));
    sb.line([x, gy + 0.55, z], [x, gy + 1.02, z], rgba(tint, 0.82), lw(W_FINE));
    return;
  }
  sb.ring(x, gy, z, 0.72, rgba(tint, sel ? 0.98 : 0.9), lw(W_BOLD));
  sb.ring(x, gy + 0.006, z, 0.42, rgba(tint, 0.74), lw(W_FINE));
  sb.disc(x, gy - 0.005, z, 0.72, rgba(tint, 0.18));
  const [fx, fz] = nodeForwardXZ(n);
  const sx = -fz, sz = fx;
  const cy = gy + 1.08;
  const r = 0.44;
  const upright: Vec3[] = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    upright.push([x + Math.cos(a) * r * sx, cy + Math.sin(a) * r, z + Math.cos(a) * r * sz]);
  }
  sb.polyline(upright, rgba(tint, sel ? 0.98 : 0.88), lw(W_LINE), true);
  addDiamond3D(sb, x, cy, z, 0.16, rgba(tint, 0.95), lw(W_FINE));
  sb.octahedronShell(x, cy, z, 0.15, rgba(tint, 0.4));
}

function addPortalArch(
  sb: SceneBuilder,
  n: DocNode,
  sel: boolean,
  theme: ViewportThemePalette,
  lw: (w: number) => number,
  sample?: HeightSampler,
): void {
  const [x, , z] = n.t;
  const gy = liftAboveLand(n.t, 0.07, sample)[1];
  const tint = sel ? theme.focusRgb : theme.markers.portal.rgb;
  sb.ring(x, gy, z, 0.64, rgba(tint, sel ? 0.98 : 0.84), lw(W_BOLD));
  sb.disc(x, gy - 0.005, z, 0.64, rgba(tint, 0.15));
  const [fx, fz] = nodeForwardXZ(n);
  const sx = -fz, sz = fx;
  const hw = 0.44, springH = 1.04;
  const arch: Vec3[] = [[x - sx * hw, gy, z - sz * hw]];
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI - (i / 8) * Math.PI;
    arch.push([x + Math.cos(a) * hw * sx, gy + springH + Math.sin(a) * hw, z + Math.cos(a) * hw * sz]);
  }
  arch.push([x + sx * hw, gy, z + sz * hw]);
  sb.polyline(arch, rgba(tint, sel ? 0.98 : 0.9), lw(W_LINE), true);
  const nf: Vec3 = [fx, 0, fz];
  const nb: Vec3 = [-fx, 0, -fz];
  const veil = rgba(tint, 0.22);
  const bl = arch[0]!, br = arch[arch.length - 1]!;
  for (let i = 1; i < arch.length - 2; i++) {
    sb.tri(bl, arch[i]!, arch[i + 1]!, veil, [nf, nf, nf]);
    sb.tri(br, arch[i + 1]!, arch[i]!, veil, [nb, nb, nb]);
  }
  sb.tri(bl, arch[arch.length - 2]!, br, veil, [nf, nf, nf]);
  sb.tri(br, arch[arch.length - 2]!, bl, veil, [nb, nb, nb]);
}

/**
 * Builds the rich editor overlay scene: patrol ribbons, parabolic connection arcs, spatial auras, Direction 1
 * ground pads, and crisp outlines. Honours the overlay clip and layer filters; the world grid stays on 1px lines.
 */
export function buildOverlayGizmoScene(doc: AstrolabeDocument, opts: OverlayGizmoOptions): OverlayGizmoScene {
  const sb = new SceneBuilder();
  if (opts.walkMode) return sb.build();
  const filters = opts.overlayFilters ?? DEFAULT_OVERLAY_FILTERS;
  const theme = getViewportThemePalette(opts.markerPalette);
  const lw = (w: number) => (opts.highContrast ? w + 0.8 : w);
  const classic199 = Boolean(filters.classic199);
  const inClip = createOverlayNodeFilter(doc, opts.clip);
  const isSel = (id: string) => id === opts.selectedNodeId || Boolean(opts.selectedNodeIds?.has(id));
  const sample = opts.sampleLandHeight;
  const overlay = opts.playabilityOverlay;

  const arc = (a: Vec3, b: Vec3, color: RGB, lit: boolean, dimAlpha = ARC_DIM_ALPHA) => {
    if (dist(a, b) < 0.05) return;
    sb.ribbonChain(parabolicArcPoints(a, b), rgba(color, lit ? ARC_LIT_ALPHA : dimAlpha), ARC_BAND, 'once');
  };
  const linkTarget = (id: string | undefined): DocNode | null => {
    const t = id ? doc.nodes[id] : undefined;
    return t && t.visible !== false && inClip(t) ? t : null;
  };
  const up = (n: DocNode, dy: number): Vec3 => [n.t[0], n.t[1] + dy, n.t[2]];
  const patrolArc = (actor: DocNode, pathId: string | undefined) => {
    const path = linkTarget(pathId);
    const wp = path?.components.find((c) => c.kind === 'waypointPath');
    if (!path || wp?.kind !== 'waypointPath') return;
    const near = nearestPoint(actor.t, wp.points, opts.clip);
    if (near) arc(up(actor, 0.85), liftAboveLand(near, 0.35, sample), theme.patrolIdleRgb, isSel(actor.id) || isSel(path.id));
  };

  const teleportSourceIds = new Set<string>();
  const teleportTargetIds = new Set<string>();
  for (const n of listAllNodes(doc)) {
    if (n.visible === false || !inClip(n)) continue;
    for (const c of n.components) {
      if (c.kind === 'portalLink' && c.portalKind === 'teleporter') {
        teleportSourceIds.add(n.id);
      } else if (c.kind === 'actionLink' && isClassicTeleportAction(c.actionFlag)) {
        teleportSourceIds.add(n.id);
        if (c.targetNodeId && c.targetNodeId !== n.id && linkTarget(c.targetNodeId)) {
          teleportTargetIds.add(c.targetNodeId);
        }
      }
    }
  }

  for (const n of listAllNodes(doc)) {
    if (n.visible === false || !inClip(n)) continue;
    const sel = isSel(n.id);
    const [x, y, z] = n.t;
    const showMarker = (overlay && !classic199) || sel;
    const portalComp = n.components.find((c) => c.kind === 'portalLink');
    let drewTeleportSrc = false;
    if (showMarker && (n.kind === 'spawn' || n.components.some((c) => c.kind === 'spawn'))) addSpawnPad(sb, n, sel, theme, lw, sample);
    if (showMarker && portalComp?.kind === 'portalLink') {
      if (portalComp.portalKind === 'teleporter') {
        addTeleportPad(sb, n, sel, false, theme, lw, sample);
        drewTeleportSrc = true;
      } else {
        addPortalArch(sb, n, sel, theme, lw, sample);
      }
    } else if (showMarker && (n.kind === 'exit' || n.components.some((c) => c.kind === 'exit'))) {
      addExitPad(sb, n, sel, theme, lw, sample);
    }
    if ((overlay || sel) && (n.kind === 'script' || n.components.some((c) => c.kind === 'scriptRule'))) {
      const sTint = sel ? theme.focusRgb : theme.markers.script.rgb;
      addDiamond3D(sb, x, y + 0.85, z, 0.22, rgba(sTint, sel ? 0.96 : 0.84), lw(W_FINE));
      sb.octahedronShell(x, y + 0.85, z, 0.21, rgba(sTint, sel ? 0.42 : 0.30));
    }
    for (const c of n.components) {
      if (c.kind === 'doorSocket' && overlay && filters.markers) {
        const d = EDGE_DIR[c.edge] ?? [0, 0, -1];
        const px = -d[2] * 1.1, pz = d[0] * 1.1;
        const gy = y + 0.06;
        sb.line([x - px, gy, z - pz], [x + px, gy, z + pz], rgba(theme.blueprintValidRgb, 0.82), lw(W_LINE));
        sb.line([x, gy, z], [x + d[0] * 0.48, gy, z + d[2] * 0.48], rgba(theme.blueprintValidRgb, 0.82), lw(W_LINE));
      } else if (c.kind === 'trigger' && overlay && filters.triggers) {
        const edge = rgba(theme.triggerRgb, sel ? 0.98 : 0.72);
        const gy = y + 0.08;
        if (c.shape === 'sphere') {
          const r = Math.max(0.25, c.radius);
          sb.ring(x, gy, z, r, edge, lw(W_BOLD));
          sb.disc(x, gy, z, r, rgba(theme.triggerRgb, 0.14));
          if (sel) {
            sb.sphereShell(x, y, z, r, rgba(theme.triggerRgb, 0.12));
            sb.ring(x, y + r * 0.7, z, r * Math.sqrt(1 - 0.49), rgba(theme.triggerRgb, 0.8), lw(W_LINE));
          }
        } else {
          const [hx, hy, hz] = c.halfExtents;
          sb.rect(x - hx, z - hz, x + hx, z + hz, gy, edge, lw(W_BOLD));
          sb.quad(x - hx, z - hz, x + hx, z + hz, gy, rgba(theme.triggerRgb, 0.14));
          if (Math.abs(hx * 2 * (hz * 2) - 4.0) > 0.1) {
            sb.rect(x - 1, z - 1, x + 1, z + 1, gy + 0.015, rgba(theme.quantizeWarnRgb, sel ? 0.88 : 0.56), lw(W_FINE));
          }
          if (sel) {
            const h = Math.max(0.5, hy);
            sb.boxShell(x, y + h, z, hx, h, hz, rgba(theme.triggerRgb, 0.12));
            sb.rect(x - hx, z - hz, x + hx, z + hz, y + 2 * h, rgba(theme.triggerRgb, 0.8), lw(W_LINE));
          }
        }
      } else if (c.kind === 'ambientSound' && filters.sounds) {
        sb.ring(x, y + 0.06, z, 0.9, rgba(theme.soundRgb, sel ? 0.98 : 0.82), lw(W_BOLD));
        sb.disc(x, y + 0.06, z, 0.9, rgba(theme.soundRgb, 0.14));
        const r = Math.min(c.radius, MAX_RING_RADIUS_M);
        if (r > 0.9) sb.ring(x, y + 0.06, z, r, rgba(theme.soundRgb, sel ? 0.72 : 0.42), lw(W_LINE));
        if (sel && r > 0) {
          sb.disc(x, y + 0.05, z, r, rgba(theme.soundRgb, 0.1));
          sb.sphereShell(x, y, z, r, rgba(theme.soundRgb, 0.09), true);
        }
      } else if (c.kind === 'light') {
        if (sel) {
          const r = Math.min(Math.max(0.25, c.radius), MAX_RING_RADIUS_M);
          const land = sample?.(x, z);
          const gy = (land !== null && land !== undefined && Number.isFinite(land) && land <= y ? land : y) + 0.06;
          sb.ring(x, gy, z, r, rgba(theme.focusRgb, 0.9), lw(W_LINE));
          sb.disc(x, gy, z, r, rgba(theme.focusRgb, 0.1));
          sb.sphereShell(x, y, z, r, rgba(theme.focusRgb, 0.08));
        } else if (overlay && !classic199) {
          const s = 0.22;
          const lRgb = theme.markers.light.rgb;
          const col = rgba(lRgb, 0.78);
          sb.line([x - s, y, z], [x + s, y, z], col, lw(W_FINE));
          sb.line([x, y - s, z], [x, y + s, z], col, lw(W_FINE));
          sb.line([x, y, z - s], [x, y, z + s], col, lw(W_FINE));
          sb.sphereShell(x, y, z, 0.15, rgba(lRgb, 0.36), false, 12, 6);
        }
      } else if (c.kind === 'waypointPath' && ((overlay && filters.patrols) || sel)) {
        addPatrol(sb, c.points, c.loop, sel, opts.clip, theme, lw, sample);
      } else if (c.kind === 'actionLink') {
        const isWarp = isClassicTeleportAction(c.actionFlag);
        const focused = sel || n.id === opts.hoveredNodeId;
        if (isWarp && showMarker && !drewTeleportSrc) {
          addTeleportPad(sb, n, sel, false, theme, lw, sample);
          drewTeleportSrc = true;
        }
        if (!isWarp && focused && (c.axis > 0 || c.actionFlag > 0)) {
          const tgtNode = linkTarget(c.targetNodeId);
          const motionNode = tgtNode && tgtNode.id !== n.id ? tgtNode : n;
          const targetAl = motionNode !== n
            ? motionNode.components.find((mc) => mc.kind === 'actionLink')
            : undefined;
          const drive = targetAl?.kind === 'actionLink' && !isClassicTeleportAction(targetAl.actionFlag)
            ? targetAl
            : c;
          const [mx, my, mz] = motionNode.t;
          const cy = my + 0.9;
          const col = rgba(theme.linkActionRgb, 0.95);
          const [ox, oy, oz] = computeActionTargetOffset(drive);
          const travel = Math.hypot(ox, oy, oz);
          if (isRotateActionFlag(drive.actionFlag)) {
            const [rx, ry, rz] = computeActionTargetRotationRad(drive);
            const axisLen = Math.max(Math.abs(rx), Math.abs(ry), Math.abs(rz));
            const sweep = axisLen > 0.02 ? (Math.abs(rx) >= Math.abs(ry) && Math.abs(rx) >= Math.abs(rz) ? rx : Math.abs(ry) >= Math.abs(rz) ? ry : rz) : Math.PI / 2;
            const useX = Math.abs(rx) >= Math.abs(ry) && Math.abs(rx) >= Math.abs(rz) && axisLen > 0.02;
            const useZ = !useX && Math.abs(rz) > Math.abs(ry) && axisLen > 0.02;
            const r = 0.88;
            const arcPts: Vec3[] = [];
            const segs = 16;
            for (let i = 0; i <= segs; i++) {
              const a = (i / segs) * sweep;
              const ca = Math.cos(a) * r;
              const sa = Math.sin(a) * r;
              arcPts.push(useX ? [mx, cy + ca, mz + sa] : useZ ? [mx + ca, cy + sa, mz] : [mx + ca, cy, mz - sa]);
            }
            sb.polyline(arcPts, col, lw(W_BOLD));
            const axisEnd: Vec3 = useX ? [mx + 0.72, cy, mz] : useZ ? [mx, cy, mz + 0.72] : [mx, cy + 0.72, mz];
            const axisStart: Vec3 = useX ? [mx - 0.72, cy, mz] : useZ ? [mx, cy, mz - 0.72] : [mx, cy - 0.72, mz];
            sb.line(axisStart, axisEnd, rgba(theme.focusRgb, 0.9), lw(W_FINE));
            const tip = arcPts[arcPts.length - 1]!;
            const prev = arcPts[arcPts.length - 2]!;
            const dx = tip[0] - prev[0], dy = tip[1] - prev[1], dz = tip[2] - prev[2];
            const dLen = Math.hypot(dx, dy, dz) || 1;
            const nx = dx / dLen, ny = dy / dLen, nz = dz / dLen;
            sb.line(tip, [tip[0] - nx * 0.22 + (useX ? 0 : 0.1), tip[1] - ny * 0.22 + (useX ? 0.12 : 0), tip[2] - nz * 0.22 + (useZ ? 0.12 : 0)], col, lw(W_LINE));
            sb.line(tip, [tip[0] - nx * 0.22 - (useX ? 0 : 0.1), tip[1] - ny * 0.22 - (useX ? 0.12 : 0), tip[2] - nz * 0.22 - (useZ ? 0.12 : 0)], col, lw(W_LINE));
          } else if (travel > 1e-4) {
            const ax = ox / travel, ay = oy / travel, az = oz / travel;
            const tip: Vec3 = [mx + ox, cy + oy, mz + oz];
            sb.line([mx, cy, mz], tip, col, lw(W_BOLD));
            sb.ring(tip[0], tip[1], tip[2], 0.2, col, lw(W_FINE));
            const back = -0.22 * Math.sign(ay);
            const s1: Vec3 = Math.abs(ay) > 0.5 ? [0.18, back, 0] : [0, 0.22, 0];
            const s2: Vec3 = Math.abs(ay) > 0.5 ? [-0.18, back, 0] : [0, -0.22, 0];
            sb.line(tip, [tip[0] + s1[0] - ax * 0.18, tip[1] + s1[1], tip[2] + s1[2] - az * 0.18], col, lw(W_LINE));
            sb.line(tip, [tip[0] + s2[0] - ax * 0.18, tip[1] + s2[1], tip[2] + s2[2] - az * 0.18], col, lw(W_LINE));
          }
        }
        if (overlay && filters.links) {
          const tgt = linkTarget(c.targetNodeId);
          if (tgt) {
            const lit = sel || isSel(tgt.id);
            if (isWarp) arc(up(n, 0.85), up(tgt, 0.85), theme.linkTeleportRgb, lit, 0.68);
            else arc(up(n, 0.85), up(tgt, 0.85), theme.linkActionRgb, lit);
          }
        }
      } else if (c.kind === 'scriptRule' && overlay && filters.links) {
        const src = linkTarget(c.sourceNodeId);
        if (src) arc(up(src, 0.85), up(n, 0.85), theme.linkScriptSrcRgb, sel || isSel(src.id));
        const seen = new Set<string>();
        for (const act of c.actions) {
          const tgt = linkTarget(act.targetNodeId);
          if (!tgt || seen.has(tgt.id)) continue;
          seen.add(tgt.id);
          arc(up(n, 0.85), up(tgt, 0.85), theme.linkActionRgb, sel || isSel(tgt.id));
        }
      } else if (c.kind === 'scenarioBeat') {
        if (showMarker) {
          const bTint = sel ? theme.focusRgb : theme.markers.scenario.rgb;
          const col = rgba(bTint, sel ? 0.94 : 0.78);
          sb.ring(x, y + 0.07, z, 0.36, col, lw(W_FINE));
          addDiamond3D(sb, x, y + 1.05, z, 0.20, col, lw(W_FINE));
          sb.octahedronShell(x, y + 1.05, z, 0.19, rgba(bTint, sel ? 0.42 : 0.30));
        }
        if (overlay && filters.links) {
          const tgt = linkTarget(c.targetNodeId);
          if (tgt) arc(up(n, 1.05), up(tgt, 0.6), theme.linkBeatRgb, sel || isSel(tgt.id));
        }
      } else if (c.kind === 'encounter' && overlay && filters.links) {
        patrolArc(n, c.patrolPathId);
      } else if (c.kind === 'flat') {
        if (c.textureArchive === 199 && overlay && !classic199) {
          const info = classifyClassic199Record(c.textureRecord, opts.markerPalette);
          sb.ring(x, y + 0.07, z, 0.35, rgba(theme.markers[info.kind].rgb, 0.72), lw(W_FINE));
        }
        if (overlay && filters.links) patrolArc(n, c.npcProfile?.routeNodeId);
      }
    }
    if (showMarker && teleportTargetIds.has(n.id) && !teleportSourceIds.has(n.id)) {
      addTeleportPad(sb, n, sel, true, theme, lw, sample);
    }
  }

  for (const nid of opts.recentAgentNodeIds ?? []) {
    const node = doc.nodes[nid];
    if (!node || node.visible === false || !inClip(node)) continue;
    sb.ring(node.t[0], node.t[1] + 0.06, node.t[2], 1.35, rgba(theme.focusRgb, 0.92), lw(W_LINE));
  }

  if (opts.subSelect === 'face' && (opts.pickedFaceTri || opts.selectedNodeId)) addFaceOutline(sb, doc, opts);

  if (opts.tool === 'place' && opts.ghostPreview) {
    const [gx, gy, gz] = opts.ghostPreview.pos;
    const hw = 0.6, hh = 1.6;
    sb.rect(gx - hw, gz - hw, gx + hw, gz + hw, gy, rgba(theme.blueprintValidRgb, 1), lw(W_LINE));
    sb.quad(gx - hw, gz - hw, gx + hw, gz + hw, gy, rgba(theme.blueprintValidRgb, 0.12));
    sb.rect(gx - hw, gz - hw, gx + hw, gz + hw, gy + hh, rgba(theme.blueprintValidRgb, 0.9), lw(W_LINE));
    sb.line([gx, gy, gz], [gx, gy + hh + 0.6, gz], rgba(theme.focusRgb, 1), lw(W_LINE));
  }

  const selNode = opts.selectedNodeId ? doc.nodes[opts.selectedNodeId] : undefined;
  if (selNode) {
    const hasOwnAura =
      selNode.kind === 'spawn' ||
      selNode.kind === 'exit' ||
      selNode.components.some((c) =>
        c.kind === 'waypointPath' || c.kind === 'trigger' || c.kind === 'ambientSound' ||
        c.kind === 'light' || c.kind === 'spawn' || c.kind === 'exit');
    if (!hasOwnAura) {
      const b = opts.selectedNodeBounds;
      const dx = b ? b.max[0] - b.min[0] : 0;
      const dz = b ? b.max[2] - b.min[2] : 0;
      if (b && dx > 0.25 && dz > 0.25) {
        const pad = 0.16;
        const x0 = b.min[0] - pad, x1 = b.max[0] + pad, z0 = b.min[2] - pad, z1 = b.max[2] + pad;
        const sy = b.min[1] + 0.05;
        const brk = Math.min(0.65, Math.min(dx, dz) * 0.3);
        const col = rgba(theme.focusRgb, 0.94);
        sb.rect(x0, z0, x1, z1, sy, col, lw(W_BOLD));
        sb.quad(x0, z0, x1, z1, sy - 0.005, rgba(theme.focusRgb, 0.08));
        for (const [cx, cz, ux, uz] of [[x0, z0, 1, 1], [x1, z0, -1, 1], [x1, z1, -1, -1], [x0, z1, 1, -1]] as const) {
          sb.polyline([[cx + ux * brk, sy + 0.02, cz], [cx, sy + 0.02, cz], [cx, sy + 0.02, cz + uz * brk]], col, lw(W_BOLD));
        }
      } else {
        const [sx, sy, sz] = selNode.t;
        sb.ring(sx, sy + 0.06, sz, 0.85, rgba(theme.focusRgb, 0.9), lw(W_LINE));
        sb.disc(sx, sy + 0.05, sz, 0.85, rgba(theme.focusRgb, 0.08));
      }
    }
  }

  if (opts.slotInfo) {
    const s = opts.slotInfo;
    const hw = s.halfExtentM, sy = s.surfaceY + 0.08, [ex, , ez] = s.entrancePos;
    sb.line(s.spawnPos, s.entrancePos, rgba(WIRE_BRASS, 0.92), W_LINE);
    sb.ring(ex, s.entrancePos[1] + 0.06, ez, 2.2, rgba(WIRE_BRASS, 0.9), W_LINE);
    sb.ring(s.spawnPos[0], s.spawnPos[1] + 0.06, s.spawnPos[2], 1.5, rgba(WIRE_VERDIGRIS, 0.84), W_LINE);
    sb.rect(ex - hw, ez - hw, ex + hw, ez + hw, sy, rgba(WIRE_VERDIGRIS, 0.56), W_FINE);
  }

  if (opts.editableBounds) addEditableBounds(sb, opts.editableBounds);

  for (const zone of opts.stageEnv?.atmosphere.ambientZones ?? []) {
    if (zoneInOverlayClip(zone, opts.clip)) addAmbientZone(sb, zone, zoneContains(zone, opts.target));
  }

  if (overlay) {
    for (const road of opts.stageEnv?.roads ?? []) {
      const roadSamples = sampleRoadSpline(road.points, 2.0);
      if (roadSamples.length >= 2) {
        const pts: Vec3[] = roadSamples.map((s) => liftAboveLand([s.x, s.y, s.z], 0.14, sample));
        sb.polyline(pts, rgba(WIRE_BRASS, 0.82), lw(W_FINE));
      }
      for (const cp of road.points) {
        const lp = liftAboveLand(cp, 0.24, sample);
        addDiamond3D(sb, lp[0], lp[1], lp[2], 0.24, rgba(WIRE_BRASS, 0.92), lw(W_FINE));
      }
    }
  }

  if (opts.sculptBrush?.active && opts.sculptHoverPos) addSculptBrush(sb, opts.sculptBrush, opts.sculptHoverPos, sample);

  const ev = opts.extraLineVerts;
  if (ev) {
    for (let i = 0; i + 13 < ev.length; i += 14) {
      sb.line([ev[i]!, ev[i + 1]!, ev[i + 2]!], [ev[i + 7]!, ev[i + 8]!, ev[i + 9]!], [ev[i + 3]!, ev[i + 4]!, ev[i + 5]!, ev[i + 6]!], W_LINE);
    }
  }

  return sb.build();
}
