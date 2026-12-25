import type { Vec3 } from '@astrolabe/core';

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const BADGE_PAD = 4;
const BADGE_GAP = 8;
const BADGE_MAX_NUDGE = 160;
/** Anchors farther than this outside the view belong to objects that are not on screen. */
const BADGE_OFFSCREEN_MARGIN = 32;

function rectHitsBadge(cx: number, cy: number, halfW: number, halfH: number, r: ScreenRect): boolean {
  return (
    cx + halfW > r.x - BADGE_PAD &&
    cx - halfW < r.x + r.w + BADGE_PAD &&
    cy + halfH > r.y - BADGE_PAD &&
    cy - halfH < r.y + r.h + BADGE_PAD
  );
}

/** Places a projected world badge clear of docked HUD panels and peer markers, or hides it when buried under HUD. */
export function resolveBadgePlacement(
  anchorX: number,
  anchorY: number,
  badgeW: number,
  badgeH: number,
  viewW: number,
  viewH: number,
  occludedRects: readonly ScreenRect[],
  softAvoidRects: readonly ScreenRect[] = [],
): { x: number; y: number } | null {
  const edge = BADGE_OFFSCREEN_MARGIN;
  if (anchorX < -edge || anchorX > viewW + edge || anchorY < -edge || anchorY > viewH + edge) return null;
  for (const r of occludedRects) {
    if (
      anchorX >= r.x - BADGE_PAD &&
      anchorX <= r.x + r.w + BADGE_PAD &&
      anchorY >= r.y - BADGE_PAD &&
      anchorY <= r.y + r.h + BADGE_PAD
    ) {
      return null;
    }
  }
  const halfW = badgeW * 0.5;
  const halfH = badgeH * 0.5;
  const minX = halfW + BADGE_GAP;
  const maxX = Math.max(minX, viewW - halfW - BADGE_GAP);
  const minY = halfH + BADGE_GAP;
  const maxY = Math.max(minY, viewH - halfH - BADGE_GAP);
  const cx = Math.max(minX, Math.min(maxX, anchorX));
  const cy = Math.max(minY, Math.min(maxY, anchorY));

  const allAvoid = softAvoidRects.length > 0 ? [...occludedRects, ...softAvoidRects] : occludedRects;
  const hit = allAvoid.find((r) => rectHitsBadge(cx, cy, halfW, halfH, r));
  if (!hit) return { x: cx, y: cy };

  const candidates: Array<{ x: number; y: number }> = [
    { x: hit.x + hit.w + BADGE_GAP + halfW, y: cy },
    { x: hit.x - BADGE_GAP - halfW, y: cy },
    { x: cx, y: hit.y + hit.h + BADGE_GAP + halfH },
    { x: cx, y: hit.y - BADGE_GAP - halfH },
  ];
  for (const dy of [-28, 28, -52, 52, -76, 76]) {
    for (const dx of [0, -48, 48, -96, 96]) {
      candidates.push({ x: cx + dx, y: cy + dy });
    }
  }
  for (const dx of [-64, 64, -120, 120]) {
    candidates.push({ x: cx + dx, y: cy });
  }
  let best: { x: number; y: number; dist: number } | null = null;
  for (const cand of candidates) {
    if (
      cand.x - halfW < BADGE_GAP ||
      cand.x + halfW > viewW - BADGE_GAP ||
      cand.y - halfH < BADGE_GAP ||
      cand.y + halfH > viewH - BADGE_GAP
    ) {
      continue;
    }
    if (allAvoid.some((r) => rectHitsBadge(cand.x, cand.y, halfW, halfH, r))) continue;
    const dist = Math.hypot(cand.x - anchorX, cand.y - anchorY);
    if (dist <= BADGE_MAX_NUDGE && (!best || dist < best.dist)) {
      best = { x: cand.x, y: cand.y, dist };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** Native system sans stack for every canvas HUD label. */
export const HUD_FONT_SANS = '"Segoe UI", system-ui, -apple-system, sans-serif';

export function projectPoint(p: Vec3, vp: Float32Array, w: number, h: number): [number, number, number] | null {
  const cx = vp[0]! * p[0] + vp[4]! * p[1] + vp[8]! * p[2] + vp[12]!;
  const cy = vp[1]! * p[0] + vp[5]! * p[1] + vp[9]! * p[2] + vp[13]!;
  const cz = vp[2]! * p[0] + vp[6]! * p[1] + vp[10]! * p[2] + vp[14]!;
  const cw = vp[3]! * p[0] + vp[7]! * p[1] + vp[11]! * p[2] + vp[15]!;
  if (cw <= 0.1) return null;
  return [((cx / cw) * 0.5 + 0.5) * w, (0.5 - (cy / cw) * 0.5) * h, cz / cw];
}
