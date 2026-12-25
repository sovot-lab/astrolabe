import {
  describeClassicAction,
  listAllNodes,
  type ActionLinkComponent,
  type AmbientSoundComponent,
  type AstrolabeDocument,
  type LightComponent,
  type PortalLinkComponent,
  type ScenarioBeatComponent,
  type Vec3,
} from '@astrolabe/core';
import { isClassicTeleportAction, type SpatialWorld } from '@astrolabe/spatial';
import type { OverlayOcclusion } from './gizmoPass.ts';
import {
  DEFAULT_MARKER_PALETTE,
  DEFAULT_MARKER_STYLE,
  getViewportThemePalette,
  hexToRgba,
  type MarkerPalette,
  type MarkerSemantic,
  type MarkerStyle,
} from './markerThemes.ts';
import { createOverlayNodeFilter, type OverlayClip } from './overlayClip.ts';
import { HUD_FONT_SANS, projectPoint, resolveBadgePlacement, type ScreenRect } from './hudPrimitives.ts';

export type MarkerGlyphKind = MarkerSemantic;
export type MarkerLodTier = 'full' | 'compact' | 'dot';

export interface MarkerLodDecision {
  tier: MarkerLodTier;
  scale: number;
  alphaScale: number;
  showLabel: boolean;
  allowSpiralOffset: boolean;
}

const PRIMARY_LANDMARK_KINDS = new Set<MarkerGlyphKind>(['spawn', 'exit', 'portal', 'teleport', 'scenario', 'script']);

function lerpNum(a: number, b: number, t: number): number {
  const k = Math.max(0, Math.min(1, t));
  return a + (b - a) * k;
}

/**
 * Computes distance- and density-aware badge LOD so zoomed-out dungeon overviews
 * keep landmarks legible while collapsing dense lights/mobs/loot into anchored dots.
 */
export function computeMarkerLod(
  kind: MarkerGlyphKind,
  focused: boolean,
  distM: number,
  totalCount: number,
): MarkerLodDecision {
  if (focused) {
    return { tier: 'full', scale: 1, alphaScale: 1, showLabel: true, allowSpiralOffset: true };
  }
  if (PRIMARY_LANDMARK_KINDS.has(kind)) {
    if (distM <= 36) {
      return { tier: 'full', scale: 1, alphaScale: 1, showLabel: true, allowSpiralOffset: true };
    }
    if (distM <= 105) {
      const t = (distM - 36) / (105 - 36);
      return {
        tier: 'full',
        scale: lerpNum(1.0, 0.78, t),
        alphaScale: 0.96,
        showLabel: kind === 'spawn' || kind === 'exit' || kind === 'portal' || totalCount <= 20,
        allowSpiralOffset: true,
      };
    }
    return {
      tier: 'compact',
      scale: 0.72,
      alphaScale: 0.9,
      showLabel: kind === 'spawn' || kind === 'exit',
      allowSpiralOffset: false,
    };
  }
  const dense = totalCount > 20;
  const fullMax = dense ? 20 : 42;
  const compactMax = dense ? 38 : 72;
  if (distM <= fullMax) {
    return { tier: 'full', scale: 1, alphaScale: 1, showLabel: true, allowSpiralOffset: !dense };
  }
  if (distM <= compactMax) {
    const t = (distM - fullMax) / Math.max(1, compactMax - fullMax);
    return {
      tier: 'compact',
      scale: lerpNum(0.76, 0.56, t),
      alphaScale: lerpNum(0.84, 0.62, t),
      showLabel: false,
      allowSpiralOffset: false,
    };
  }
  return { tier: 'dot', scale: 1, alphaScale: 0.72, showLabel: false, allowSpiralOffset: false };
}

export interface Classic199Info {
  kind: MarkerGlyphKind;
  label: string;
  stroke: string;
}

/** Alpha applied to wall-occluded 2D HUD badges when `occlusion === 'xray'`. */
export const OCCLUDED_BADGE_ALPHA = 0.34;
export const OCCLUDED_BADGE_HIGH_CONTRAST_ALPHA = 0.5;

const PARCHMENT = '#F5F0E6';
const HALO = '#161412';

