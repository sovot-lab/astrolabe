import { listAllNodes, type AstrolabeDocument, type Vec3 } from '@astrolabe/core';
import { parentBlockOf, type SpatialWorld } from '@astrolabe/spatial';
import type { ScreenRect } from './hudPrimitives.ts';

export interface FramingBounds {
  min: Vec3;
  max: Vec3;
}

export interface HudMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const EDGE_SLOP_PX = 12;
const MAX_MARGIN_FRACTION = 0.4;
const FRAME_PAD_PX = 24;

/** Node-origin bounds, used only when no mesh has been built for the document yet. */
export function nodeOriginBounds(doc: AstrolabeDocument, hiddenBlockIds?: ReadonlySet<string>): FramingBounds | null {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const n of listAllNodes(doc)) {
    if (n.kind === 'room' || n.kind === 'block' || n.kind === 'stage') continue;
    if (hiddenBlockIds && hiddenBlockIds.size > 0 && hiddenBlockIds.has(parentBlockOf(doc, n))) continue;
    for (let a = 0; a < 3; a++) {
      if (n.t[a]! < min[a]!) min[a] = n.t[a]!;
      if (n.t[a]! > max[a]!) max[a] = n.t[a]!;
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

/** Visible mesh vertex bounds (hidden border caps excluded), falling back to node origins. */
export function computeFramingBounds(
  doc: AstrolabeDocument,
  world: SpatialWorld | null,
  hiddenBlockIds?: ReadonlySet<string>,
): FramingBounds {
  const mesh = world?.documentMeshBounds(doc, { hiddenParentBlockIds: hiddenBlockIds });
  return mesh ?? nodeOriginBounds(doc, hiddenBlockIds) ?? { min: [0, 0, 0], max: [40, 5, 25] };
}

/** Screen margins covered by HUD panels docked against a viewport edge. */
export function hudMarginsFromRects(rects: readonly ScreenRect[], w: number, h: number): HudMargins {
  const m: HudMargins = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const r of rects) {
    const tall = r.h >= h * 0.35;
    const wide = r.w >= w * 0.35;
    if (tall && r.x <= EDGE_SLOP_PX) m.left = Math.max(m.left, r.x + r.w);
    else if (tall && r.x + r.w >= w - EDGE_SLOP_PX) m.right = Math.max(m.right, w - r.x);
    else if (wide && r.y <= EDGE_SLOP_PX) m.top = Math.max(m.top, r.y + r.h);
    else if (wide && r.y + r.h >= h - EDGE_SLOP_PX) m.bottom = Math.max(m.bottom, h - r.y);
  }
  m.left = Math.min(m.left, w * MAX_MARGIN_FRACTION);
  m.right = Math.min(m.right, w * MAX_MARGIN_FRACTION);
  m.top = Math.min(m.top, h * MAX_MARGIN_FRACTION);
  m.bottom = Math.min(m.bottom, h * MAX_MARGIN_FRACTION);
  return m;
}

/**
 * Orbit distance that fits the bounds inside the viewport area left clear by HUD margins, for a camera
 * at `pitch` with vertical field of view `fovYRad`. The horizontal footprint and the pitched vertical
 * extent are fitted separately so flat multi-block dungeons do not frame from needlessly far away.
 */
export function fitOrbitDistance(
  b: FramingBounds,
  fovYRad: number,
  w: number,
  h: number,
  pitch: number,
  margins: HudMargins = { left: 0, right: 0, top: 0, bottom: 0 },
): number {
  const usableW = Math.max(80, w - margins.left - margins.right - FRAME_PAD_PX * 2);
  const usableH = Math.max(80, h - margins.top - margins.bottom - FRAME_PAD_PX * 2);
  const tanV = Math.tan(fovYRad / 2) * (usableH / Math.max(1, h));
  const tanH = Math.tan(fovYRad / 2) * (usableW / Math.max(1, h));
  const sx = b.max[0] - b.min[0];
  const sy = b.max[1] - b.min[1];
  const sz = b.max[2] - b.min[2];
  const footprint = Math.hypot(sx, sz) * 0.5;
  const pitchAbs = Math.abs(pitch);
  const halfV = 0.5 * (Math.hypot(sx, sz) * Math.sin(pitchAbs) + sy * Math.cos(pitchAbs));
  const depthSlack = footprint * Math.cos(pitchAbs) * 0.35;
  return Math.max(footprint / Math.max(1e-3, tanH), halfV / Math.max(1e-3, tanV)) + depthSlack;
}

/** Screen-space offset (pixels, +x right, +y down) of the clear area's centre from the viewport centre. */
export function clearAreaCentreOffset(margins: HudMargins): { dx: number; dy: number } {
  return { dx: (margins.left - margins.right) * 0.5, dy: (margins.top - margins.bottom) * 0.5 };
}
