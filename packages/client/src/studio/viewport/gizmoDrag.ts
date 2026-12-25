import type { Vec3 } from '@astrolabe/core';
import { GIZMO_ORIGIN_LIFT_M, type GizmoAxis } from '../render/gizmoOverlay.ts';
import { computeOrbitBasis } from './orbitCameraRig.ts';
import { VIEW_FOV_DEG, type CameraState } from './types.ts';

/** Share of the face-on pixel scale below which a foreshortened axis stops speeding the drag up. */
const MIN_AXIS_FORESHORTEN = 0.25;

export interface GizmoScreenAxis {
  /** Unit screen direction in which the axis grows. */
  ux: number;
  uy: number;
  /** Screen pixels per metre of travel along the axis at the gizmo. */
  pxPerM: number;
}

/** Projects a world gizmo axis at a node position into the orbit view. */
export function gizmoScreenAxis(camera: CameraState, nodePos: Vec3, axis: GizmoAxis, viewportHeightPx: number): GizmoScreenAxis {
  const { eye, right, up, forward } = computeOrbitBasis(camera);
  const rel: Vec3 = [nodePos[0] - eye[0], nodePos[1] + GIZMO_ORIGIN_LIFT_M - eye[1], nodePos[2] - eye[2]];
  const i = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  const dot = (a: Vec3) => a[0] * rel[0] + a[1] * rel[1] + a[2] * rel[2];
  const depth = Math.max(0.25, dot(forward));
  const focalPx = viewportHeightPx / (2 * Math.tan((VIEW_FOV_DEG * Math.PI) / 360));
  const vx = (focalPx * (right[i]! * depth - dot(right) * forward[i]!)) / (depth * depth);
  const vy = (-focalPx * (up[i]! * depth - dot(up) * forward[i]!)) / (depth * depth);
  const len = Math.hypot(vx, vy);
  const pxPerM = Math.max(len, (MIN_AXIS_FORESHORTEN * focalPx) / depth);
  // An axis pointing straight at the eye has no screen direction, so dragging up moves away from the eye.
  if (len < 1e-6) return { ux: 0, uy: forward[i]! >= 0 ? -1 : 1, pxPerM };
  return { ux: vx / len, uy: vy / len, pxPerM };
}
