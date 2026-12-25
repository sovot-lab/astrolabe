import type { Vec3 } from '@astrolabe/core';
import { linkProgram } from './shaders.ts';
import { ShadowBuffer } from './shadowBuffer.ts';

/**
 * Editor overlay pass. WebGL2 caps `gl.LINES` at 1px, so overlay lines and 3D parabolic arcs draw as screen-width
 * triangle quads, ground patrol routes draw as flat XZ-mitered ribbons with moving chevrons, arc chevrons orient in
 * screen space to avoid apex twist, and auras draw as translucent shaded meshes. The pass never writes depth and
 * restores GL state after each draw.
 */

export type GizmoRGBA = readonly [number, number, number, number];
export type GizmoFlow = 'loop' | 'pingpong' | 'once';
export type OverlayOcclusion = 'xray' | 'occlude';
export type GizmoRibbonOrientation = 'ground' | 'screen';

export interface GizmoBandStyle {
  /** Ribbon width in metres. */
  readonly width: number;
  /** Minimum on-screen ribbon width in pixels. */
  readonly minPx: number;
  /** Chevron speed in metres per second. */
  readonly speed: number;
  /** Chevron spacing in metres. */
  readonly spacing: number;
  /** `'ground'` lays ribbons flat in XZ; `'screen'` renders a screen-width spline with camera-aligned chevrons. */
  readonly orientation: GizmoRibbonOrientation;
}

export const ROUTE_BAND: GizmoBandStyle = Object.freeze({ width: 0.54, minPx: 10, speed: 0.75, spacing: 1.25, orientation: 'ground' });
export const ARC_BAND: GizmoBandStyle = Object.freeze({ width: 0.14, minPx: 3.4, speed: 0.65, spacing: 1.0, orientation: 'screen' });

export interface GizmoLine {
  a: Vec3;
  b: Vec3;
  color: GizmoRGBA;
  /** Screen width in pixels. */
  w?: number;
  /** Edge feather as a fraction of the half-width. */
  feather?: number;
  /** Previous polyline point; enables a miter join at `a`. */
  prev?: Vec3 | null;
  /** Next polyline point; enables a miter join at `b`. */
  next?: Vec3 | null;
}

export interface GizmoRibbon {
  a: Vec3;
  b: Vec3;
  color: GizmoRGBA;
  style: GizmoBandStyle;
  flow: GizmoFlow;
  /** Consecutive ribbons with the same chain id form one polyline for joins. */
  chain: number;
  /** Arc length along the chain at `a`. */
  s: number;
  /** Total chain length; loops fit a whole number of chevrons. */
  total: number;
}

export interface GizmoTri {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  color: GizmoRGBA;
  /** Per-vertex normals; shaded meshes get diffuse and rim light, flat ground fills stay unlit. */
  n?: readonly [Vec3, Vec3, Vec3];
}

export interface GizmoScene {
  lines: readonly GizmoLine[];
  ribbons: readonly GizmoRibbon[];
  tris: readonly GizmoTri[];
}

export const LINE_FLOATS = 20;
export const MESH_FLOATS = 26;
export const LINE_VERTS = 6;
export const ARROW_VERTS = 12;
export const MITER_MAX = 2;
export const CHEVRON_SPAN = 0.8;
export const DISC_SEGS = 8;
const LINE_FEATHER = 0.35;
const DEFAULT_LINE_PX = 3;
const OPEN = 1e9;
const CORNERS: readonly number[] = Object.freeze([-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1]);
const WING_ALONG: readonly number[] = Object.freeze([0, 1, 2, 0, 2, 3]);
const WING_OUT: readonly number[] = Object.freeze([0, 1, 1, 0, 1, 0]);

/** Depth passes: visible fragments first, then occluded fragments as a faint x-ray in `'xray'` mode. */
export const GIZMO_VISIBLE_PASS = Object.freeze({ depth: 'less' as const, alpha: 1.0, toEye: 0.06 });
export const GIZMO_XRAY_PASS = Object.freeze({ depth: 'gequal' as const, alpha: 0.25, toEye: 0.06 });

export function gizmoPassesFor(occlusion: OverlayOcclusion): ReadonlyArray<typeof GIZMO_VISIBLE_PASS | typeof GIZMO_XRAY_PASS> {
  return occlusion === 'xray' ? [GIZMO_VISIBLE_PASS, GIZMO_XRAY_PASS] : [GIZMO_VISIBLE_PASS];
}

export interface MiterJoin {
  dir: Vec3;
  /** Width multiplier at the join (at most `MITER_MAX`). */
  scale: number;
}

/**
 * Miter for the join where segment `p` ends and segment `q` starts. Returns null when the segments do not
 * touch, either is degenerate, or the bend is too sharp for a miter within `MITER_MAX` (the caller then caps).
 */
