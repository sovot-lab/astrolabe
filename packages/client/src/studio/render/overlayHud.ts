import {
  listAllNodes,
  triggerFootprintAreaM2,
  type AmbientSoundComponent,
  type AstrolabeDocument,
  type EncounterComponent,
  type LootComponent,
  type StageAmbientZone,
  type StageEnvironment,
  type TriggerComponent,
  type Vec3,
  type WaypointPathComponent,
} from '@astrolabe/core';
import type { CompileResult } from '@astrolabe/targets';
import { VIEW_FOV_DEG, type SculptBrushState, type ToolMode, type WaypointHitPoint, type WaypointRef } from '../viewport/types.ts';
import { drawEditorMarkerBadges, OCCLUDED_BADGE_ALPHA, OCCLUDED_BADGE_HIGH_CONTRAST_ALPHA } from './editorMarkers.ts';
import { drawTransformGizmo, layoutTransformGizmo, type GizmoHitPoint } from './gizmoOverlay.ts';
import type { OverlayOcclusion } from './gizmoPass.ts';
import { HUD_FONT_SANS, projectPoint, resolveBadgePlacement, type ScreenRect } from './hudPrimitives.ts';
import { getViewportThemePalette, type MarkerPalette, type MarkerStyle } from './markerThemes.ts';
import { createOverlayNodeFilter, yInOverlayClip, zoneInOverlayClip, type OverlayClip } from './overlayClip.ts';
import type { EditableBoundsOverlayInfo, OverworldSlotOverlayInfo } from './overworldTerrain.ts';

export type { WaypointHitPoint, WaypointRef } from '../viewport/types.ts';
export type { GizmoHitPoint } from './gizmoOverlay.ts';
export type { OverlayClip } from './overlayClip.ts';

export interface OverlayHudResult {
  gizmoHits: GizmoHitPoint[];
  waypointHits: WaypointHitPoint[];
}

export interface OverlayFilters {
  grid: boolean;
  links: boolean;
  patrols: boolean;
  triggers: boolean;
  /** Doorway socket floor ticks. */
  markers: boolean;
  /** Ambient sound rings and Sound badges. */
  sounds: boolean;
  /** Show raw classic Daggerfall TEXTURE.199 editor billboards instead of Direction 1 markers. */
  classic199?: boolean;
}

export const DEFAULT_OVERLAY_FILTERS: OverlayFilters = {
  grid: true,
  links: true,
  patrols: true,
  triggers: true,
  markers: true,
  sounds: true,
  classic199: false,
};

