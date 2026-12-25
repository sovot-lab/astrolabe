import type { DocNode, Vec3 } from '@astrolabe/core';
import type { ToolMode } from '../viewport/types.ts';

export type GizmoAxis = 'x' | 'y' | 'z';
export type TransformTool = 'move' | 'rotate' | 'scale';

export interface GizmoHitPoint {
  axis: GizmoAxis;
  x: number;
  y: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Screen-constant gizmo sizes in CSS pixels. */
export const GIZMO_AXIS_PX = 72;
export const GIZMO_RING_PX = 62;
export const GIZMO_HANDLE_PX = 5.5;
export const GIZMO_HANDLE_HOVER_PX = 7.5;
/** Half-size of the soft-avoid box registered around each handle before badges are placed. */
export const GIZMO_AVOID_HALF_PX = 12;
export const GIZMO_ORIGIN_LIFT_M = 0.7;
const RING_SEGMENTS = 28;

export const AXIS_COLORS: Readonly<Record<GizmoAxis, string>> = { x: '#C96856', y: '#6E9C86', z: '#6F92B8' };
const HALO_COLOR = 'rgba(20, 18, 16, 0.58)';

export function isTransformTool(tool: ToolMode): tool is TransformTool {
  return tool === 'move' || tool === 'rotate' || tool === 'scale';
}

export interface GizmoLayout {
  tool: TransformTool;
  origin: [number, number];
  handles: Array<{ axis: GizmoAxis; x: number; y: number; color: string }>;
  /** Projected rotate rings, one closed polyline per axis. */
  rings: Array<{ axis: GizmoAxis; color: string; pts: Array<[number, number]> }>;
  /** Handle and origin boxes to keep badges clear of. */
  avoidRects: Rect[];
}

function project(p: Vec3, vp: Float32Array, w: number, h: number): [number, number, number] | null {
  const cx = vp[0]! * p[0] + vp[4]! * p[1] + vp[8]! * p[2] + vp[12]!;
  const cy = vp[1]! * p[0] + vp[5]! * p[1] + vp[9]! * p[2] + vp[13]!;
  const cw = vp[3]! * p[0] + vp[7]! * p[1] + vp[11]! * p[2] + vp[15]!;
  if (cw <= 0.1) return null;
  return [((cx / cw) * 0.5 + 0.5) * w, (0.5 - (cy / cw) * 0.5) * h, cw];
}

/**
 * Lays out the transform gizmo for the selected node in screen space. Only the Move, Rotate, and Scale
 * tools get handles; passive Select shows none. Handle distance and ring radius are converted from
 * pixels to metres at the gizmo depth, so the gizmo keeps one on-screen size at every zoom level.
 */
export function layoutTransformGizmo(
  sel: DocNode,
  tool: ToolMode,
  vp: Float32Array,
  w: number,
  h: number,
  fovYRad: number,
  axisColors: Readonly<Record<GizmoAxis, string>> = AXIS_COLORS,
): GizmoLayout | null {
  if (!isTransformTool(tool)) return null;
  const o: Vec3 = [sel.t[0], sel.t[1] + GIZMO_ORIGIN_LIFT_M, sel.t[2]];
  const op = project(o, vp, w, h);
  if (!op) return null;
  const pxPerM = (h * 0.5) / (Math.tan(fovYRad / 2) * op[2]);
  const axisLen = GIZMO_AXIS_PX / pxPerM;
  const ringR = GIZMO_RING_PX / pxPerM;
  const unit: Record<GizmoAxis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
  // Rotate handles sit on their ring: X spins about the YZ ring (top), Y about XZ (side), Z about XY.
  const handleDir: Record<GizmoAxis, Vec3> =
    tool === 'rotate' ? { x: unit.y, y: unit.x, z: unit.z } : unit;
  const len = tool === 'rotate' ? ringR : axisLen;
  const layout: GizmoLayout = { tool, origin: [op[0], op[1]], handles: [], rings: [], avoidRects: [] };
  const half = GIZMO_AVOID_HALF_PX;
  layout.avoidRects.push({ x: op[0] - half, y: op[1] - half, w: half * 2, h: half * 2 });
  for (const axis of ['x', 'y', 'z'] as const) {
    const d = handleDir[axis];
    const tip = project([o[0] + d[0] * len, o[1] + d[1] * len, o[2] + d[2] * len], vp, w, h);
    if (!tip) continue;
    layout.handles.push({ axis, x: tip[0], y: tip[1], color: axisColors[axis] });
    layout.avoidRects.push({ x: tip[0] - half, y: tip[1] - half, w: half * 2, h: half * 2 });
  }
  if (tool === 'rotate') {
    const planes: Record<GizmoAxis, [Vec3, Vec3]> = {
      x: [unit.y, unit.z],
      y: [unit.x, unit.z],
      z: [unit.x, unit.y],
    };
    for (const axis of ['x', 'y', 'z'] as const) {
      const [a, b] = planes[axis];
      const pts: Array<[number, number]> = [];
      for (let i = 0; i <= RING_SEGMENTS; i++) {
        const ang = (i / RING_SEGMENTS) * Math.PI * 2;
        const c = Math.cos(ang) * ringR;
        const s = Math.sin(ang) * ringR;
        const p = project([o[0] + a[0] * c + b[0] * s, o[1] + a[1] * c + b[1] * s, o[2] + a[2] * c + b[2] * s], vp, w, h);
        if (p) pts.push([p[0], p[1]]);
      }
      layout.rings.push({ axis, color: axisColors[axis], pts });
    }
  }
  return layout;
}

export interface GizmoDrawOptions {
  alwaysShowLabels?: boolean;
  highContrast?: boolean;
}

/** Draws a laid-out gizmo and returns the handle hit points used for drag picking. */
export function drawTransformGizmo(
  ctx: CanvasRenderingContext2D,
  layout: GizmoLayout,
  hoveredAxis: GizmoAxis | null,
  draggingAxis: GizmoAxis | null,
  opts?: GizmoDrawOptions,
): GizmoHitPoint[] {
  const hits: GizmoHitPoint[] = [];
  const hc = Boolean(opts?.highContrast);
  const haloColor = hc ? 'rgba(12, 10, 8, 0.88)' : HALO_COLOR;
  const wBoost = hc ? 0.8 : 0;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (layout.tool === 'rotate') {
    for (const ring of layout.rings) {
      if (ring.pts.length < 2) continue;
      const active = hoveredAxis === ring.axis || draggingAxis === ring.axis;
      ctx.beginPath();
      ctx.moveTo(ring.pts[0]![0], ring.pts[0]![1]);
      for (let i = 1; i < ring.pts.length; i++) ctx.lineTo(ring.pts[i]![0], ring.pts[i]![1]);
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = (active ? 5 : 4) + wBoost;
      ctx.stroke();
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = (active ? 3.2 : 2.5) + wBoost;
      ctx.stroke();
    }
  } else {
    for (const hnd of layout.handles) {
      const active = hoveredAxis === hnd.axis || draggingAxis === hnd.axis;
      ctx.beginPath();
      ctx.moveTo(layout.origin[0], layout.origin[1]);
      ctx.lineTo(hnd.x, hnd.y);
      ctx.strokeStyle = haloColor;
      ctx.lineWidth = (active ? 5 : 4) + wBoost;
      ctx.stroke();
      ctx.strokeStyle = hnd.color;
      ctx.lineWidth = (active ? 3.2 : 2.5) + wBoost;
      ctx.stroke();
    }
  }
  for (const hnd of layout.handles) {
    const hovered = hoveredAxis === hnd.axis || draggingAxis === hnd.axis;
    const rad = hovered ? GIZMO_HANDLE_HOVER_PX : GIZMO_HANDLE_PX;
    const dx = hnd.x - layout.origin[0];
    const dy = hnd.y - layout.origin[1];
    const dl = Math.hypot(dx, dy);
    const ux = dl > 1e-4 ? dx / dl : 0;
    const uy = dl > 1e-4 ? dy / dl : -1;
    ctx.fillStyle = hnd.color;
    if (layout.tool === 'move') {
      const nx = -uy, ny = ux;
      const len = hovered ? 13 : 11;
      const halfBase = hovered ? 6.5 : 5.5;
      ctx.beginPath();
      ctx.moveTo(hnd.x + ux * 2, hnd.y + uy * 2);
      ctx.lineTo(hnd.x - ux * len + nx * halfBase, hnd.y - uy * len + ny * halfBase);
      ctx.lineTo(hnd.x - ux * len - nx * halfBase, hnd.y - uy * len - ny * halfBase);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = hovered ? '#FFFFFF' : '#161412';
      ctx.lineWidth = hovered ? 1.5 : 1;
      ctx.stroke();
    } else if (layout.tool === 'scale') {
      ctx.fillRect(hnd.x - rad, hnd.y - rad, rad * 2, rad * 2);
      ctx.strokeStyle = '#161412';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hnd.x - rad, hnd.y - rad, rad * 2, rad * 2);
      if (hovered) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(hnd.x - rad - 2, hnd.y - rad - 2, rad * 2 + 4, rad * 2 + 4);
      }
    } else {
      ctx.beginPath();
      ctx.arc(hnd.x, hnd.y, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#161412';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (hovered) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(hnd.x, hnd.y, rad + 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (hovered || opts?.alwaysShowLabels) {
      const lx = hnd.x + ux * 15;
      const ly = hnd.y + uy * 15;
      ctx.fillStyle = hc ? '#0E0C0A' : 'rgba(22, 20, 18, 0.94)';
      ctx.strokeStyle = hnd.color;
      ctx.lineWidth = hc ? 1.75 : 1.25;
      ctx.beginPath();
      ctx.roundRect(lx - 8, ly - 8, 16, 16, 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = '700 10px "Segoe UI", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = hc ? '#FFFFFF' : '#F5F0E6';
      ctx.fillText(hnd.axis.toUpperCase(), lx, ly + 0.5);
    }
    hits.push({ axis: hnd.axis, x: hnd.x, y: hnd.y });
  }
  return hits;
}