export function computeMiter(p: { a: Vec3; b: Vec3 }, q: { a: Vec3; b: Vec3 }): MiterJoin | null {
  if (Math.abs(p.b[0] - q.a[0]) + Math.abs(p.b[1] - q.a[1]) + Math.abs(p.b[2] - q.a[2]) > 1e-6) return null;
  let ux = p.b[0] - p.a[0], uy = p.b[1] - p.a[1], uz = p.b[2] - p.a[2];
  let vx = q.b[0] - q.a[0], vy = q.b[1] - q.a[1], vz = q.b[2] - q.a[2];
  const lu = Math.sqrt(ux * ux + uy * uy + uz * uz), lv = Math.sqrt(vx * vx + vy * vy + vz * vz);
  if (!(lu > 1e-9) || !(lv > 1e-9)) return null;
  ux /= lu; uy /= lu; uz /= lu; vx /= lv; vy /= lv; vz /= lv;
  const half = Math.sqrt(Math.max(0, (1 + ux * vx + uy * vy + uz * vz) / 2));
  if (half * MITER_MAX < 1) return null;
  const jx = ux + vx, jy = uy + vy, jz = uz + vz, jl = Math.sqrt(jx * jx + jy * jy + jz * jz);
  return { dir: [jx / jl, jy / jl, jz / jl], scale: 1 / half };
}

export interface GroundMiterJoin {
  /** Horizontal unit lateral vector (`y = 0`) along the XZ miter line. */
  side: Vec3;
  /** Width multiplier along `side` (at most `MITER_MAX`). */
  scale: number;
  /** Miter clip slope (`d_along / d_across`) on the ending segment `p`. */
  tanPrev: number;
  /** Miter clip slope (`d_along / d_across`) on the starting segment `q`. */
  tanNext: number;
}

/** Horizontal XZ unit lateral vector (`y = 0`), or null for near-vertical segments. */
export function groundSide(a: Vec3, b: Vec3): Vec3 | null {
  const dx = b[0] - a[0], dz = b[2] - a[2], hl = Math.hypot(dx, dz);
  return hl > 1e-4 ? [-dz / hl, 0, dx / hl] : null;
}

/**
 * Horizontal XZ miter for ground ribbons where segment `p` ends and `q` starts. Keeps both edges coplanar
 * with world UP and computes exact pitch-adjusted clip slopes so chevrons trim cleanly along the join seam.
 */
export function computeGroundMiter(p: { a: Vec3; b: Vec3 }, q: { a: Vec3; b: Vec3 }): GroundMiterJoin | null {
  if (Math.abs(p.b[0] - q.a[0]) + Math.abs(p.b[1] - q.a[1]) + Math.abs(p.b[2] - q.a[2]) > 1e-6) return null;
  const pdx = p.b[0] - p.a[0], pdy = p.b[1] - p.a[1], pdz = p.b[2] - p.a[2];
  const qdx = q.b[0] - q.a[0], qdy = q.b[1] - q.a[1], qdz = q.b[2] - q.a[2];
  const phl = Math.hypot(pdx, pdz), qhl = Math.hypot(qdx, qdz);
  const pl = Math.hypot(pdx, pdy, pdz), ql = Math.hypot(qdx, qdy, qdz);
  if (!(phl > 1e-4) || !(qhl > 1e-4) || !(pl > 1e-9) || !(ql > 1e-9)) return null;
  const ux = pdx / phl, uz = pdz / phl, vx = qdx / qhl, vz = qdz / qhl;
  const half = Math.sqrt(Math.max(0, (1 + ux * vx + uz * vz) / 2));
  if (half * MITER_MAX < 1) return null;
  const jx = ux + vx, jz = uz + vz, jl = Math.hypot(jx, jz);
  if (!(jl > 1e-9)) return null;
  const sx = -jz / jl, sz = jx / jl, scale = 1 / half;
  const tanPrev = (scale * (sx * ux + sz * uz)) / (phl / pl);
  const tanNext = (scale * (sx * vx + sz * vz)) / (qhl / ql);
  return { side: [sx, 0, sz], scale, tanPrev, tanNext };
}

/** Converts `'screen'` ribbons into mitered screen-width line segments so 3D arcs never pinch or flip. */
export function screenRibbonLines(ribbons: readonly GizmoRibbon[]): GizmoLine[] {
  const out: GizmoLine[] = [];
  let runStart = -1, runEnd = -1;
  for (let i = 0; i < ribbons.length; i++) {
    const l = ribbons[i]!;
    if (l.style.orientation !== 'screen') continue;
    if (i > runEnd || ribbons[runStart]?.chain !== l.chain || ribbons[runStart]?.style.orientation !== 'screen') {
      runStart = i; runEnd = i;
      while (runEnd + 1 < ribbons.length && ribbons[runEnd + 1]!.chain === l.chain && ribbons[runEnd + 1]!.style.orientation === 'screen') runEnd++;
    }
    const prev = i > runStart ? ribbons[i - 1]!.a : (l.flow === 'loop' && runEnd > runStart ? ribbons[runEnd]!.a : null);
    const next = i < runEnd ? ribbons[i + 1]!.b : (l.flow === 'loop' && runEnd > runStart ? ribbons[runStart]!.b : null);
    const w = l.color[3] > 0.5 ? l.style.minPx : Math.max(2.4, l.style.minPx * 0.72);
    out.push({ a: l.a, b: l.b, color: l.color, w, feather: 0.4, prev, next });
  }
  return out;
}