export function mulMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r]! * b[c * 4 + 0]! +
        a[1 * 4 + r]! * b[c * 4 + 1]! +
        a[2 * 4 + r]! * b[c * 4 + 2]! +
        a[3 * 4 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

/** Left-handed perspective projection (+Z forward into NDC [-1, 1] depth). */
export function perspectiveLH(fovYRad: number, aspect: number, near: number, far: number): Float32Array {
  const f = 1 / Math.tan(fovYRad / 2);
  const nf = 1 / (far - near);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = 1;
  out[14] = -2 * far * near * nf;
  return out;
}

export function computeStageFarPlane(spanM: number): number {
  return Math.max(450, Math.min(4000, Math.ceil(spanM * 4)));
}

/** Left-handed view matrix with rows (right, up, +forward). */
export function lookAtLH(eye: Vec3, right: Vec3, up: Vec3, forward: Vec3): Float32Array {
  return new Float32Array([
    right[0], up[0], forward[0], 0,
    right[1], up[1], forward[1], 0,
    right[2], up[2], forward[2], 0,
    -(right[0] * eye[0] + right[1] * eye[1] + right[2] * eye[2]),
    -(up[0] * eye[0] + up[1] * eye[1] + up[2] * eye[2]),
    -(forward[0] * eye[0] + forward[1] * eye[1] + forward[2] * eye[2]),
    1,
  ]);
}

/** Direction 1 wire tones as linear RGB triples. */
export const WIRE_VERDIGRIS: readonly [number, number, number] = [0x6e / 255, 0x9c / 255, 0x86 / 255]; // #6E9C86
export const WIRE_RUST: readonly [number, number, number] = [0xb5 / 255, 0x65 / 255, 0x4a / 255]; // #B5654A
export const WIRE_BRASS: readonly [number, number, number] = [0xc8 / 255, 0x9b / 255, 0x54 / 255]; // #C89B54
export const WIRE_GRAPHITE: readonly [number, number, number] = [0x8f / 255, 0x87 / 255, 0x7d / 255]; // #8F877D

const SCULPT_COLOR_CUT = WIRE_VERDIGRIS;
const SCULPT_COLOR_SCATTER = WIRE_GRAPHITE;
const SCULPT_COLOR_BUILD = WIRE_BRASS;
const SCULPT_COLOR_FLATTEN = WIRE_RUST;

/** Sculpt brush wire tone by mode: cut verdigris, scatter graphite, flatten rust, build brass. */
export function sculptBrushTint(mode: SculptBrushState['mode']): readonly [number, number, number] {
  if (mode === 'scatter') return SCULPT_COLOR_SCATTER;
  if (mode === 'paintSplat' || mode === 'lower' || mode === 'smooth') return SCULPT_COLOR_CUT;
  return mode === 'flatten' ? SCULPT_COLOR_FLATTEN : SCULPT_COLOR_BUILD;
}

const ZONE_WIRE_BOX = WIRE_GRAPHITE;
const ZONE_WIRE_SPHERE = WIRE_VERDIGRIS;

/** Returns a brightened wireframe/pill RGB tint for an ambient zone. */
export function resolveAmbientZoneTint(zone: StageAmbientZone): [number, number, number] {
  const fo = zone.fogOverride;
  if (fo && fo.mode !== 'off') {
    const lift = (v: number) => Math.max(0.28, Math.min(1, v * 0.65 + 0.35));
    return [lift(fo.color[0]), lift(fo.color[1]), lift(fo.color[2])];
  }
  return zone.shape === 'sphere' ? [...ZONE_WIRE_SPHERE] : [...ZONE_WIRE_BOX];
}

function buildSelectionCalloutText(node: AstrolabeDocument['nodes'][string]): string {
  const enc = node.components.find((c) => c.kind === 'encounter') as EncounterComponent | undefined;
  if (enc) {
    const label = enc.displayName ?? enc.enemyName;
    const hpPart = enc.hp ? ` · ${enc.hp} HP` : '';
    return `${label}${hpPart}`;
  }
  const loot = node.components.find((c) => c.kind === 'loot') as LootComponent | undefined;
  if (loot) return `Loot: ${loot.containerName}`;
  const trig = node.components.find((c) => c.kind === 'trigger') as TriggerComponent | undefined;
  if (trig) return `Trigger: ${node.name}`;
  const wp = node.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent | undefined;
  if (wp) return `Patrol (${wp.points.length} pts)`;
  const snd = node.components.find((c) => c.kind === 'ambientSound') as AmbientSoundComponent | undefined;
  if (snd) return `Sound #${snd.soundIndex} · ${snd.radius}m`;
  return node.name;
}

export function drawViewportOverlayHud(
  ctx: CanvasRenderingContext2D,
  doc: AstrolabeDocument,
  compile: CompileResult | null,
  vp: Float32Array,
  w: number,
  h: number,
  dpr: number,
  opts: {
    playabilityOverlay: boolean;
    overlayFilters?: OverlayFilters;
    tool: ToolMode;
    ghostPreview: { pos: Vec3; label: string } | null;
    walkMode: boolean;
    selectedNodeId: string | null;
    hoveredAxis: 'x' | 'y' | 'z' | null;
    draggingAxis: 'x' | 'y' | 'z' | null;
    hoveredWaypoint?: WaypointRef | null;
    draggingWaypoint?: WaypointRef | null;
    slotInfo?: OverworldSlotOverlayInfo | null;
    editableBounds?: EditableBoundsOverlayInfo | null;
    stageEnv?: StageEnvironment | null;
    occludedRects?: readonly ScreenRect[];
    /** Slice, isolated level, solo block, and hidden border clip; omitted means draw everything. */
    clip?: OverlayClip;
    /** Node under the pointer; a hovered trigger shows its full delta pill. */
    hoveredNodeId?: string | null;
    fovYRad?: number;
    /** Occluded badge mode: `'xray'` dims behind walls, `'occlude'` hides. */
    occlusion?: OverlayOcclusion;
    /** Returns true when solid world geometry lies between the camera eye and `p`. */
    isOccluded?: (p: Vec3) => boolean;
    markerStyle?: MarkerStyle;
    markerPalette?: MarkerPalette;
    highContrast?: boolean;
    alwaysShowAxisLabels?: boolean;
    cameraEye?: Vec3;
  },
): OverlayHudResult {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const filters = opts.overlayFilters ?? DEFAULT_OVERLAY_FILTERS;
  const occMode = opts.occlusion ?? 'xray';
  const theme = getViewportThemePalette(opts.markerPalette);
  const hc = Boolean(opts.highContrast);
  const showAxisLabels = Boolean(opts.alwaysShowAxisLabels || opts.markerPalette === 'colorblind' || hc);
  const badgeAlpha = (p: Vec3, focused = false): number | null => {
    if (focused || !opts.isOccluded || !opts.isOccluded(p)) return 1;
    return occMode === 'occlude' ? null : hc ? OCCLUDED_BADGE_HIGH_CONTRAST_ALPHA : OCCLUDED_BADGE_ALPHA;
  };
  const occluded = opts.occludedRects ?? [];
  const inClip = createOverlayNodeFilter(doc, opts.clip);
  const selNode = !opts.walkMode && opts.selectedNodeId ? doc.nodes[opts.selectedNodeId] : undefined;
  const gizmo = selNode
    ? layoutTransformGizmo(selNode, opts.tool, vp, w, h, opts.fovYRad ?? (VIEW_FOV_DEG * Math.PI) / 180, theme.gizmoAxes)
    : null;
  // Handles claim their screen space first so no badge is ever placed over them.
  const softAvoidRects: ScreenRect[] = gizmo ? [...gizmo.avoidRects] : [];
  const pushPlaced = (cx: number, cy: number, bw: number, bh: number) => {
    softAvoidRects.push({ x: cx - bw * 0.5 - 4, y: cy - bh * 0.5 - 4, w: bw + 8, h: bh + 8 });
  };
  const waypointScreenPoints: Array<{ nodeId: string; pointIndex: number; sp: [number, number, number]; alpha: number }> = [];
  if (!opts.walkMode) {
    const showAllPatrols = opts.playabilityOverlay && filters.patrols;
    for (const n of listAllNodes(doc)) {
      if (n.visible === false) continue;
      if (!showAllPatrols && n.id !== opts.selectedNodeId) continue;
      const wp = n.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent | undefined;
      if (!wp || !inClip(n)) continue;
      for (let pi = 0; pi < wp.points.length; pi++) {
        const p = wp.points[pi]!;
        if (!yInOverlayClip(p[1], opts.clip)) continue;
        const anchor: Vec3 = [p[0], p[1] + 1.25, p[2]];
        const isDragging = opts.draggingWaypoint?.nodeId === n.id && opts.draggingWaypoint?.pointIndex === pi;
        const isHovered = opts.hoveredWaypoint?.nodeId === n.id && opts.hoveredWaypoint?.pointIndex === pi;
        const alpha = badgeAlpha(anchor, isDragging || isHovered || n.id === opts.selectedNodeId);
        if (alpha === null) continue;
        const sp = projectPoint(anchor, vp, w, h);
        if (!sp) continue;
        waypointScreenPoints.push({ nodeId: n.id, pointIndex: pi, sp, alpha });
        if (sp[0] >= -13 && sp[0] <= w + 13 && sp[1] >= -13 && sp[1] <= h + 13) {
          softAvoidRects.push({ x: sp[0] - 13, y: sp[1] - 13, w: 26, h: 26 });
        }
      }
    }
  }

  if (!opts.walkMode && opts.editableBounds) {
    const b = opts.editableBounds;
    const midX = (b.minX + b.maxX) * 0.5;
    const midZ = (b.minZ + b.maxZ) * 0.5;
    const cardinals: Array<{ txt: string; pos: Vec3 }> = [
      { txt: 'N', pos: [midX, b.y + 0.5, b.maxZ + 2.4] },
      { txt: 'S', pos: [midX, b.y + 0.5, b.minZ - 2.4] },
      { txt: 'E', pos: [b.maxX + 2.4, b.y + 0.5, midZ] },
      { txt: 'W', pos: [b.minX - 2.4, b.y + 0.5, midZ] },
    ];
    let northBadgeSp: [number, number, number] | null = null;
    ctx.font = `700 10px ${HUD_FONT_SANS}`;
    for (const c of cardinals) {
      const sp = projectPoint(c.pos, vp, w, h);
      if (!sp || sp[0] < 24 || sp[0] > w - 24 || sp[1] < 48 || sp[1] > h - 48) continue;
      if (c.txt === 'N') northBadgeSp = sp;
      const placed = resolveBadgePlacement(sp[0], sp[1], 18, 18, w, h, occluded, softAvoidRects);
      if (!placed) continue;
      pushPlaced(placed.x, placed.y, 18, 18);
      ctx.fillStyle = 'rgba(33, 31, 28, 0.94)';
      ctx.strokeStyle = c.txt === 'N' ? '#6E9C86' : '#B5654A';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(placed.x - 9, placed.y - 9, 18, 18, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#E6E0D4';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(c.txt, placed.x, placed.y);
    }

    const fallbackNorth = projectPoint([midX, b.y + 2.2, b.maxZ + 1.8], vp, w, h);
    const pillPos: [number, number] | null = northBadgeSp
      ? [northBadgeSp[0], Math.max(48, northBadgeSp[1] - 28)]
      : fallbackNorth && fallbackNorth[0] >= 60 && fallbackNorth[0] <= w - 60 && fallbackNorth[1] >= 48 && fallbackNorth[1] <= h - 48
        ? [fallbackNorth[0], fallbackNorth[1]]
        : null;
    if (pillPos && pillPos[0] >= 20 && pillPos[0] <= w - 20) {
      ctx.font = `600 11px ${HUD_FONT_SANS}`;
      const tw = Math.min(360, ctx.measureText(b.label).width + 20);
      const placed = resolveBadgePlacement(pillPos[0], pillPos[1], tw, 22, w, h, occluded, softAvoidRects);
      if (placed) {
        pushPlaced(placed.x, placed.y, tw, 22);
        ctx.fillStyle = 'rgba(33, 31, 28, 0.94)';
        ctx.strokeStyle = b.forkConnected ? '#6E9C86' : '#B5654A';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(placed.x - tw / 2, placed.y - 11, tw, 22, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#E6E0D4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(b.label, placed.x, placed.y, tw - 12);
      }
    }
  }

  if (!opts.walkMode && opts.stageEnv?.atmosphere.ambientZones?.length) {
    ctx.font = `600 11px ${HUD_FONT_SANS}`;
    for (const zone of opts.stageEnv.atmosphere.ambientZones) {
      if (!zoneInOverlayClip(zone, opts.clip)) continue;
      const topOffset = zone.shape === 'sphere'
        ? Math.max(0.25, zone.radius ?? 4)
        : (zone.halfExtents?.[1] ?? 2);
      const zAnchor: Vec3 = [zone.center[0], zone.center[1] + topOffset + 0.55, zone.center[2]];
      const zAlpha = badgeAlpha(zAnchor, false);
      if (zAlpha === null) continue;
      const sp = projectPoint(zAnchor, vp, w, h);
      if (!sp) continue;
      const label = `Zone: ${zone.key}`;
      const tw = Math.min(240, ctx.measureText(label).width + 27);
      const placed = resolveBadgePlacement(sp[0], sp[1], tw, 20, w, h, occluded, softAvoidRects);
      if (!placed) continue;
      pushPlaced(placed.x, placed.y, tw, 20);
      const [zr, zg, zb] = resolveAmbientZoneTint(zone);
      const rgbStr = `${Math.round(zr * 255)}, ${Math.round(zg * 255)}, ${Math.round(zb * 255)}`;
      ctx.globalAlpha = zAlpha;
      ctx.fillStyle = 'rgba(33, 31, 28, 0.94)';
      ctx.strokeStyle = `rgba(${rgbStr}, 0.82)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(placed.x - tw / 2, placed.y - 10, tw, 20, 2);
      ctx.fill();
      ctx.stroke();
      const dotX = placed.x - tw / 2 + 10;
      ctx.fillStyle = `rgb(${rgbStr})`;
      ctx.beginPath();
      ctx.arc(dotX, placed.y, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#E6E0D4';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, dotX + 7, placed.y, tw - 24);
      ctx.globalAlpha = 1;
    }
  }

  if (!opts.walkMode && opts.slotInfo) {
    const sp = projectPoint([opts.slotInfo.entrancePos[0], opts.slotInfo.surfaceY + 2.4, opts.slotInfo.entrancePos[2]], vp, w, h);
    if (sp) {
      const label = opts.slotInfo.label;
      ctx.font = `600 11px ${HUD_FONT_SANS}`;
      const tw = Math.min(280, ctx.measureText(label).width + 18);
      const placed = resolveBadgePlacement(sp[0], sp[1], tw, 22, w, h, occluded, softAvoidRects);
      if (placed) {
        pushPlaced(placed.x, placed.y, tw, 22);
        ctx.fillStyle = 'rgba(33, 31, 28, 0.94)';
        ctx.strokeStyle = '#6E9C86';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(placed.x - tw / 2, placed.y - 11, tw, 22, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#E6E0D4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, placed.x, placed.y, tw - 12);
      }
    }
  }

  for (const trigNode of !opts.walkMode && opts.playabilityOverlay && filters.triggers ? listAllNodes(doc) : []) {
    if (trigNode.visible === false) continue;
    const trigComp = trigNode.components.find((c) => c.kind === 'trigger') as TriggerComponent | undefined;
    if (!trigComp) continue;
    const focused = trigNode.id === opts.selectedNodeId || trigNode.id === opts.hoveredNodeId;
    if (!focused) continue;
    const pLabel = projectPoint([trigNode.t[0], trigNode.t[1] + 0.95, trigNode.t[2]], vp, w, h);
    if (!pLabel) continue;
    const area = triggerFootprintAreaM2(trigComp);
    const needsQuantize = Math.abs(area - 4.0) > 0.1;
    const targetLabel = (compile?.target ?? 'bunnyfall').toUpperCase();
    const text = needsQuantize ? `Trigger ${area.toFixed(2)} m2 -> 4.00 m2 (${targetLabel})` : `Trigger Quantized: 4.00 m2`;
    // Idle pills stay quiet (graphite border, muted text); the delta border marks the focused trigger.
    ctx.font = focused ? `600 12px ${HUD_FONT_SANS}` : `500 11px ${HUD_FONT_SANS}`;
    const tw = ctx.measureText(text).width + 16;
    const th = focused ? 22 : 20;
    const placed = resolveBadgePlacement(pLabel[0], pLabel[1] - 1, tw, th, w, h, occluded, softAvoidRects);
    if (!placed) continue;
    pushPlaced(placed.x, placed.y, tw, th);
    ctx.fillStyle = hc ? 'rgba(16, 14, 12, 0.98)' : focused ? 'rgba(33, 31, 28, 0.94)' : 'rgba(33, 31, 28, 0.72)';
    ctx.strokeStyle = focused ? (needsQuantize ? theme.quantizeWarnHex : theme.quantizeOkHex) : '#34302A';
    ctx.lineWidth = hc ? 1.5 : 1;
    ctx.beginPath();
    ctx.roundRect(placed.x - tw / 2, placed.y - th / 2, tw, th, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = hc ? '#FFFFFF' : focused ? '#E6E0D4' : '#A39C8F';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, placed.x, placed.y);
  }

  drawEditorMarkerBadges(ctx, doc, vp, w, h, {
    walkMode: opts.walkMode,
    playabilityOverlay: opts.playabilityOverlay,
    classic199: Boolean(filters.classic199),
    sounds: filters.sounds,
    markerStyle: opts.markerStyle,
    markerPalette: opts.markerPalette,
    highContrast: hc,
    clip: opts.clip,
    occlusion: occMode,
    isOccluded: opts.isOccluded,
    occludedRects: occluded,
    softAvoidRects,
    selectedNodeId: opts.selectedNodeId,
    hoveredNodeId: opts.hoveredNodeId,
    cameraEye: opts.cameraEye,
  });

  const waypointHits: WaypointHitPoint[] = [];
  for (const { nodeId, pointIndex: pi, sp, alpha } of waypointScreenPoints) {
    waypointHits.push({ nodeId, pointIndex: pi, x: sp[0], y: sp[1] });
    const isDragging = opts.draggingWaypoint?.nodeId === nodeId && opts.draggingWaypoint?.pointIndex === pi;
    const isHovered = opts.hoveredWaypoint?.nodeId === nodeId && opts.hoveredWaypoint?.pointIndex === pi;
    const isActive = isDragging || isHovered;
    const baseRadius = isActive ? 10 : 9;
    ctx.globalAlpha = alpha;
    if (isActive) {
      ctx.beginPath();
      ctx.arc(sp[0], sp[1], isDragging ? 15 : 13.5, 0, Math.PI * 2);
      ctx.strokeStyle = isDragging ? theme.patrolDragHex : theme.patrolIdleHex;
      ctx.lineWidth = hc ? 2.5 : 2;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(sp[0], sp[1], baseRadius, 0, Math.PI * 2);
    ctx.fillStyle = hc ? 'rgba(16, 14, 12, 0.98)' : 'rgba(33, 31, 28, 0.94)';
    ctx.fill();
    ctx.strokeStyle = isDragging ? theme.patrolDragHex : isHovered ? theme.patrolSelHex : theme.patrolIdleHex;
    ctx.lineWidth = isActive || hc ? 2 : 1.5;
    ctx.stroke();
    ctx.fillStyle = hc ? '#FFFFFF' : '#E6E0D4';
    ctx.font = `700 12px ${HUD_FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(pi + 1), sp[0], sp[1]);
    if (isActive) {
      const wpLabel = `WP ${pi + 1}`;
      ctx.font = `600 11px ${HUD_FONT_SANS}`;
      const tw = ctx.measureText(wpLabel).width + 12;
      const ly = sp[1] - 24;
      ctx.fillStyle = hc ? 'rgba(16, 14, 12, 0.98)' : 'rgba(33, 31, 28, 0.94)';
      ctx.strokeStyle = isDragging ? theme.patrolDragHex : theme.patrolIdleHex;
      ctx.lineWidth = hc ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(sp[0] - tw * 0.5, ly - 9, tw, 18, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = hc ? '#FFFFFF' : '#E6E0D4';
      ctx.fillText(wpLabel, sp[0], ly);
    }
    ctx.globalAlpha = 1;
  }

  const gizmoHits: GizmoHitPoint[] = [];
  if (opts.tool === 'place' && opts.ghostPreview) {
    const sp = projectPoint([opts.ghostPreview.pos[0], opts.ghostPreview.pos[1] + 2.35, opts.ghostPreview.pos[2]], vp, w, h);
    if (sp) {
      ctx.font = `600 12px ${HUD_FONT_SANS}`;
      const tw = ctx.measureText(opts.ghostPreview.label).width + 16;
      const placed = resolveBadgePlacement(sp[0], sp[1] - 1, tw, 22, w, h, occluded, softAvoidRects);
      if (placed) {
        pushPlaced(placed.x, placed.y, tw, 22);
        ctx.fillStyle = hc ? 'rgba(16, 14, 12, 0.98)' : 'rgba(33, 31, 28, 0.94)';
        ctx.strokeStyle = theme.blueprintValidHex;
        ctx.lineWidth = hc ? 1.5 : 1;
        ctx.beginPath();
        ctx.roundRect(placed.x - tw / 2, placed.y - 11, tw, 22, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = hc ? '#FFFFFF' : '#E6E0D4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(opts.ghostPreview.label, placed.x, placed.y);
      }
    }
  }

  if (!opts.walkMode && opts.selectedNodeId && doc.nodes[opts.selectedNodeId]) {
    const sel = doc.nodes[opts.selectedNodeId]!;
    const badgePt = projectPoint([sel.t[0], sel.t[1] + 2.5, sel.t[2]], vp, w, h);
    if (badgePt) {
      const text = buildSelectionCalloutText(sel);
      ctx.font = `600 12px ${HUD_FONT_SANS}`;
      const tw = Math.min(260, ctx.measureText(text).width + 16);
      const placed = resolveBadgePlacement(badgePt[0], badgePt[1] - 1, tw, 22, w, h, occluded, softAvoidRects);
      if (placed) {
        pushPlaced(placed.x, placed.y, tw, 22);
        ctx.fillStyle = hc ? 'rgba(16, 14, 12, 0.98)' : 'rgba(33, 31, 28, 0.94)';
        ctx.strokeStyle = theme.focusAccent;
        ctx.lineWidth = hc ? 1.5 : 1;
        ctx.beginPath();
        ctx.roundRect(placed.x - tw / 2, placed.y - 11, tw, 22, 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = hc ? '#FFFFFF' : '#E6E0D4';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, placed.x, placed.y, tw - 12);
      }
    }
  }

  if (gizmo) gizmoHits.push(...drawTransformGizmo(ctx, gizmo, opts.hoveredAxis, opts.draggingAxis, { alwaysShowLabels: showAxisLabels, highContrast: hc }));

  return { gizmoHits, waypointHits };
}
