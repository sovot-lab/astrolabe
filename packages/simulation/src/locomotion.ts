import type { AstrolabeDocument, Vec3 } from '@astrolabe/core';
import type { SpatialWorld } from '@astrolabe/spatial';
import type { NodeMotions } from './nodeMotion.ts';

export const PLAYER_EYE_HEIGHT = 1.65;
const PLAYER_RADIUS = 0.34;
const MAX_SUBSTEP = 0.28;
const MAX_STEP_UP = 0.65;
const WALK_SPEED = 5.4;
const FLY_SPEED = 8.5;
const SPRINT_FACTOR = 1.85;
const GRAVITY = 18;
const TERMINAL_FALL = 24;

/** Held movement axes: forward/back, right/left strafe, and fly-mode up/down, each in -1..1. */
export interface LocomotionInput {
  forward: number;
  strafe: number;
  up: number;
  sprint: boolean;
}

/** Clamps a frame delta to the range the locomotion step is tuned for. */
export function clampLocomotionDt(dtSec: number): number {
  return Math.min(0.05, Math.max(0.001, dtSec));
}

/** World XZ movement for a forward and a screen-right strafe distance; screen right is [fz, 0, -fx]. */
export function walkMoveVector(yaw: number, forwardDist: number, strafeDist: number): [number, number] {
  const fx = Math.cos(yaw);
  const fz = Math.sin(yaw);
  const rx = fz;
  const rz = -fx;
  return [fx * forwardDist + rx * strafeDist, fz * forwardDist + rz * strafeDist];
}

/** Headless first-person body: horizontal sweep, step-up, gravity, ground snap, deep-fall recovery, and fly mode. */
export class PlayerController {
  flyMode = false;
  velY = 0;
  grounded = false;
  /** The surface under the feet: its node, the foot point in that node's authored frame, and in the world. */
  private stand: { nodeId: string; local: Vec3; foot: Vec3 } | null = null;

  reset(): void {
    this.stand = null;
    this.flyMode = false;
    this.velY = 0;
    this.grounded = false;
  }

  private sweep(pos: Vec3, moveX: number, moveZ: number, spatial: SpatialWorld, ignoreNodeIds?: ReadonlySet<string>, poses?: NodeMotions) {
    return spatial.sweepHorizontalStep(pos, moveX, moveZ, {
      eyeHeight: PLAYER_EYE_HEIGHT,
      radius: PLAYER_RADIUS,
      maxSubstep: MAX_SUBSTEP,
      maxStepUp: MAX_STEP_UP,
      ignoreNodeIds,
      poses,
    });
  }

  /** Carries a player standing on a node that moved since the last frame, as the game's moving platforms do. */
  private ride(eyePos: Vec3, spatial: SpatialWorld, ignoreNodeIds?: ReadonlySet<string>, poses?: NodeMotions): void {
    const stand = this.stand;
    if (!stand) return;
    // A teleport or respawn since the last frame leaves the platform behind.
    const foot: Vec3 = [eyePos[0], eyePos[1] - PLAYER_EYE_HEIGHT, eyePos[2]];
    if (foot.some((v, i) => Math.abs(v - stand.foot[i]!) > 1e-6)) return;
    const next = poses?.get(stand.nodeId)?.apply(stand.local) ?? stand.local;
    const dx = next[0] - foot[0];
    const dz = next[2] - foot[2];
    if (Math.hypot(dx, next[1] - foot[1], dz) < 1e-6) return;
    eyePos[1] = next[1] + PLAYER_EYE_HEIGHT;
    const swept = this.sweep(eyePos, dx, dz, spatial, ignoreNodeIds, poses);
    eyePos[0] = swept.pos[0];
    eyePos[2] = swept.pos[2];
  }