export interface PackedLines {
  data: Float32Array;
  count: number;
}

/** Packs screen-width line quads. Joins sharper than `MITER_MAX` drop their neighbour and fall back to square ends. */
export function packGizmoLines(lines: readonly GizmoLine[], out: Float32Array | null = null): PackedLines {
  const need = lines.length * LINE_VERTS * LINE_FLOATS;
  const data = out && out.length >= need ? out : new Float32Array(Math.max(need, (out?.length ?? 0) * 2, 64 * LINE_VERTS * LINE_FLOATS));
  let o = 0;
  for (const l of lines) {
    const a = l.a, b = l.b, c = l.color, w = l.w ?? DEFAULT_LINE_PX;
    const f = l.feather !== undefined && l.feather > 0 ? l.feather : LINE_FEATHER;
    const pa = l.prev && computeMiter({ a: l.prev, b: a }, l) ? l.prev : a;
    const nb = l.next && computeMiter(l, { a: b, b: l.next }) ? l.next : b;
    for (let k = 0; k < 12; k += 2) {
      data[o++] = a[0]; data[o++] = a[1]; data[o++] = a[2]; data[o++] = b[0]; data[o++] = b[1]; data[o++] = b[2];
      data[o++] = CORNERS[k]!; data[o++] = CORNERS[k + 1]!;
      data[o++] = c[0]; data[o++] = c[1]; data[o++] = c[2]; data[o++] = c[3];
      data[o++] = w; data[o++] = f;
      data[o++] = pa[0]; data[o++] = pa[1]; data[o++] = pa[2]; data[o++] = nb[0]; data[o++] = nb[1]; data[o++] = nb[2];
    }
  }
  return { data, count: lines.length * LINE_VERTS };
}

export interface PackedMesh {
  data: Float32Array;
  count: number;
  /** Chevrons emitted this frame. */
  arrows: number;
  /** First chevron vertex index. */
  arrowAt: number;
}

/** Chevron period: loops round the spacing so a whole number of chevrons fits the closed chain. */
export function ribbonPeriod(r: Pick<GizmoRibbon, 'style' | 'flow' | 'total'>): number {
  const sp = r.style.spacing;
  return r.flow === 'loop' && r.total > sp ? r.total / Math.round(r.total / sp) : sp;
}

