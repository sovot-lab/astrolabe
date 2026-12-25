import type { Vec3 } from '@astrolabe/core';
import { VIEW_FOV_DEG, type CameraState } from './types.ts';

export const MIN_ORBIT_DIST_M = 0.25;
export const MIN_ORBIT_PITCH_RAD = -1.48;
export const MAX_ORBIT_PITCH_RAD = 1.48;
export const DEFAULT_CAMERA_YAW = -0.78;
export const DEFAULT_CAMERA_PITCH = 0.48;
export const DRAG_SLOP_PX = 4;

export const TAU_DRAG_SPHERE = 0.048;
export const TAU_DRAG_PAN = 0.052;
export const TAU_WHEEL = 0.085;
export const TAU_FOCUS_GLIDE = 0.115;
export const TAU_RESET = 0.12;

export const ORBIT_RAD_PER_PX = 0.0055;
export const ZOOM_LOG_PER_PX = 0.008;

export type AltCameraDragMode = 'zoomSpin' | 'orbit' | 'pan';
export type OrbitArrowKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export interface OrbitCameraPose {
  yaw: number;
  pitch: number;
  dist: number;
  target: Vec3;
}

export interface OrbitCameraMods {
  altKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
}

export interface OrbitCameraBasis {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function wrapAngleDelta(diff: number): number {
  let d = diff % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function copyPose(p: OrbitCameraPose): OrbitCameraPose {
  return { yaw: p.yaw, pitch: p.pitch, dist: p.dist, target: [p.target[0], p.target[1], p.target[2]] };
}

/** Left-handed spherical camera basis matching `computeOrbitEye`. */
export function computeOrbitBasis(pose: OrbitCameraPose): OrbitCameraBasis {
  const cp = Math.cos(pose.pitch);
  const sp = Math.sin(pose.pitch);
  const cy = Math.cos(pose.yaw);
  const sy = Math.sin(pose.yaw);
  const eye: Vec3 = [
    pose.target[0] - cy * cp * pose.dist,
    pose.target[1] + sp * pose.dist,
    pose.target[2] - sy * cp * pose.dist,
  ];
  const fx = pose.target[0] - eye[0];
  const fy = pose.target[1] - eye[1];
  const fz = pose.target[2] - eye[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const forward: Vec3 = [fx / fl, fy / fl, fz / fl];
  const rx = forward[2];
  const rz = -forward[0];
  const rl = Math.hypot(rx, rz) || 1;
  const right: Vec3 = [rx / rl, 0, rz / rl];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return { eye, right, up, forward };
}

/** Maps drag modifier keys to zoom+spin, 3D orbit, or screen-plane pan. */
export function resolveAltCameraDragMode(
  _altKey: boolean,
  ctrlKey: boolean,
  shiftKey: boolean,
): AltCameraDragMode {
  if (ctrlKey && shiftKey) return 'pan';
  if (ctrlKey) return 'orbit';
  return 'zoomSpin';
}

export function altCameraCursorForMode(mode: AltCameraDragMode, dragging: boolean): string {
  if (mode === 'pan') return 'move';
  if (mode === 'orbit') return dragging ? 'grabbing' : 'grab';
  return 'zoom-in';
}

/**
 * Reconstructs spherical orbit parameters from a fixed world eye and focus target
 * so changing pivot keeps the camera position exact.
 */
export function poseFromEyeAndFocus(
  eye: Vec3,
  focus: Vec3,
  maxDistM: number,
  fallback?: OrbitCameraPose,
): OrbitCameraPose {
  const vx = focus[0] - eye[0];
  const vy = focus[1] - eye[1];
  const vz = focus[2] - eye[2];
  const rawLen = Math.hypot(vx, vy, vz);
  if (rawLen < 1e-4) {
    return {
      yaw: fallback?.yaw ?? DEFAULT_CAMERA_YAW,
      pitch: fallback?.pitch ?? DEFAULT_CAMERA_PITCH,
      dist: fallback?.dist ?? MIN_ORBIT_DIST_M,
      target: [focus[0], focus[1], focus[2]],
    };
  }
  const dist = clamp(rawLen, MIN_ORBIT_DIST_M, Math.max(MIN_ORBIT_DIST_M, maxDistM));
  const yaw = Math.atan2(vz, vx);
  // In computeOrbitBasis, eye.y = target.y + sin(pitch) * dist, so sin(pitch) = -vy / rawLen.
  const pitch = clamp(Math.asin(clamp(-vy / rawLen, -1, 1)), MIN_ORBIT_PITCH_RAD, MAX_ORBIT_PITCH_RAD);
  if (dist === rawLen && Math.abs(Math.asin(clamp(-vy / rawLen, -1, 1))) <= MAX_ORBIT_PITCH_RAD) {
    return { yaw, pitch, dist, target: [focus[0], focus[1], focus[2]] };
  }
  // A clamped distance or pitch moves the pivot off the focus point, never the eye.
  const flat = Math.cos(pitch) * dist;
  const target: Vec3 = [eye[0] + Math.cos(yaw) * flat, eye[1] - Math.sin(pitch) * dist, eye[2] + Math.sin(yaw) * flat];
  return { yaw, pitch, dist, target };
}

/** Re-pivots onto `point` while keeping the camera eye locked in world space. */
export function focusCameraOnPoint(
  camera: CameraState,
  point: Vec3,
  maxDistM: number,
): OrbitCameraPose {
  return poseFromEyeAndFocus(computeOrbitBasis(camera).eye, point, maxDistM, camera);
}

/** World units per CSS pixel at the focus plane for exact 1:1 cursor-locked panning. */
export function computePixelWorldScale(
  dist: number,
  viewportHeightPx: number,
  fovDeg = VIEW_FOV_DEG,
): number {
  return (2 * dist * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, viewportHeightPx);
}

/** Normalizes wheel delta across pixel, line, and page modes into clamped wheel notches. */
export function normalizeWheelNotches(deltaY: number, deltaMode = 0): number {
  const raw = deltaMode === 1 ? deltaY / 3 : deltaMode === 2 ? deltaY * 3 : deltaY / 100;
  return clamp(raw, -3, 3);
}

/** Applies a camera drag delta in place using spherical orbit, log zoom, or 1:1 screen-plane pan. */
export function applyOrbitCameraDragDelta(
  state: OrbitCameraPose,
  mode: AltCameraDragMode,
  dx: number,
  dy: number,
  maxDistM: number,
  viewportHeightPx = 720,
): void {
  const capDist = Math.max(MIN_ORBIT_DIST_M, maxDistM);
  if (mode === 'zoomSpin') {
    state.yaw -= dx * ORBIT_RAD_PER_PX;
    state.dist = clamp(state.dist * Math.exp(dy * ZOOM_LOG_PER_PX), MIN_ORBIT_DIST_M, capDist);
    return;
  }
  if (mode === 'orbit') {
    state.yaw -= dx * ORBIT_RAD_PER_PX;
    state.pitch = clamp(state.pitch + dy * ORBIT_RAD_PER_PX, MIN_ORBIT_PITCH_RAD, MAX_ORBIT_PITCH_RAD);
    return;
  }
  const { right, up } = computeOrbitBasis(state);
  const s = computePixelWorldScale(state.dist, viewportHeightPx);
  state.target = [
    state.target[0] - right[0] * dx * s + up[0] * dy * s,
    state.target[1] - right[1] * dx * s + up[1] * dy * s,
    state.target[2] - right[2] * dx * s + up[2] * dy * s,
  ];
}

/** Applies Alt+Arrow camera stepping scaled by `stepScale` (1 = discrete step). */
export function applyOrbitCameraArrowKey(
  state: OrbitCameraPose,
  key: OrbitArrowKey,
  mods: OrbitCameraMods,
  maxDistM: number,
  stepScale = 1,
): boolean {
  if (!mods.altKey) return false;
  const capDist = Math.max(MIN_ORBIT_DIST_M, maxDistM);
  const mode = resolveAltCameraDragMode(mods.altKey, mods.ctrlKey, mods.shiftKey);
  if (mode === 'pan') {
    const { right, up } = computeOrbitBasis(state);
    const step = state.dist * 0.06 * stepScale;
    const dx = key === 'ArrowRight' ? step : key === 'ArrowLeft' ? -step : 0;
    const dy = key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0;
    state.target = [
      state.target[0] + right[0] * dx + up[0] * dy,
      state.target[1] + right[1] * dx + up[1] * dy,
      state.target[2] + right[2] * dx + up[2] * dy,
    ];
    return true;
  }
  if (mode === 'orbit') {
    const step = 0.08 * stepScale;
    if (key === 'ArrowLeft') state.yaw += step;
    else if (key === 'ArrowRight') state.yaw -= step;
    else if (key === 'ArrowUp') state.pitch = clamp(state.pitch - step, MIN_ORBIT_PITCH_RAD, MAX_ORBIT_PITCH_RAD);
    else state.pitch = clamp(state.pitch + step, MIN_ORBIT_PITCH_RAD, MAX_ORBIT_PITCH_RAD);
    return true;
  }
  const yawStep = 0.08 * stepScale;
  if (key === 'ArrowLeft') state.yaw += yawStep;
  else if (key === 'ArrowRight') state.yaw -= yawStep;
  else if (key === 'ArrowUp') state.dist = clamp(state.dist * Math.exp(-0.128 * stepScale), MIN_ORBIT_DIST_M, capDist);
  else state.dist = clamp(state.dist * Math.exp(0.122 * stepScale), MIN_ORBIT_DIST_M, capDist);
  return true;
}

/**
 * Hybrid camera kinematics rig combining anchored-eye focus glides, exact circular
 * spherical orbit damping, log-space zoom damping, and continuous held-arrow velocity.
 */
export class OrbitCameraRig {
  goal: OrbitCameraPose = {
    yaw: DEFAULT_CAMERA_YAW,
    pitch: DEFAULT_CAMERA_PITCH,
    dist: 26.5,
    target: [0, 0, 0],
  };
  defaultFramedDist = 26.5;
  private rafId: number | null = null;
  private lastMs = 0;
  private tau = TAU_DRAG_SPHERE;
  private activeFocus: { lockedEye: Vec3; targetGoal: Vec3; maxDistM: number } | null = null;
  private heldArrows = new Set<OrbitArrowKey>();
  private arrowMods: OrbitCameraMods = { altKey: false, ctrlKey: false, shiftKey: false };
  private arrowMaxDistM = 220;

  syncFromCamera(camera: CameraState): void {
    this.stop();
    this.activeFocus = null;
    this.goal = copyPose(camera);
  }

  recordFramedDefault(dist: number): void {
    this.defaultFramedDist = Math.max(MIN_ORBIT_DIST_M, dist);
  }

  getGoalClone(camera: CameraState): OrbitCameraPose {
    // During a focus glide the goal is the end of the glide, not the pose in flight.
    if (this.rafId === null) {
      return copyPose(camera);
    }
    return copyPose(this.goal);
  }

  /** Glides gaze straight to `point` while keeping the camera eye locked in world space. */
  glideFocusTo(
    point: Vec3,
    camera: CameraState,
    maxDistM: number,
    reducedMotion: boolean,
    onFrame: () => void,
  ): void {
    const lockedEye = computeOrbitBasis(camera).eye;
    const capMax = Math.max(MIN_ORBIT_DIST_M, maxDistM);
    // Glide to the reachable pivot, so a clamped focus point cannot keep the loop running.
    const targetGoal = poseFromEyeAndFocus(lockedEye, point, capMax, camera).target;
    if (reducedMotion || typeof requestAnimationFrame !== 'function') {
      this.stop();
      this.activeFocus = null;
      this.goal = poseFromEyeAndFocus(lockedEye, targetGoal, capMax, camera);
      this.applyPose(camera, this.goal);
      onFrame();
      return;
    }
    this.activeFocus = { lockedEye, targetGoal, maxDistM: capMax };
    this.tau = TAU_FOCUS_GLIDE;
    this.goal = poseFromEyeAndFocus(lockedEye, targetGoal, capMax, camera);
    this.ensureLoop(camera, onFrame);
  }

  setGoal(
    next: OrbitCameraPose,
    camera: CameraState,
    reducedMotion: boolean,
    onFrame: () => void,
    tau = TAU_DRAG_SPHERE,
  ): void {
    this.activeFocus = null;
    this.tau = Math.max(0.01, tau);
    this.goal = {
      yaw: next.yaw,
      pitch: clamp(next.pitch, MIN_ORBIT_PITCH_RAD, MAX_ORBIT_PITCH_RAD),
      dist: Math.max(MIN_ORBIT_DIST_M, next.dist),
      target: [next.target[0], next.target[1], next.target[2]],
    };
    if (reducedMotion || typeof requestAnimationFrame !== 'function') {
      this.stop();
      this.applyPose(camera, this.goal);
      onFrame();
      return;
    }
    this.ensureLoop(camera, onFrame);
  }

  /** Updates held Alt+Arrow state for continuous frame-rate-independent stepping. */
  setArrowKeyState(
    key: OrbitArrowKey,
    pressed: boolean,
    mods: OrbitCameraMods,
    camera: CameraState,
    maxDistM: number,
    reducedMotion: boolean,
    onFrame: () => void,
  ): void {
    this.arrowMods = { ...mods };
    this.arrowMaxDistM = Math.max(MIN_ORBIT_DIST_M, maxDistM);
    if (pressed && mods.altKey) {
      if (this.activeFocus) {
        this.activeFocus = null;
        this.goal = copyPose(camera);
      } else if (this.rafId === null) {
        this.goal = copyPose(camera);
      }
      this.heldArrows.add(key);
      this.tau = mods.ctrlKey && mods.shiftKey ? TAU_DRAG_PAN : TAU_DRAG_SPHERE;
      if (reducedMotion || typeof requestAnimationFrame !== 'function') {
        applyOrbitCameraArrowKey(this.goal, key, mods, this.arrowMaxDistM, 1);
        this.applyPose(camera, this.goal);
        onFrame();
        return;
      }
      this.ensureLoop(camera, onFrame);
      return;
    }
    this.heldArrows.delete(key);
  }

  /** Applies Ctrl, Shift, and Alt changes to arrows that are already held. */
  setArrowMods(mods: OrbitCameraMods): void {
    this.arrowMods = { ...mods };
    this.tau = this.heldArrows.size > 0 ? (mods.ctrlKey && mods.shiftKey ? TAU_DRAG_PAN : TAU_DRAG_SPHERE) : this.tau;
  }

  clearArrowKeys(): void {
    this.heldArrows.clear();
  }

  /** Advances the rig by `dtSec` and returns true if motion is still active. */
  stepForTest(dtSec: number, camera: CameraState): boolean {
    return this.advance(Math.min(0.05, Math.max(0.001, dtSec)), camera);
  }

  private advance(dt: number, camera: CameraState): boolean {
    if (this.heldArrows.size > 0 && this.arrowMods.altKey) {
      this.activeFocus = null;
      const stepScale = dt * 15;
      for (const key of this.heldArrows) {
        applyOrbitCameraArrowKey(this.goal, key, this.arrowMods, this.arrowMaxDistM, stepScale);
      }
    }

    if (this.activeFocus) {
      const { lockedEye, targetGoal, maxDistM } = this.activeFocus;
      const alpha = 1 - Math.exp(-dt / TAU_FOCUS_GLIDE);
      const dx = targetGoal[0] - camera.target[0];
      const dy = targetGoal[1] - camera.target[1];
      const dz = targetGoal[2] - camera.target[2];
      if (Math.hypot(dx, dy, dz) < 1e-3) {
        const finalPose = poseFromEyeAndFocus(lockedEye, targetGoal, maxDistM, camera);
        this.applyPose(camera, finalPose);
        this.goal = copyPose(finalPose);
        this.activeFocus = null;
        return false;
      }
      const nextTarget: Vec3 = [
        camera.target[0] + dx * alpha,
        camera.target[1] + dy * alpha,
        camera.target[2] + dz * alpha,
      ];
      this.applyPose(camera, poseFromEyeAndFocus(lockedEye, nextTarget, maxDistM, camera));
      return true;
    }

    const alpha = 1 - Math.exp(-dt / this.tau);
    const dyaw = wrapAngleDelta(this.goal.yaw - camera.yaw);
    const dpitch = this.goal.pitch - camera.pitch;
    const logCur = Math.log(Math.max(MIN_ORBIT_DIST_M, camera.dist));
    const logGoal = Math.log(Math.max(MIN_ORBIT_DIST_M, this.goal.dist));
    const dLogDist = logGoal - logCur;
    const dtx = this.goal.target[0] - camera.target[0];
    const dty = this.goal.target[1] - camera.target[1];
    const dtz = this.goal.target[2] - camera.target[2];
    const done =
      this.heldArrows.size === 0 &&
      Math.abs(dyaw) < 1e-4 &&
      Math.abs(dpitch) < 1e-4 &&
      Math.abs(dLogDist) < 5e-4 &&
      Math.hypot(dtx, dty, dtz) < 1e-3;
    if (done) {
      this.applyPose(camera, this.goal);
      return false;
    }
    camera.yaw += dyaw * alpha;
    camera.pitch += dpitch * alpha;
    camera.dist = Math.exp(logCur + dLogDist * alpha);
    camera.target = [
      camera.target[0] + dtx * alpha,
      camera.target[1] + dty * alpha,
      camera.target[2] + dtz * alpha,
    ];
    return true;
  }

  private ensureLoop(camera: CameraState, onFrame: () => void): void {
    if (this.rafId !== null) return;
    this.lastMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastMs) / 1000));
      this.lastMs = now;
      const keepGoing = this.advance(dt, camera);
      onFrame();
      if (keepGoing) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private applyPose(camera: CameraState, pose: OrbitCameraPose): void {
    camera.yaw = pose.yaw;
    camera.pitch = pose.pitch;
    camera.dist = pose.dist;
    camera.target = [pose.target[0], pose.target[1], pose.target[2]];
  }

  private stop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  dispose(): void {
    this.clearArrowKeys();
    this.activeFocus = null;
    this.stop();
  }
}