export function classifyClassic199Record(
  record: number,
  palette: MarkerPalette = DEFAULT_MARKER_PALETTE,
): Classic199Info {
  const markers = getViewportThemePalette(palette).markers;
  switch (record) {
    case 10: return { kind: 'spawn', label: 'Start', stroke: markers.spawn.accent };
    case 8: return { kind: 'exit', label: 'Exit', stroke: markers.exit.accent };
    case 11: return { kind: 'scenario', label: 'Quest', stroke: markers.scenario.accent };
    case 15:
    case 16: return { kind: 'monster', label: 'Mob', stroke: markers.monster.accent };
    case 18: return { kind: 'questItem', label: 'Item', stroke: markers.questItem.accent };
    case 19: return { kind: 'treasure', label: 'Loot', stroke: markers.treasure.accent };
    case 20: return { kind: 'teleport', label: 'Warp', stroke: markers.teleport.accent };
    default: return { kind: 'marker', label: `199.${record}`, stroke: markers.marker.accent };
  }
}

export interface OcclusionRayOptions {
  sliceEnabled?: boolean;
  sliceY?: number;
  sliceMinY?: number;
  isolateLevel?: boolean;
  cullBackfaces?: boolean;
  soloParentBlockId?: string | null;
  hiddenParentBlockIds?: ReadonlySet<string>;
}

/** Ray results for one scene and one view. A rebuilt scene is a new SpatialWorld, so it starts empty. */
const occlusionCache = new WeakMap<SpatialWorld, { view: string; hits: Map<string, boolean> }>();

/** Tests whether solid world geometry lies between the camera eye and a badge's 3D anchor. */
export function createOcclusionTester(
  eye: Vec3,
  world: SpatialWorld,
  rayOpts: OcclusionRayOptions = {},
): (worldPos: Vec3) => boolean {
  const { hiddenParentBlockIds, ...clip } = rayOpts;
  const view = JSON.stringify([eye, clip, [...(hiddenParentBlockIds ?? [])].sort()]);
  let entry = occlusionCache.get(world);
  if (!entry || entry.view !== view) occlusionCache.set(world, (entry = { view, hits: new Map() }));
  const { hits } = entry;
  return (worldPos: Vec3) => {
    const key = `${worldPos[0]},${worldPos[1]},${worldPos[2]}`;
    const known = hits.get(key);
    if (known !== undefined) return known;
    const dx = worldPos[0] - eye[0];
    const dy = worldPos[1] - eye[1];
    const dz = worldPos[2] - eye[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.35) return false;
    const hit = world.raycast(eye, [dx / dist, dy / dist, dz / dist], {
      ...rayOpts,
      includeShell: true,
      includeBillboards: false,
      excludeEditorOnly: true,
      maxDist: dist - 0.35,
    });
    hits.set(key, Boolean(hit));
    return Boolean(hit);
  };
}