function segLen(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

// Vertex staging: P(0-2) D(3-5) O(6-7) C(8-11) E(12) K(13) N(14-16) R(17-18) H(19-20) S(21-23) M(24-25).
const VX = new Float64Array(MESH_FLOATS);
function emit(data: Float32Array, o: number): number {
  for (let i = 0; i < MESH_FLOATS; i++) data[o + i] = VX[i]!;
  return o + MESH_FLOATS;
}
function setP(p: Vec3): void { VX[0] = p[0]; VX[1] = p[1]; VX[2] = p[2]; }
function setColor(c: GizmoRGBA): void { VX[8] = c[0]; VX[9] = c[1]; VX[10] = c[2]; VX[11] = c[3]; }
function setN(n: Vec3 | null): void { VX[14] = n ? n[0] : 0; VX[15] = n ? n[1] : 0; VX[16] = n ? n[2] : 0; }
function setS(s: Vec3 | null): void { VX[21] = s ? s[0] : 0; VX[22] = s ? s[1] : 0; VX[23] = s ? s[2] : 0; }
function setM(tanA: number, tanB: number): void { VX[24] = tanA; VX[25] = tanB; }

/** Packs translucent triangles, ground-flat ribbon bodies with XZ miters and round caps, and time-phased chevrons. */
export function packGizmoMesh(tris: readonly GizmoTri[], ribbons: readonly GizmoRibbon[], t: number, out: Float32Array | null = null): PackedMesh {
  let need = tris.length * 3;
  for (const r of ribbons) {
    const ln = segLen(r.a, r.b), H = r.style.width / 2;
    const lanes = r.flow === 'pingpong' ? 2 : 1;
    const body = r.style.orientation === 'screen' ? 0 : 6 + 2 * DISC_SEGS * 3;
    const extra = r.style.orientation === 'screen' ? 2 : 4 * H + 4;
    need += body + lanes * (Math.floor((ln + extra) / ribbonPeriod(r)) + 2) * ARROW_VERTS;
  }
  need *= MESH_FLOATS;
  const data = out && out.length >= need ? out : new Float32Array(Math.max(need, (out?.length ?? 0) * 2, 256 * MESH_FLOATS));
  let o = 0;
  VX.fill(0);
  VX[17] = -OPEN; VX[18] = OPEN;
  setS(null); setM(0, 0);
  for (const q of tris) {
    setColor(q.color);
    setN(q.n ? q.n[0] : null); setP(q.a); o = emit(data, o);
    setN(q.n ? q.n[1] : null); setP(q.b); o = emit(data, o);
    setN(q.n ? q.n[2] : null); setP(q.c); o = emit(data, o);
  }
  setN(null);
  VX[13] = 1;
  let runStart = -1, runEnd = -1;
  for (let i = 0; i < ribbons.length; i++) {
    const l = ribbons[i]!;
    if (l.style.orientation === 'screen') continue;
    if (i > runEnd || ribbons[runStart]?.chain !== l.chain || ribbons[runStart]?.style.orientation !== 'ground') {
      runStart = i; runEnd = i;
      while (runEnd + 1 < ribbons.length && ribbons[runEnd + 1]!.chain === l.chain && ribbons[runEnd + 1]!.style.orientation === 'ground') runEnd++;
    }
    const before = i > runStart ? ribbons[i - 1]! : (l.flow === 'loop' && runEnd > runStart ? ribbons[runEnd]! : null);
    const after = i < runEnd ? ribbons[i + 1]! : (l.flow === 'loop' && runEnd > runStart ? ribbons[runStart]! : null);
    const a = l.a, b = l.b, ln = segLen(a, b), k = ln > 1e-9 ? 1 / ln : 0;
    const dx = (b[0] - a[0]) * k, dy = (b[1] - a[1]) * k, dz = (b[2] - a[2]) * k;
    const H = l.style.width / 2;
    const segSide = groundSide(a, b);
    const ja = before ? computeGroundMiter(before, l) : null, jb = after ? computeGroundMiter(l, after) : null;
    VX[3] = dx; VX[4] = dy; VX[5] = dz;
    VX[19] = H; VX[20] = l.style.minPx * 0.5;
    setM(0, 0);
    setColor(l.color);
    for (let v = 0; v < 6; v++) {
      const far = v === 2 || v === 4 || v === 5, side = v === 1 || v === 2 || v === 4, j = far ? jb : ja;
      setS(j ? j.side : segSide);
      setP(far ? b : a); VX[6] = 0; VX[7] = (side ? H : -H) * (j ? j.scale : 1); VX[12] = side ? 1 : -1;
      o = emit(data, o);
    }
    setS(segSide);
    for (let end = 0; end < 2; end++) {
      if (end ? jb : ja) continue;
      setP(end ? b : a);
      for (let s = 0; s < DISC_SEGS; s++) {
        VX[6] = 0; VX[7] = 0; VX[12] = 0; o = emit(data, o);
        for (let e = 0; e < 2; e++) {
          const ang = ((s + e) / DISC_SEGS) * Math.PI;
          VX[6] = (end ? 1 : -1) * Math.sin(ang) * H; VX[7] = Math.cos(ang) * H; VX[12] = 1;
          o = emit(data, o);
        }
      }
    }
  }
  const arrowAt = o / MESH_FLOATS;
  let arrows = 0;
  for (let runA = 0; runA < ribbons.length; ) {
    const first = ribbons[runA]!;
    const orient = first.style.orientation;
    let runB = runA;
    while (runB + 1 < ribbons.length && ribbons[runB + 1]!.chain === first.chain && ribbons[runB + 1]!.style.orientation === orient) runB++;
    if (orient === 'screen') {
      const P = ribbonPeriod(first), total = first.total, both = first.flow === 'pingpong';
      const H = first.style.width / 2, margin = Math.min(0.24, total * 0.14);
      const phase = (((first.style.speed * t) % P) + P) % P;
      const w = H * 1.65, h = w * 0.9;
      setS(null); setM(0, 0);
      VX[17] = -OPEN; VX[18] = OPEN;
      VX[19] = w; VX[20] = Math.max(6.5, first.style.minPx * 1.95);
      for (let lane = 0; lane < (both ? 2 : 1); lane++) {
        const dir = lane ? -1 : 1, c = both ? (lane ? w * 0.5 : -w * 0.5) : 0;
        const depth = w * 1.25 * dir, thick = w * 0.72 * dir, firstPos = dir > 0 ? phase : P - phase;
        VX[13] = -((0.5 * Math.abs(thick) * h) / Math.hypot(depth, h) / w);
        for (let s = firstPos + Math.ceil((margin - firstPos) / P) * P; s <= total - margin; s += P) {
          let seg = first;
          for (let k = runA; k <= runB; k++) {
            const cand = ribbons[k]!;
            seg = cand;
            if (s <= cand.s + segLen(cand.a, cand.b) || k === runB) break;
          }
          const ln = segLen(seg.a, seg.b);
          if (ln < 1e-6) continue;
          const dx = (seg.b[0] - seg.a[0]) / ln, dy = (seg.b[1] - seg.a[1]) / ln, dz = (seg.b[2] - seg.a[2]) / ln;
          const at = Math.max(0, Math.min(ln, s - seg.s)), col = seg.color;
          VX[0] = seg.a[0] + dx * at; VX[1] = seg.a[1] + dy * at; VX[2] = seg.a[2] + dz * at;
          VX[3] = dx; VX[4] = dy; VX[5] = dz;
          VX[8] = col[0] + (1 - col[0]) * 0.28; VX[9] = col[1] + (1 - col[1]) * 0.28; VX[10] = col[2] + (1 - col[2]) * 0.28;
          VX[11] = Math.min(1, col[3] * 1.45);
          for (let side = -1; side <= 1; side += 2) {
            for (let v = 0; v < 6; v++) {
              const wv = WING_ALONG[v]!;
              VX[6] = wv === 0 ? 0 : wv === 1 ? -depth : wv === 2 ? -depth - thick : -thick;
              VX[7] = WING_OUT[v] ? c + side * h : c;
              VX[12] = wv < 2 ? 1 : -1;
              o = emit(data, o);
            }
          }
          arrows++;
        }
      }
      runA = runB + 1;
      continue;
    }
    for (let i = runA; i <= runB; i++) {
      const l = ribbons[i]!;
      const a = l.a, b = l.b, col = l.color, ln = segLen(a, b);
      if (ln < 1e-6) continue;
      const dx = (b[0] - a[0]) / ln, dy = (b[1] - a[1]) / ln, dz = (b[2] - a[2]) / ln;
      const before = i > runA ? ribbons[i - 1]! : (l.flow === 'loop' && runB > runA ? ribbons[runB]! : null);
      const after = i < runB ? ribbons[i + 1]! : (l.flow === 'loop' && runB > runA ? ribbons[runA]! : null);
      const ja = before ? computeGroundMiter(before, l) : null, jb = after ? computeGroundMiter(l, after) : null;
      const H = l.style.width / 2, P = ribbonPeriod(l), s0 = l.s, both = l.flow === 'pingpong';
      const tanA = ja ? ja.tanNext : 0, tanB = jb ? jb.tanPrev : 0;
      // Steep legs have unbounded miter slopes; the cap keeps both pads inside the 4H+4 buffer budget.
      const padA = ja ? Math.min(H * Math.abs(tanA), 2 * H + 1) : 0, padB = jb ? Math.min(H * Math.abs(tanB), 2 * H + 1) : 0;
      setS(groundSide(a, b)); setM(tanA, tanB);
      VX[3] = dx; VX[4] = dy; VX[5] = dz;
      VX[8] = col[0] + (1 - col[0]) * 0.72; VX[9] = col[1] + (1 - col[1]) * 0.72; VX[10] = col[2] + (1 - col[2]) * 0.72;
      VX[11] = Math.min(1, col[3] + 0.1);
      VX[19] = H; VX[20] = l.style.minPx * 0.5;
      const phase = (((l.style.speed * t) % P) + P) % P;
      for (let lane = 0; lane < (both ? 2 : 1); lane++) {
        const dir = lane ? -1 : 1, c = both ? (lane ? H / 2 : -H / 2) : 0, w = both ? H / 2 : H, h = w * CHEVRON_SPAN;
        const depth = w * 1.15 * dir, thick = w * 0.72 * dir, reach = Math.abs(depth) + Math.abs(thick);
        const firstPos = dir > 0 ? phase : P - phase;
        // Negative K marks a chevron for the dark outline in the fragment shader; |K| is the wing half-thickness ratio.
        VX[13] = -((0.5 * Math.abs(thick) * h) / Math.hypot(depth, h) / H);
        for (let s = firstPos + Math.ceil((s0 - padA - reach - firstPos) / P) * P; s < s0 + ln + padB + reach; s += P) {
          const lo = dir > 0 ? s - reach : s, hi = dir > 0 ? s : s + reach;
          if (hi <= s0 - padA || lo >= s0 + ln + padB) continue;
          const at = s - s0;
          VX[0] = a[0] + dx * at; VX[1] = a[1] + dy * at; VX[2] = a[2] + dz * at;
          VX[17] = -at; VX[18] = ln - at;
          for (let side = -1; side <= 1; side += 2) {
            for (let v = 0; v < 6; v++) {
              const wv = WING_ALONG[v]!;
              VX[6] = wv === 0 ? 0 : wv === 1 ? -depth : wv === 2 ? -depth - thick : -thick;
              VX[7] = WING_OUT[v] ? c + side * h : c;
              VX[12] = wv < 2 ? 1 : -1;
              o = emit(data, o);
            }
          }
          arrows++;
        }
      }
    }
    runA = runB + 1;
  }
  return { data, count: o / MESH_FLOATS, arrows, arrowAt };
}

export const GIZMO_LINES_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aA;
layout(location = 1) in vec3 aB;
layout(location = 2) in vec2 aM;
layout(location = 3) in vec4 aC;
layout(location = 4) in float aW;
layout(location = 5) in float aF;
layout(location = 6) in vec3 aP;
layout(location = 7) in vec3 aN;
uniform mat4 uVP;
uniform vec2 uViewport;
uniform float uAlpha;
uniform vec3 uEye;
uniform float uToEye;
out vec4 vC;
out float vSide;
out float vF;
vec3 nearer(vec3 p) { vec3 e = uEye - p; float l = length(e); return l > 1e-6 ? p + e / l * min(uToEye, l * 0.5) : p; }
void main() {
  vec4 ca = uVP * vec4(nearer(aA), 1.0), cb = uVP * vec4(nearer(aB), 1.0);
  const float E = 0.01;
  vC = vec4(aC.rgb, aC.a * uAlpha);
  vSide = aM.x;
  vF = max(aF, 1e-3);
  if (ca.w < E && cb.w < E) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  bool cut = ca.w < E || cb.w < E;
  if (ca.w < E) ca = mix(ca, cb, (E - ca.w) / (cb.w - ca.w));
  else if (cb.w < E) cb = mix(cb, ca, (E - cb.w) / (ca.w - cb.w));
  vec2 h = uViewport * 0.5, sa = ca.xy / ca.w * h, sb = cb.xy / cb.w * h, d = sb - sa;
  float L = length(d);
  d = L > 1e-4 ? d / L : vec2(1.0, 0.0);
  vec2 n = vec2(-d.y, d.x);
  bool far = aM.y > 0.5;
  vec4 c = far ? cb : ca;
  float hw = max(aW, 1.5) * 0.5;
  vec2 off = (n * aM.x + d * (far ? 1.0 : -1.0)) * hw;
  vec3 o = far ? aN : aP, e = far ? aB : aA;
  if (!cut && L > 1e-4 && distance(o, e) > 1e-9) {
    vec4 co = uVP * vec4(nearer(o), 1.0);
    if (co.w >= E) {
      vec2 so = co.xy / co.w * h, dn = far ? so - sb : sa - so;
      float ln = length(dn);
      vec2 t = ln > 1e-4 ? d + dn / ln : vec2(0.0);
      if (dot(t, t) > 1e-6) {
        t = normalize(t);
        vec2 m = vec2(-t.y, t.x);
        float dm = dot(m, n);
        if (dm >= ${(1 / MITER_MAX).toFixed(2)}) off = m * aM.x * hw / dm;
      }
    }
  }
  c.xy += off / h * c.w;
  gl_Position = c;
}`;

export const GIZMO_LINES_FS = `#version 300 es
precision highp float;
in vec4 vC;
in float vSide;
in float vF;
layout(location = 0) out vec4 o;
void main() {
  o = vec4(vC.rgb, vC.a * clamp((1.0 - abs(vSide)) / vF, 0.0, 1.0));
}`;

export const GIZMO_MESH_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aP;
layout(location = 1) in vec3 aD;
layout(location = 2) in vec2 aO;
layout(location = 3) in vec4 aC;
layout(location = 4) in float aE;
layout(location = 5) in float aK;
layout(location = 6) in vec3 aN;
layout(location = 7) in vec2 aR;
layout(location = 8) in vec2 aH;
layout(location = 9) in vec3 aS;
layout(location = 10) in vec2 aM;
uniform mat4 uVP;
uniform vec2 uViewport;
uniform vec3 uEye;
uniform float uFocal;
uniform float uAlpha;
uniform float uToEye;
out vec4 vC;
out float vE;
out float vK;
out float vHalfPx;
out vec3 vN;
out vec3 vW;
out vec2 vClip;
vec3 nearer(vec3 p) { vec3 e = uEye - p; float l = length(e); return l > 1e-6 ? p + e / l * min(uToEye, l * 0.5) : p; }
void main() {
  float k = 1.0, fade = 1.0;
  vHalfPx = 1.0;
  if (abs(aK) > 0.0 && dot(aS, aS) < 0.25) {
    vec3 pNear = nearer(aP);
    vec4 cp = uVP * vec4(pNear, 1.0);
    if (cp.w <= 0.01) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vC = vec4(0.0); vE = 0.0; vK = 0.0; vHalfPx = 1.0; vN = vec3(0.0); vW = aP; vClip = vec2(-1.0);
      return;
    }
    vec4 cd = uVP * vec4(aD, 0.0);
    vec2 hvp = uViewport * 0.5;
    vec2 ds = (cd.xy * cp.w - cp.xy * cd.w) / (cp.w * cp.w) * hvp;
    float dsl = length(ds), pxPerM = uFocal / max(cp.w, 1e-3);
    fade = smoothstep(0.05, 0.20, dsl / max(pxPerM, 1e-3));
    vec2 t2 = dsl > 1e-4 ? ds / dsl : vec2(1.0, 0.0), n2 = vec2(-t2.y, t2.x);
    if (aH.x > 0.0) {
      float px = aH.x * pxPerM;
      k = max(1.0, aH.y / max(px, 1e-6));
      vHalfPx = max(px * k, 1.0);
    }
    cp.xy += ((t2 * aO.x + n2 * aO.y) * (pxPerM * k) / hvp) * cp.w;
    gl_Position = cp;
    vW = pNear;
    vClip = vec2(1.0);
  } else {
    vec4 cp = uVP * vec4(aP, 1.0);
    if (aH.x > 0.0) {
      float px = aH.x * uFocal / max(cp.w, 1e-3);
      k = max(1.0, aH.y / max(px, 1e-6));
      vHalfPx = max(px * k, 1.0);
    }
    float al = aO.x * k, ac = aO.y * k;
    vec3 p = aP + aD * al + aS * ac;
    gl_Position = uVP * vec4(nearer(p), 1.0);
    vW = p;
    vClip = vec2(al - ac * aM.x - aR.x, aR.y - (al - ac * aM.y));
  }
  vC = vec4(aC.rgb, aC.a * uAlpha * fade);
  vE = aE;
  vK = aK;
  vN = aN;
}`;

export const GIZMO_MESH_FS = `#version 300 es
precision highp float;
in vec4 vC;
in float vE;
in float vK;
in float vHalfPx;
in vec3 vN;
in vec3 vW;
in vec2 vClip;
uniform vec3 uEye;
uniform vec3 uLight;
layout(location = 0) out vec4 o;
void main() {
  if (vClip.x < 0.0 || vClip.y < 0.0) discard;
  float k = abs(vK), d = (1.0 - abs(vE)) * k * vHalfPx;
  vec3 rgb = vC.rgb;
  float a = vC.a;
  if (vK > 0.0) {
    float rail = 1.0 - smoothstep(0.9, 2.0, d);
    rgb = mix(rgb, mix(rgb, vec3(1.0), 0.22), rail);
    a *= mix(0.24, 0.86, rail);
  } else if (vK < 0.0) {
    rgb = mix(rgb * 0.55, rgb, smoothstep(0.15, 0.75, d));
  }
  float nl = length(vN);
  if (nl > 0.5) {
    vec3 v = normalize(uEye - vW), n = vN / nl;
    if (dot(n, v) < 0.0) n = -n;
    float rim = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.0);
    rgb = rgb * (0.55 + 0.45 * max(dot(n, uLight), 0.0)) + vec3(0.22 * rim);
    a = min(1.0, a * (1.0 + 1.6 * rim));
  }
  o = vec4(rgb, a * (k > 0.0 ? clamp(d + 0.5, 0.0, 1.0) : 1.0));
}`;

export interface GizmoView {
  vp: Float32Array;
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  /** CSS pixel viewport size; line widths and ribbon minimums are in CSS pixels. */
  viewport: readonly [number, number];
  /** `(height * 0.5) / tan(fovY * 0.5)`. */
  focal: number;
  timeSec: number;
  occlusion: OverlayOcclusion;
}

export interface GizmoDrawResult {
  drawCalls: number;
  lineVerts: number;
  meshVerts: number;
  arrows: number;
  passes: number;
}

type AttribSpec = readonly (readonly [number, number])[];
const LINE_ATTRIBS: AttribSpec = [[3, 0], [3, 12], [2, 24], [4, 32], [1, 48], [1, 52], [3, 56], [3, 68]];
const MESH_ATTRIBS: AttribSpec = [[3, 0], [3, 12], [2, 24], [4, 32], [1, 48], [1, 52], [3, 56], [2, 68], [2, 76], [3, 84], [2, 96]];

/** Camera-space key light: up, slightly left, and toward the viewer, expressed in world space for the left-handed camera. */
export function gizmoLightDir(right: Vec3, up: Vec3, forward: Vec3): Vec3 {
  const l: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c++) l[c] = -0.45 * right[c]! + 0.75 * up[c]! - 0.8 * forward[c]!;
  const n = Math.hypot(l[0], l[1], l[2]) || 1;
  return [l[0] / n, l[1] / n, l[2] / n];
}

