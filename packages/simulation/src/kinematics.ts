import {
  classicActionAxisVector,
  isClassicRotateAction,
  METRES_PER_UNIT,
  type ActionLinkComponent,
  type Vec3,
  type WaypointPathComponent,
} from '@astrolabe/core';
import type { KinematicsTrack } from './types.ts';

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export const isRotateActionFlag: (actionFlag: number) => boolean = isClassicRotateAction;

/** Translation (0x01) and the fixed-direction slides (0x02 to 0x07). */
function isTranslateActionFlag(actionFlag: number): boolean {
  return actionFlag >= 0x01 && actionFlag <= 0x07;
}

export function isMoveActionFlag(actionFlag: number): boolean {
  return isTranslateActionFlag(actionFlag) || isRotateActionFlag(actionFlag);
}

/** Computes a deterministic world-space offset from an ActionLink axis and magnitude. */
export function computeActionTargetOffset(al: ActionLinkComponent): Vec3 {
  return computeSignedActionOffset(al);
}

/** Flags 0x02 to 0x07 slide along their own direction, listed here as the matching translation axis. */
const FIXED_SLIDE_AXIS: Readonly<Record<number, number>> = { 2: 2, 3: 1, 4: 4, 5: 3, 6: 6, 7: 5 };
/** The duration the game gives those slides, in twentieths of a second. */
const FIXED_SLIDE_DURATION = 50;

/**
 * Classic translation offset for axes 1=-X, 2=+X, 3=-Y, 4=+Y, 5=-Z, 6=+Z. DFU mirrors X and Z for
 * translations (RDBLayout.GetTranslationActionVector) but not for rotations.
 */
export function computeSignedActionOffset(al: ActionLinkComponent): Vec3 {
  if (!isTranslateActionFlag(al.actionFlag)) return [0, 0, 0];
  const fixed = FIXED_SLIDE_AXIS[al.actionFlag];
  const axis = fixed ?? al.axis;
  // A fixed slide reads its distance from the raw axis byte, not from magnitude.
  const units = fixed ? al.axis * 8 : al.magnitude;
  const distM = Number.isFinite(units) ? Math.abs(units) * METRES_PER_UNIT : 0;
  const [dx, dy, dz] = classicActionAxisVector(axis);
  return [axis === 1 || axis === 2 ? -dx * distM : dx * distM, dy * distM, axis === 5 || axis === 6 ? -dz * distM : dz * distM];
}

/** Classic target rotation in radians (512 units = 90 degrees); zero for non-rotating flags. */
export function computeActionTargetRotationRad(al: ActionLinkComponent): Vec3 {
  if (!isRotateActionFlag(al.actionFlag)) return [0, 0, 0];
  // Open Door ignores axis and magnitude: DaggerfallActionDoor.OpenAngle is -90 degrees about Y.
  if (al.actionFlag === 0x12) return [0, -Math.PI / 2, 0];
  const magUnits = Number.isFinite(al.magnitude) && al.magnitude !== 0 ? al.magnitude : 0;
  const rad = magUnits !== 0
    ? Math.max(-Math.PI * 2, Math.min(Math.PI * 2, (magUnits / 512) * (Math.PI / 2)))
    : Math.PI / 2;
  const [dx, dy, dz] = classicActionAxisVector(al.axis);
  return [dx * rad, dy * rad, dz * rad];
}

export interface ActionPreviewPose {
  offset: Vec3;
  rotationRad: Vec3;
  isRotation: boolean;
}

/** Evaluates a node's preview pose at progress01 in [0, 1]; teleports (0x0E) stay stationary. */
export function computeActionPreviewPose(al: ActionLinkComponent, progress01: number): ActionPreviewPose {
  const t = Math.max(0, Math.min(1, Number.isFinite(progress01) ? progress01 : 0));
  if (al.actionFlag === 0x0e) {
    return { offset: [0, 0, 0], rotationRad: [0, 0, 0], isRotation: false };
  }
  if (isRotateActionFlag(al.actionFlag)) {
    const rot = computeActionTargetRotationRad(al);
    return { offset: [0, 0, 0], rotationRad: [rot[0] * t, rot[1] * t, rot[2] * t], isRotation: true };
  }
  const off = computeSignedActionOffset(al);
  return { offset: [off[0] * t, off[1] * t, off[2] * t], rotationRad: [0, 0, 0], isRotation: false };
}