  /** Moves a fixed distance with no gravity; returns the new eye position. */
  tryStep(
    eyePos: Vec3,
    yaw: number,
    forwardDist: number,
    strafeDist: number,
    spatial: SpatialWorld,
    ignoreNodeIds?: ReadonlySet<string>,
    poses?: NodeMotions,
  ): Vec3 {
    const [moveX, moveZ] = walkMoveVector(yaw, forwardDist, strafeDist);
    if (this.flyMode) return [eyePos[0] + moveX, eyePos[1], eyePos[2] + moveZ];
    const swept = this.sweep(eyePos, moveX, moveZ, spatial, ignoreNodeIds, poses);
    this.grounded = swept.grounded;
    return swept.pos;
  }

  /** Advances one clamped frame of held input, updating eyePos in place. */
  step(
    dt: number,
    input: LocomotionInput,
    eyePos: Vec3,
    yaw: number,
    pitch: number,
    spatial: SpatialWorld,
    doc: AstrolabeDocument,
    ignoreNodeIds?: ReadonlySet<string>,
    poses?: NodeMotions,
  ): void {
    const speed = (this.flyMode ? FLY_SPEED : WALK_SPEED) * (input.sprint ? SPRINT_FACTOR : 1.0);
    const moving = input.forward !== 0 || input.strafe !== 0;
    const len = Math.hypot(input.forward, input.strafe) || 1;
    const nf = moving ? (input.forward / len) * speed * dt : 0;
    const ns = moving ? (input.strafe / len) * speed * dt : 0;
    const [moveX, moveZ] = walkMoveVector(yaw, nf, ns);

    if (this.flyMode) {
      eyePos[0] += moveX;
      eyePos[1] += Math.sin(pitch) * nf + input.up * speed * dt;
      eyePos[2] += moveZ;
      this.grounded = false;
      this.velY = 0;
      this.stand = null;
      return;
    }

    this.ride(eyePos, spatial, ignoreNodeIds, poses);
    const swept = this.sweep(eyePos, moveX, moveZ, spatial, ignoreNodeIds, poses);
    eyePos[0] = swept.pos[0];
    eyePos[2] = swept.pos[2];
    this.applyGravity(dt, eyePos, spatial, doc, poses);
  }

  private applyGravity(dt: number, eyePos: Vec3, spatial: SpatialWorld, doc: AstrolabeDocument, poses?: NodeMotions): void {
    this.stand = null;
    const footY = eyePos[1] - PLAYER_EYE_HEIGHT;
    const floorSample = spatial.floorsAt(eyePos[0], eyePos[2], { maxY: footY + MAX_STEP_UP, includeShell: true, poses })[0];
    const standOn = (y: number) => {
      const foot: Vec3 = [eyePos[0], y, eyePos[2]];
      const nodeId = floorSample!.nodeId;
      this.stand = { nodeId, local: poses?.get(nodeId)?.invert(foot) ?? foot, foot };
    };
    const floorY = floorSample ? floorSample.y : null;
    if (floorY !== null && footY <= floorY + 0.12 && this.velY <= 0) {
      this.land(eyePos, floorY);
      standOn(floorY);
      return;
    }
    this.velY = Math.max(-TERMINAL_FALL, this.velY - GRAVITY * dt);
    const nextFootY = footY + this.velY * dt;
    if (floorY !== null && nextFootY <= floorY) {
      this.land(eyePos, floorY);
      standOn(floorY);
      return;
    }
    let minNodeY = 0;
    for (const n of Object.values(doc.nodes)) {
      if (n && Number.isFinite(n.t[1]) && n.t[1] < minNodeY) minNodeY = n.t[1];
    }
    // Recover only 12 m below the deepest node, so deep basements are not treated as a void.
    if (nextFootY < Math.min(-12, minNodeY - 12)) {
      const recovery = spatial.floorsAt(eyePos[0], eyePos[2], { minY: -Infinity, maxY: Infinity, includeShell: true, poses })[0];
      this.land(eyePos, recovery ? recovery.y : Math.max(0, minNodeY));
      return;
    }
    eyePos[1] = nextFootY + PLAYER_EYE_HEIGHT;
    this.grounded = false;
  }

  private land(eyePos: Vec3, floorY: number): void {
    eyePos[1] = floorY + PLAYER_EYE_HEIGHT;
    this.velY = 0;
    this.grounded = true;
  }
}