export class ViewportGizmoPass {
  private readonly gl: WebGL2RenderingContext;
  private readonly lineProg: WebGLProgram;
  private readonly meshProg: WebGLProgram;
  private readonly lu: Record<string, WebGLUniformLocation | null> = {};
  private readonly mu: Record<string, WebGLUniformLocation | null> = {};
  private readonly lineVao: WebGLVertexArrayObject;
  private readonly lineVbo: ShadowBuffer;
  private readonly meshVao: WebGLVertexArrayObject;
  private readonly meshVbo: ShadowBuffer;
  private lineData: Float32Array | null = null;
  private meshData: Float32Array | null = null;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.lineProg = linkProgram(gl, GIZMO_LINES_VS, GIZMO_LINES_FS);
    this.meshProg = linkProgram(gl, GIZMO_MESH_VS, GIZMO_MESH_FS);
    for (const n of ['uVP', 'uViewport', 'uAlpha', 'uEye', 'uToEye']) this.lu[n] = gl.getUniformLocation(this.lineProg, n);
    for (const n of ['uVP', 'uViewport', 'uEye', 'uFocal', 'uAlpha', 'uToEye', 'uLight']) this.mu[n] = gl.getUniformLocation(this.meshProg, n);
    const [lineVao, lineVbo] = this.makeVao(LINE_ATTRIBS, LINE_FLOATS * 4);
    const [meshVao, meshVbo] = this.makeVao(MESH_ATTRIBS, MESH_FLOATS * 4);
    this.lineVao = lineVao;
    this.lineVbo = new ShadowBuffer(gl, lineVbo);
    this.meshVao = meshVao;
    this.meshVbo = new ShadowBuffer(gl, meshVbo);
  }

  /** Returns null when the overlay shaders fail to build, so overlays fall back to the 1px line path. */
  static tryCreate(gl: WebGL2RenderingContext): ViewportGizmoPass | null {
    try {
      return new ViewportGizmoPass(gl);
    } catch (err) {
      console.warn('Overlay gizmo pass unavailable; using 1px overlay lines.', err);
      return null;
    }
  }

  private makeVao(attribs: AttribSpec, stride: number): [WebGLVertexArrayObject, WebGLBuffer] {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error('Gizmo pass buffers unavailable');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    attribs.forEach(([size, offset], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset);
    });
    gl.bindVertexArray(null);
    return [vao, vbo];
  }

  private upload(vao: WebGLVertexArrayObject, vbo: ShadowBuffer, data: Float32Array, floats: number): void {
    this.gl.bindVertexArray(vao);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, vbo.buffer);
    vbo.write(data, floats);
  }

  draw(scene: GizmoScene, view: GizmoView): GizmoDrawResult {
    const result: GizmoDrawResult = { drawCalls: 0, lineVerts: 0, meshVerts: 0, arrows: 0, passes: 0 };
    if (this.disposed) return result;
    const arcLines = screenRibbonLines(scene.ribbons);
    const lp = packGizmoLines(arcLines.length ? [...scene.lines, ...arcLines] : scene.lines, this.lineData);
    this.lineData = lp.data;
    const mp = packGizmoMesh(scene.tris, scene.ribbons, view.timeSec, this.meshData);
    this.meshData = mp.data;
    result.lineVerts = lp.count;
    result.meshVerts = mp.count;
    result.arrows = mp.arrows;
    if (!lp.count && !mp.count) return result;

    const gl = this.gl;
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (lp.count) this.upload(this.lineVao, this.lineVbo, lp.data, lp.count * LINE_FLOATS);
    if (mp.count) this.upload(this.meshVao, this.meshVbo, mp.data, mp.count * MESH_FLOATS);
    const light = gizmoLightDir(view.right, view.up, view.forward);
    for (const pass of gizmoPassesFor(view.occlusion)) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(pass.depth === 'less' ? gl.LESS : gl.GEQUAL);
      if (lp.count) {
        const U = this.lu;
        gl.useProgram(this.lineProg);
        gl.uniformMatrix4fv(U.uVP!, false, view.vp);
        gl.uniform2f(U.uViewport!, view.viewport[0], view.viewport[1]);
        gl.uniform1f(U.uAlpha!, pass.alpha);
        gl.uniform3f(U.uEye!, view.eye[0], view.eye[1], view.eye[2]);
        gl.uniform1f(U.uToEye!, pass.toEye);
        gl.bindVertexArray(this.lineVao);
        gl.drawArrays(gl.TRIANGLES, 0, lp.count);
        result.drawCalls++;
      }
      if (mp.count) {
        const U = this.mu;
        gl.useProgram(this.meshProg);
        gl.uniformMatrix4fv(U.uVP!, false, view.vp);
        gl.uniform2f(U.uViewport!, view.viewport[0], view.viewport[1]);
        gl.uniform3f(U.uEye!, view.eye[0], view.eye[1], view.eye[2]);
        gl.uniform1f(U.uFocal!, view.focal);
        gl.uniform1f(U.uAlpha!, pass.alpha);
        gl.uniform1f(U.uToEye!, pass.toEye);
        gl.uniform3f(U.uLight!, light[0], light[1], light[2]);
        gl.bindVertexArray(this.meshVao);
        gl.drawArrays(gl.TRIANGLES, 0, mp.count);
        result.drawCalls++;
      }
      result.passes++;
    }
    gl.bindVertexArray(null);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    return result;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    gl.deleteBuffer(this.lineVbo.buffer);
    gl.deleteVertexArray(this.lineVao);
    gl.deleteProgram(this.lineProg);
    gl.deleteBuffer(this.meshVbo.buffer);
    gl.deleteVertexArray(this.meshVao);
    gl.deleteProgram(this.meshProg);
  }
}
