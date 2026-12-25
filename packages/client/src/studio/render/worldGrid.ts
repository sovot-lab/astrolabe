import type { Vec3 } from '@astrolabe/core';

/** Daggerfall-modular grid: 3.2 m RDB module lines, 51.2 m RDB block lines. */
export const GRID_MINOR_M = 3.2;
export const GRID_MAJOR_M = 51.2;
const MINOR_PER_MAJOR = Math.round(GRID_MAJOR_M / GRID_MINOR_M);

/** Direction 1 warm graphite (minor) and charcoal-umber (major) grid tones, RGBA 0..1. */
export const GRID_MINOR_RGBA: readonly [number, number, number, number] = [0.42, 0.39, 0.35, 0.16];
export const GRID_MAJOR_RGBA: readonly [number, number, number, number] = [0.6, 0.54, 0.46, 0.36];

/** Dock snap cycle in Daggerfall-modular steps; 0 is Off. */
export const SNAP_STEPS_M: readonly number[] = [0.2, 0.8, 1.6, 3.2, 0];
export const DEFAULT_SNAP_STEP_M = SNAP_STEPS_M[0]!;

export function nextSnapStep(current: number): number {
  const idx = SNAP_STEPS_M.findIndex((s) => Math.abs(s - current) < 1e-6);
  return idx < 0 ? DEFAULT_SNAP_STEP_M : SNAP_STEPS_M[(idx + 1) % SNAP_STEPS_M.length]!;
}

export function snapStepLabel(step: number): string {
  return step > 0 ? `${step}m` : 'Off';
}

/** Grid plane height: the active slice height when the slice is on, otherwise world ground. */
export function worldGridY(sliceY: number): number {
  return Number.isFinite(sliceY) ? sliceY + 0.01 : 0.01;
}

/**
 * Appends world-anchored grid lines (x, y, z, r, g, b, a per vertex) covering the RDB blocks around
 * `target`. Lines sit on exact multiples of 3.2 m, so they stay fixed in the world as the camera moves.
 */
export function appendWorldGridLines(verts: number[], target: Vec3, y: number, blockRadius = 1): void {
  const x0 = (Math.floor(target[0] / GRID_MAJOR_M) - blockRadius) * MINOR_PER_MAJOR;
  const x1 = (Math.floor(target[0] / GRID_MAJOR_M) + blockRadius + 1) * MINOR_PER_MAJOR;
  const z0 = (Math.floor(target[2] / GRID_MAJOR_M) - blockRadius) * MINOR_PER_MAJOR;
  const z1 = (Math.floor(target[2] / GRID_MAJOR_M) + blockRadius + 1) * MINOR_PER_MAJOR;
  const ax = x0 * GRID_MINOR_M;
  const bx = x1 * GRID_MINOR_M;
  const az = z0 * GRID_MINOR_M;
  const bz = z1 * GRID_MINOR_M;
  const push = (pa: Vec3, pb: Vec3, c: readonly [number, number, number, number]) => {
    verts.push(pa[0], pa[1], pa[2], c[0], c[1], c[2], c[3], pb[0], pb[1], pb[2], c[0], c[1], c[2], c[3]);
  };
  for (let k = x0; k <= x1; k++) {
    const x = k * GRID_MINOR_M;
    push([x, y, az], [x, y, bz], k % MINOR_PER_MAJOR === 0 ? GRID_MAJOR_RGBA : GRID_MINOR_RGBA);
  }
  for (let k = z0; k <= z1; k++) {
    const z = k * GRID_MINOR_M;
    push([ax, y, z], [bx, y, z], k % MINOR_PER_MAJOR === 0 ? GRID_MAJOR_RGBA : GRID_MINOR_RGBA);
  }
}