function traceGlyph(
  ctx: CanvasRenderingContext2D,
  kind: MarkerGlyphKind,
  cx: number,
  cy: number,
  s: number,
): void {
  ctx.beginPath();
  if (kind === 'spawn') {
    ctx.moveTo(cx - 4.2 * s, cy + 3.0 * s);
    ctx.lineTo(cx, cy - 1.2 * s);
    ctx.lineTo(cx + 4.2 * s, cy + 3.0 * s);
    ctx.moveTo(cx - 3.6 * s, cy - 0.5 * s);
    ctx.lineTo(cx, cy - 4.2 * s);
    ctx.lineTo(cx + 3.6 * s, cy - 0.5 * s);
  } else if (kind === 'exit') {
    ctx.moveTo(cx - 4.2 * s, cy);
    ctx.lineTo(cx + 3.2 * s, cy);
    ctx.moveTo(cx - 0.2 * s, cy - 3.8 * s);
    ctx.lineTo(cx + 3.8 * s, cy);
    ctx.lineTo(cx - 0.2 * s, cy + 3.8 * s);
    ctx.moveTo(cx - 4.4 * s, cy - 4.2 * s);
    ctx.lineTo(cx - 4.4 * s, cy + 4.2 * s);
  } else if (kind === 'portal') {
    ctx.moveTo(cx - 4.2 * s, cy + 4.4 * s);
    ctx.lineTo(cx - 4.2 * s, cy - 0.4 * s);
    ctx.arc(cx, cy - 0.4 * s, 4.2 * s, Math.PI, 0);
    ctx.lineTo(cx + 4.2 * s, cy + 4.4 * s);
    ctx.closePath();
    ctx.moveTo(cx - 2.4 * s, cy + 1.2 * s);
    ctx.lineTo(cx + 2.0 * s, cy + 1.2 * s);
    ctx.moveTo(cx + 0.2 * s, cy - 0.6 * s);
    ctx.lineTo(cx + 2.2 * s, cy + 1.2 * s);
    ctx.lineTo(cx + 0.2 * s, cy + 3.0 * s);
  } else if (kind === 'teleport') {
    ctx.arc(cx, cy, 5.0 * s, 0, Math.PI * 2);
    ctx.moveTo(cx, cy - 3.4 * s);
    ctx.lineTo(cx + 1.1 * s, cy - 1.1 * s);
    ctx.lineTo(cx + 3.4 * s, cy);
    ctx.lineTo(cx + 1.1 * s, cy + 1.1 * s);
    ctx.lineTo(cx, cy + 3.4 * s);
    ctx.lineTo(cx - 1.1 * s, cy + 1.1 * s);
    ctx.lineTo(cx - 3.4 * s, cy);
    ctx.lineTo(cx - 1.1 * s, cy - 1.1 * s);
    ctx.closePath();
  } else if (kind === 'light') {
    ctx.arc(cx, cy, 2.3 * s, 0, Math.PI * 2);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r0 = 3.9 * s;
      const r1 = (i % 2 === 0 ? 6.5 : 5.1) * s;
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    }
  } else if (kind === 'sound') {
    ctx.moveTo(cx - 4.8 * s, cy - 2.0 * s);
    ctx.lineTo(cx - 2.3 * s, cy - 2.0 * s);
    ctx.lineTo(cx + 0.8 * s, cy - 4.8 * s);
    ctx.lineTo(cx + 0.8 * s, cy + 4.8 * s);
    ctx.lineTo(cx - 2.3 * s, cy + 2.0 * s);
    ctx.lineTo(cx - 4.8 * s, cy + 2.0 * s);
    ctx.closePath();
  } else if (kind === 'script') {
    ctx.moveTo(cx + 1.6 * s, cy - 6.0 * s);
    ctx.lineTo(cx - 3.6 * s, cy + 0.4 * s);
    ctx.lineTo(cx + 0.4 * s, cy + 0.4 * s);
    ctx.lineTo(cx - 1.6 * s, cy + 6.0 * s);
    ctx.lineTo(cx + 3.6 * s, cy - 0.4 * s);
    ctx.lineTo(cx - 0.4 * s, cy - 0.4 * s);
    ctx.closePath();
  } else if (kind === 'scenario' || kind === 'questItem') {
    ctx.moveTo(cx, cy - 4.4 * s);
    ctx.lineTo(cx + 4.4 * s, cy);
    ctx.lineTo(cx, cy + 4.4 * s);
    ctx.lineTo(cx - 4.4 * s, cy);
    ctx.closePath();
  } else if (kind === 'monster') {
    ctx.moveTo(cx - 4.5 * s, cy - 4.5 * s);
    ctx.lineTo(cx + 4.5 * s, cy + 4.5 * s);
    ctx.moveTo(cx + 4.5 * s, cy - 4.5 * s);
    ctx.lineTo(cx - 4.5 * s, cy + 4.5 * s);
    ctx.moveTo(cx - 2.2 * s, cy + 4.5 * s);
    ctx.lineTo(cx - 4.5 * s, cy + 2.2 * s);
    ctx.moveTo(cx + 2.2 * s, cy + 4.5 * s);
    ctx.lineTo(cx + 4.5 * s, cy + 2.2 * s);
  } else if (kind === 'treasure') {
    ctx.moveTo(cx - 5.0 * s, cy - 3.2 * s);
    ctx.lineTo(cx + 5.0 * s, cy - 3.2 * s);
    ctx.lineTo(cx + 5.0 * s, cy + 4.0 * s);
    ctx.lineTo(cx - 5.0 * s, cy + 4.0 * s);
    ctx.closePath();
    ctx.moveTo(cx - 5.0 * s, cy - 0.2 * s);
    ctx.lineTo(cx + 5.0 * s, cy - 0.2 * s);
    ctx.moveTo(cx - 1.0 * s, cy - 1.0 * s);
    ctx.lineTo(cx + 1.0 * s, cy - 1.0 * s);
    ctx.lineTo(cx + 1.0 * s, cy + 1.6 * s);
    ctx.lineTo(cx - 1.0 * s, cy + 1.6 * s);
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, 2.8 * s, 0, Math.PI * 2);
  }
}