/** Starts a rotation track (0x08/0x12) or a translation track; other ActionLink flags move nothing. */
export function startActionLinkMotion(
  nodeId: string,
  al: ActionLinkComponent | undefined,
  kinematics: Map<string, KinematicsTrack>,
  nodeAnimOffsets: Map<string, Vec3>,
  rotationKinematics?: Map<string, KinematicsTrack>,
  nodeAnimRotations?: Map<string, Vec3>,
): void {
  const duration = al ? computeActionDurationSec(al) : 0.6;
  if (al && !isMoveActionFlag(al.actionFlag)) return;
  if (al && isRotateActionFlag(al.actionFlag)) {
    if (rotationKinematics) startKinematicsTrack(rotationKinematics, nodeId, computeActionTargetRotationRad(al), duration, nodeAnimRotations);
    return;
  }
  startKinematicsTrack(kinematics, nodeId, al ? computeActionTargetOffset(al) : [0, 2.4, 0], duration, nodeAnimOffsets);
}

/** Converts classic ActionLink duration ticks into smooth animation seconds. */
export function computeActionDurationSec(al: ActionLinkComponent): number {
  // Doors swing at their own pace (DaggerfallActionDoor.OpenDuration).
  if (al.actionFlag === 0x12 || al.actionFlag === 0x14) return 1.5;
  const ticks = FIXED_SLIDE_AXIS[al.actionFlag] ? FIXED_SLIDE_DURATION : al.duration;
  return Number.isFinite(ticks) && ticks > 0 ? ticks / 20 : 0;
}

export function startKinematicsTrack(
  tracks: Map<string, KinematicsTrack>,
  nodeId: string,
  to: Vec3,
  durationSec = 0.6,
  nodeAnimOffsets?: Map<string, Vec3>,
): void {
  const existing = tracks.get(nodeId);
  const current = nodeAnimOffsets?.get(nodeId) ?? existing?.from ?? [0, 0, 0];
  tracks.set(nodeId, {
    nodeId,
    from: [current[0], current[1], current[2]],
    to: [to[0], to[1], to[2]],
    elapsedSec: 0,
    durationSec: Math.max(0.05, durationSec),
  });
}

export function stepKinematicsTracks(
  tracks: Map<string, KinematicsTrack>,
  dtSec: number,
  nodeAnimOffsets: Map<string, Vec3>,
): void {
  const finished: string[] = [];
  for (const [id, track] of tracks) {
    track.elapsedSec = Math.min(track.durationSec, track.elapsedSec + dtSec);
    const u = smoothstep(track.elapsedSec / track.durationSec);
    const next: Vec3 = [
      track.from[0] + (track.to[0] - track.from[0]) * u,
      track.from[1] + (track.to[1] - track.from[1]) * u,
      track.from[2] + (track.to[2] - track.from[2]) * u,
    ];
    nodeAnimOffsets.set(id, next);
    if (track.elapsedSec >= track.durationSec) finished.push(id);
  }
  for (const id of finished) tracks.delete(id);
}

/** Samples world-space patrol coordinates with deterministic loop or ping-pong and vertex wait pauses. */
export function sampleWaypointPatrol(wp: WaypointPathComponent, timeSec: number): Vec3 {
  const pts = wp.points;
  if (pts.length === 0) return [0, 0, 0];
  if (pts.length === 1) return [...pts[0]!];

  const spd = Math.max(0.2, wp.speed);
  const wait = Math.max(0, wp.waitSec);
  const forwardSegs = pts.length - 1;
  const segCount = wp.loop ? pts.length : forwardSegs * 2;
  const segTimes: number[] = [];
  let cycleSec = 0;

  for (let i = 0; i < segCount; i++) {
    const aIdx = wp.loop ? i : i < forwardSegs ? i : forwardSegs * 2 - i;
    const bIdx = wp.loop ? (i + 1) % pts.length : i < forwardSegs ? i + 1 : aIdx - 1;
    const a = pts[aIdx]!;
    const b = pts[bIdx]!;
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const moveTime = dist / spd;
    segTimes.push(moveTime + wait);
    cycleSec += moveTime + wait;
  }

  if (cycleSec < 1e-4) return [...pts[0]!];
  const tCycle = ((timeSec % cycleSec) + cycleSec) % cycleSec;
  let acc = 0;

  for (let i = 0; i < segCount; i++) {
    const aIdx = wp.loop ? i : i < forwardSegs ? i : forwardSegs * 2 - i;
    const bIdx = wp.loop ? (i + 1) % pts.length : i < forwardSegs ? i + 1 : aIdx - 1;
    const totalSegSec = segTimes[i]!;
    const moveSec = Math.max(0, totalSegSec - wait);
    if (acc + totalSegSec >= tCycle || i === segCount - 1) {
      const local = Math.max(0, tCycle - acc);
      if (local <= wait || moveSec < 1e-4) return [...pts[aIdx]!];
      const u = Math.max(0, Math.min(1, (local - wait) / moveSec));
      const a = pts[aIdx]!;
      const b = pts[bIdx]!;
      return [
        a[0] + (b[0] - a[0]) * u,
        a[1] + (b[1] - a[1]) * u,
        a[2] + (b[2] - a[2]) * u,
      ];
    }
    acc += totalSegSec;
  }
  return [...pts[0]!];
}
