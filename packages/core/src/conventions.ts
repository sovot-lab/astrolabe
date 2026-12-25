import type { EdgeAxis, Vec3 } from './schema.ts';

/** World frame for every authored position: meters, left-handed, Y up. */
export const WORLD_AXES = {
  handedness: 'left',
  east: [1, 0, 0],
  up: [0, 1, 0],
  north: [0, 0, 1],
} as const satisfies { handedness: 'left'; east: Vec3; up: Vec3; north: Vec3 };

/**
 * Unit step for each grid-local edge label used by dungeon cells, door sockets, and modular pieces.
 * These labels predate WORLD_AXES and are grid-local: 'N' steps toward -Z and 'S' toward +Z, so the
 * 'N' edge faces world south. The 23-piece modular catalog encodes its socket positions this way.
 */
export const EDGE_DIR: Readonly<Record<EdgeAxis, Readonly<Vec3>>> = {
  N: [0, 0, -1],
  S: [0, 0, 1],
  E: [1, 0, 0],
  W: [-1, 0, 0],
};

export const EDGE_OPPOSITE: Readonly<Record<EdgeAxis, EdgeAxis>> = { N: 'S', S: 'N', E: 'W', W: 'E' };