/** Draws a crisp vector icon centered at `(cx, cy)` on a 2D overlay canvas. */
export function drawMarkerVectorGlyph(
  ctx: CanvasRenderingContext2D,
  kind: MarkerGlyphKind,
  cx: number,
  cy: number,
  color: string,
  scale = 1,
  haloColor: string | null = null,
  haloWidth = 0,
): void {
  ctx.save?.();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (kind === 'script' || kind === 'questItem' || kind === 'marker') {
    traceGlyph(ctx, kind, cx, cy, scale);
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fill();
  } else if (kind === 'light') {
    ctx.beginPath();
    ctx.arc(cx, cy, 2.7 * scale, 0, Math.PI * 2);
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const r0 = 4.2 * scale;
      const r1 = (i % 2 === 0 ? 7.0 : 5.4) * scale;
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    }
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth + 1.2 * scale;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.65 * scale;
    ctx.stroke();
  } else if (kind === 'sound') {
    traceGlyph(ctx, kind, cx, cy, scale);
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 0.9 * scale, cy, 3.0 * scale, -0.78, 0.78);
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth + 1.0 * scale;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 * scale;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + 0.9 * scale, cy, 5.2 * scale, -0.78, 0.78);
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth + 1.0 * scale;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.35 * scale;
    ctx.stroke();
  } else {
    traceGlyph(ctx, kind, cx, cy, scale);
    if (haloColor) {
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = haloWidth + 1.0 * scale;
      ctx.stroke();
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = (kind === 'treasure' ? 1.55 : 1.75) * scale;
    ctx.stroke();
  }
  ctx.restore?.();
}

