import type { LiquidKind, StageLiquidPlane, Vec3 } from '@astrolabe/core';

export const DEFAULT_LIQUID_EYE_HEIGHT_M = 1.65;

export interface LiquidState {
  key: string;
  kind: LiquidKind;
  submerged: boolean;
  swimmable: boolean;
  damagePerSec: number;
}

/**
 * Evaluates which stage liquid plane contains the player's foot position using each plane's AABB
 * `(t[0] +/- size[0]/2, t[2] +/- size[1]/2, y in [t[1] - depth, t[1]])`. When planes overlap,
 * hazardous planes take priority over non-hazardous planes, then higher DPS, then submerged.
 */
export function evaluatePlayerLiquidState(
  liquids: readonly StageLiquidPlane[],
  playerFootPos: Vec3,
  eyeHeightM = DEFAULT_LIQUID_EYE_HEIGHT_M,
): LiquidState | null {
  let best: LiquidState | null = null;
  const px = playerFootPos[0];
  const py = playerFootPos[1];
  const pz = playerFootPos[2];
  const eyeY = py + eyeHeightM;

  for (const plane of liquids) {
    const sizeX = plane.size[0];
    const sizeZ = plane.size[1];
    if (!Number.isFinite(sizeX) || !Number.isFinite(sizeZ) || sizeX <= 0 || sizeZ <= 0) continue;

    const depth = Number.isFinite(plane.depth) ? Math.max(0, plane.depth) : 0;
    const halfX = sizeX / 2;
    const halfZ = sizeZ / 2;
    const topY = plane.t[1];
    const bottomY = topY - depth;

    if (
      px < plane.t[0] - halfX ||
      px > plane.t[0] + halfX ||
      pz < plane.t[2] - halfZ ||
      pz > plane.t[2] + halfZ ||
      py < bottomY ||
      py > topY
    ) {
      continue;
    }

    const damagePerSec =
      typeof plane.damagePerSec === 'number' && Number.isFinite(plane.damagePerSec) && plane.damagePerSec > 0
        ? plane.damagePerSec
        : 0;

    const candidate: LiquidState = {
      key: plane.key,
      kind: plane.kind,
      submerged: eyeY < topY,
      swimmable: Boolean(plane.swimmable),
      damagePerSec,
    };

    if (
      !best ||
      candidate.damagePerSec > best.damagePerSec ||
      (candidate.damagePerSec === best.damagePerSec && candidate.submerged && !best.submerged)
    ) {
      best = candidate;
    }
  }

  return best;
}