function traceSilhouette(
  ctx: CanvasRenderingContext2D,
  kind: MarkerGlyphKind,
  cx: number,
  cy: number,
  w: number,
  h: number,
  scale: number,
  hasLabel: boolean,
): void {
  const hw = w * 0.5;
  const hh = h * 0.5;
  ctx.beginPath();
  if (kind === 'light' || kind === 'sound' || kind === 'teleport') {
    if (!hasLabel) {
      ctx.arc(cx, cy, 11.5 * scale, 0, Math.PI * 2);
    } else {
      const r = hh;
      ctx.moveTo(cx - hw + r, cy - hh);
      ctx.lineTo(cx + hw - r, cy - hh);
      ctx.arc(cx + hw - r, cy, r, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(cx - hw + r, cy + hh);
      ctx.arc(cx - hw + r, cy, r, Math.PI / 2, Math.PI * 1.5);
      ctx.closePath();
    }
  } else if (kind === 'script') {
    if (!hasLabel) {
      const r = 12.2 * scale;
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      const cap = 5.5 * scale;
      ctx.moveTo(cx - hw + cap, cy - hh);
      ctx.lineTo(cx + hw - cap, cy - hh);
      ctx.lineTo(cx + hw, cy);
      ctx.lineTo(cx + hw - cap, cy + hh);
      ctx.lineTo(cx - hw + cap, cy + hh);
      ctx.lineTo(cx - hw, cy);
      ctx.closePath();
    }
  } else if (kind === 'monster') {
    if (!hasLabel) {
      const r = 12.8 * scale;
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
    } else {
      const cap = 7.5 * scale;
      ctx.moveTo(cx - hw + cap, cy - hh);
      ctx.lineTo(cx + hw - cap, cy - hh);
      ctx.lineTo(cx + hw, cy);
      ctx.lineTo(cx + hw - cap, cy + hh);
      ctx.lineTo(cx - hw + cap, cy + hh);
      ctx.lineTo(cx - hw, cy);
      ctx.closePath();
    }
  } else if (kind === 'treasure' || kind === 'questItem' || kind === 'marker') {
    const ch = 4.2 * scale;
    const rx = hasLabel ? hw : 11.4 * scale;
    const ry = hasLabel ? hh : 11.4 * scale;
    ctx.moveTo(cx - rx + ch, cy - ry);
    ctx.lineTo(cx + rx - ch, cy - ry);
    ctx.lineTo(cx + rx, cy - ry + ch);
    ctx.lineTo(cx + rx, cy + ry - ch);
    ctx.lineTo(cx + rx - ch, cy + ry);
    ctx.lineTo(cx - rx + ch, cy + ry);
    ctx.lineTo(cx - rx, cy + ry - ch);
    ctx.lineTo(cx - rx, cy - ry + ch);
    ctx.closePath();
  } else if (kind === 'scenario') {
    const notch = 4.5 * scale;
    ctx.moveTo(cx - hw, cy - hh);
    ctx.lineTo(cx + hw, cy - hh);
    ctx.lineTo(cx + hw, cy + hh - notch);
    ctx.lineTo(cx, cy + hh + 2.2 * scale);
    ctx.lineTo(cx - hw, cy + hh - notch);
    ctx.closePath();
  } else if (kind === 'spawn') {
    const ch = 4.5 * scale;
    ctx.moveTo(cx - hw + ch, cy - hh);
    ctx.lineTo(cx + hw - ch, cy - hh);
    ctx.lineTo(cx + hw, cy - hh + ch);
    ctx.lineTo(cx + hw, cy + hh - ch);
    ctx.lineTo(cx + hw - ch, cy + hh);
    ctx.lineTo(cx - hw + ch, cy + hh);
    ctx.lineTo(cx - hw, cy + hh - ch);
    ctx.lineTo(cx - hw, cy - hh + ch);
    ctx.closePath();
  } else {
    // Exit portal-arch top pill; falls back to chamfered line corners on minimal canvas mocks.
    const ar = Math.min(hh * 0.72, 8 * scale);
    const hasQuad = typeof ctx.quadraticCurveTo === 'function';
    ctx.moveTo(cx - hw, cy + hh);
    ctx.lineTo(cx - hw, cy - hh + ar);
    if (hasQuad) ctx.quadraticCurveTo(cx - hw, cy - hh, cx - hw + ar, cy - hh);
    else ctx.lineTo(cx - hw + ar, cy - hh);
    ctx.lineTo(cx + hw - ar, cy - hh);
    if (hasQuad) ctx.quadraticCurveTo(cx + hw, cy - hh, cx + hw, cy - hh + ar);
    else ctx.lineTo(cx + hw, cy - hh + ar);
    ctx.lineTo(cx + hw, cy + hh);
    ctx.closePath();
  }
}

export interface EditorMarkerBadgeOptions {
  walkMode: boolean;
  playabilityOverlay: boolean;
  classic199: boolean;
  sounds?: boolean;
  markerStyle?: MarkerStyle;
  markerPalette?: MarkerPalette;
  highContrast?: boolean;
  clip?: OverlayClip;
  occlusion: OverlayOcclusion;
  isOccluded?: (p: Vec3) => boolean;
  occludedRects: readonly ScreenRect[];
  softAvoidRects: ScreenRect[];
  selectedNodeId: string | null;
  hoveredNodeId?: string | null;
  cameraEye?: Vec3;
}

interface MarkerSpec {
  anchor: Vec3;
  kind: MarkerGlyphKind;
  label?: string;
  focused: boolean;
  distM: number;
}

interface PlacedDot {
  x: number;
  y: number;
  kind: MarkerGlyphKind;
}

function insideAnyRect(cx: number, cy: number, hw: number, hh: number, rects: readonly ScreenRect[]): boolean {
  for (const r of rects) {
    if (cx + hw > r.x && cx - hw < r.x + r.w && cy + hh > r.y && cy - hh < r.y + r.h) return true;
  }
  return false;
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  spec: MarkerSpec,
  vp: Float32Array,
  w: number,
  h: number,
  opts: EditorMarkerBadgeOptions,
  totalCount: number,
  placedDots: PlacedDot[],
): void {
  const sp = projectPoint(spec.anchor, vp, w, h);
  if (!sp) return;
  // The occlusion ray is the costly test, so it runs only for a marker that would otherwise draw.
  const testOccluded = () => !spec.focused && Boolean(opts.isOccluded?.(spec.anchor));

  const theme = getViewportThemePalette(opts.markerPalette ?? DEFAULT_MARKER_PALETTE);
  const style: MarkerStyle = opts.markerStyle ?? DEFAULT_MARKER_STYLE;
  const hc = Boolean(opts.highContrast);
  const pair = theme.markers[spec.kind];
  const accent = spec.focused ? theme.focusAccent : pair.accent;
  const lod = computeMarkerLod(spec.kind, spec.focused, spec.distM, totalCount);
  const alphaFor = (occluded: boolean) =>
    (occluded ? (hc ? OCCLUDED_BADGE_HIGH_CONTRAST_ALPHA : OCCLUDED_BADGE_ALPHA) : 1) * lod.alphaScale;

  if (lod.tier === 'dot') {
    const r = hc ? 4.2 : 3.4;
    if (sp[0] < r + 4 || sp[0] > w - r - 4 || sp[1] < r + 4 || sp[1] > h - r - 4) return;
    if (insideAnyRect(sp[0], sp[1], r + 2, r + 2, opts.occludedRects)) return;
    if (insideAnyRect(sp[0], sp[1], r, r, opts.softAvoidRects)) return;
    for (const d of placedDots) {
      const dist = Math.hypot(sp[0] - d.x, sp[1] - d.y);
      if (dist < (d.kind === spec.kind ? 10 : 6)) return;
    }
    const occluded = testOccluded();
    if (occluded && opts.occlusion === 'occlude') return;
    placedDots.push({ x: sp[0], y: sp[1], kind: spec.kind });
    ctx.save?.();
    ctx.globalAlpha = alphaFor(occluded);
    ctx.beginPath();
    ctx.arc(sp[0], sp[1], r, 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.strokeStyle = 'rgba(18, 15, 12, 0.9)';
    ctx.lineWidth = hc ? 1.8 : 1.4;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.restore?.();
    return;
  }

  const scale = (hc ? 1.12 : 1) * lod.scale;
  const inkColor = hc ? '#FFFFFF' : PARCHMENT;
  const effectiveLabel = lod.showLabel ? spec.label : undefined;

  ctx.font = `700 ${Math.max(8, Math.round(10 * scale))}px ${HUD_FONT_SANS}`;
  const hasLabel = Boolean(effectiveLabel);
  const labelW = hasLabel ? ctx.measureText(effectiveLabel!).width : 0;
  const bw = style === 'silhouettes' ? (hasLabel ? labelW + 28 * scale : 24 * scale) : hasLabel ? labelW + 22 * scale : 22 * scale;
  const bh = (hasLabel ? 21 : 24) * scale;
  let placed: { x: number; y: number } | null;
  if (lod.allowSpiralOffset) {
    placed = resolveBadgePlacement(sp[0], sp[1], bw, bh, w, h, opts.occludedRects, opts.softAvoidRects);
  } else {
    const hw = bw * 0.5;
    const hh = bh * 0.5;
    const inBounds = sp[0] - hw >= 4 && sp[0] + hw <= w - 4 && sp[1] - hh >= 4 && sp[1] + hh <= h - 4;
    const core = Math.min(hw, hh) * 0.55;
    placed = inBounds && !insideAnyRect(sp[0], sp[1], hw, hh, opts.occludedRects) && !insideAnyRect(sp[0], sp[1], core, core, opts.softAvoidRects)
      ? { x: sp[0], y: sp[1] }
      : null;
  }
  if (!placed) return;
  const occluded = testOccluded();
  if (occluded && opts.occlusion === 'occlude') return;
  const pad = lod.allowSpiralOffset ? 4 : 1;
  opts.softAvoidRects.push({ x: placed.x - bw * 0.5 - pad, y: placed.y - bh * 0.5 - pad, w: bw + pad * 2, h: bh + pad * 2 });

  ctx.save?.();
  ctx.globalAlpha = alphaFor(occluded);
  if (style === 'silhouettes') {
    traceSilhouette(ctx, spec.kind, placed.x, placed.y, bw + 2.4 * scale, bh + 2.4 * scale, scale, hasLabel);
    ctx.strokeStyle = hc ? 'rgba(0, 0, 0, 0.96)' : 'rgba(18, 15, 12, 0.85)';
    ctx.lineWidth = (hc ? 2.8 : 2.0) * scale;
    ctx.stroke();

    traceSilhouette(ctx, spec.kind, placed.x, placed.y, bw, bh, scale, hasLabel);
    ctx.fillStyle = hexToRgba(pair.fill, hc ? 0.98 : 0.94);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = (spec.focused ? 2.1 : hc ? 2.4 : 1.75) * scale;
    ctx.stroke();

    const gx = hasLabel ? placed.x - bw * 0.5 + 11.5 * scale : placed.x;
    drawMarkerVectorGlyph(ctx, spec.kind, gx, placed.y, inkColor, scale * 0.86);
    if (hasLabel) {
      ctx.fillStyle = inkColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(effectiveLabel!, gx + 9 * scale, placed.y + 0.4 * scale);
    }
  } else {
    const gs = scale * (hasLabel ? 1.12 : 1.32);
    const totalW = hasLabel ? 19 * scale + labelW : 0;
    const gx = hasLabel ? placed.x - totalW * 0.5 + 8 * scale : placed.x;
    const haloW = (hc ? 4.4 : 3.6) * scale;
    if (spec.kind === 'scenario') {
      ctx.beginPath();
      ctx.moveTo(gx, placed.y - 8 * scale);
      ctx.lineTo(gx + 7.5 * scale, placed.y);
      ctx.lineTo(gx, placed.y + 8 * scale);
      ctx.lineTo(gx - 7.5 * scale, placed.y);
      ctx.closePath();
      ctx.strokeStyle = HALO;
      ctx.lineWidth = haloW + 0.4 * scale;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.strokeStyle = inkColor;
      ctx.lineWidth = 1.0 * scale;
      ctx.stroke();
    } else {
      drawMarkerVectorGlyph(ctx, spec.kind, gx, placed.y, accent, gs, HALO, haloW);
    }
    if (hasLabel) {
      ctx.lineJoin = 'round';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 ${Math.max(9, Math.round(11 * scale))}px ${HUD_FONT_SANS}`;
      ctx.strokeStyle = HALO;
      ctx.lineWidth = haloW;
      ctx.strokeText?.(effectiveLabel!, gx + 11 * scale, placed.y + 0.4 * scale);
      ctx.fillStyle = inkColor;
      ctx.fillText(effectiveLabel!, gx + 11 * scale, placed.y + 0.4 * scale);
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore?.();
}

/** Draws configurable marker silhouettes or frameless icons with zoom/density LOD and wall occlusion. */
export function drawEditorMarkerBadges(
  ctx: CanvasRenderingContext2D,
  doc: AstrolabeDocument,
  vp: Float32Array,
  w: number,
  h: number,
  opts: EditorMarkerBadgeOptions,
): void {
  if (opts.walkMode) return;
  const inClip = createOverlayNodeFilter(doc, opts.clip);
  const palette = opts.markerPalette ?? DEFAULT_MARKER_PALETTE;
  const showSounds = opts.sounds !== false;
  const eye = opts.cameraEye;
  const distTo = (anchor: Vec3): number =>
    eye ? Math.hypot(anchor[0] - eye[0], anchor[1] - eye[1], anchor[2] - eye[2]) : 15;

  const specs: MarkerSpec[] = [];
  const pushSpec = (anchor: Vec3, kind: MarkerGlyphKind, label: string | undefined, focused: boolean) => {
    specs.push({ anchor, kind, label, focused, distM: distTo(anchor) });
  };

  for (const n of listAllNodes(doc)) {
    if (n.visible === false) continue;
    const focused = n.id === opts.selectedNodeId || n.id === opts.hoveredNodeId;
    if (!focused && !inClip(n)) continue;
    const [x, y, z] = n.t;
    const hasScript = n.kind === 'script' || n.components.some((c) => c.kind === 'scriptRule');
    const beat = n.components.find((c) => c.kind === 'scenarioBeat') as ScenarioBeatComponent | undefined;
    const snd = n.components.find((c) => c.kind === 'ambientSound') as AmbientSoundComponent | undefined;
    const light = n.components.find((c) => c.kind === 'light') as LightComponent | undefined;
    const actionLink = n.components.find((c) => c.kind === 'actionLink') as ActionLinkComponent | undefined;
    const portal = n.components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
    const flat199 = n.components.find((c) => c.kind === 'flat' && c.textureArchive === 199);

    if (hasScript && (opts.playabilityOverlay || focused)) {
      pushSpec([x, y + 0.85, z], 'script', focused ? 'Script' : undefined, focused);
      continue;
    }
    if (snd && showSounds) {
      pushSpec([x, y + 1.1, z], 'sound', focused ? `Sound #${snd.soundIndex}` : undefined, focused);
      continue;
    }
    if (opts.classic199) continue;
    if (!opts.playabilityOverlay && !focused) continue;

    if (portal) {
      const isWarp = portal.portalKind === 'teleporter';
      const label = focused ? (n.name || (isWarp ? 'Teleporter' : 'Portal')) : (isWarp ? 'Warp' : 'Portal');
      pushSpec([x, y + 1.15, z], isWarp ? 'teleport' : 'portal', label, focused);
    } else if (n.kind === 'spawn' || n.components.some((c) => c.kind === 'spawn')) {
      pushSpec([x, y + 0.55, z], 'spawn', 'Spawn', focused);
    } else if (n.kind === 'exit' || n.components.some((c) => c.kind === 'exit')) {
      pushSpec([x, y + 0.55, z], 'exit', 'Exit', focused);
    } else if (beat) {
      pushSpec([x, y + 1.05, z], 'scenario', `#${beat.order}`, focused);
    } else if (actionLink && isClassicTeleportAction(actionLink.actionFlag)) {
      const targetName = actionLink.targetNodeId ? doc.nodes[actionLink.targetNodeId]?.name : undefined;
      const label = focused
        ? actionLink.label || (targetName ? `Teleport -> ${targetName}` : 'Teleport')
        : undefined;
      pushSpec([x, y + 1.25, z], 'teleport', label, focused);
    } else if (n.kind === 'light' || light) {
      const lLabel = focused ? (light ? `Light ${Math.round(light.radius)}m` : 'Light') : undefined;
      pushSpec([x, y, z], 'light', lLabel, focused);
    } else if (flat199 && flat199.kind === 'flat') {
      const info = classifyClassic199Record(flat199.textureRecord, palette);
      pushSpec([x, y + 0.75, z], info.kind, focused ? info.label : undefined, focused);
    } else if (focused && actionLink && (actionLink.axis > 0 || actionLink.actionFlag > 0)) {
      const label = actionLink.label || describeClassicAction(actionLink.axis, actionLink.actionFlag, actionLink.magnitude, actionLink.duration);
      pushSpec([x, y + 1.25, z], 'script', label, true);
    }
  }

  specs.sort((a, b) => {
    if (a.focused !== b.focused) return a.focused ? -1 : 1;
    const ap = PRIMARY_LANDMARK_KINDS.has(a.kind);
    const bp = PRIMARY_LANDMARK_KINDS.has(b.kind);
    if (ap !== bp) return ap ? -1 : 1;
    return a.distM - b.distM;
  });

  const placedDots: PlacedDot[] = [];
  for (const spec of specs) {
    drawBadge(ctx, spec, vp, w, h, opts, specs.length, placedDots);
  }
}
