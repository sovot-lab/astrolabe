import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type AstrolabeDocument, type Vec3 } from '@astrolabe/core';
import { createArch3dMeshLookup, getModularPieceByModelId, SpatialWorld, type SpatialMeshInstance } from '@astrolabe/spatial';
import { PlayerController } from '../src/index.ts';

const EYE = 1.65;
const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const ARCH3D_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'ARCH3D.BSA') : '';
const emptyDoc = () => createBlankDungeonDocument({ title: 'Walk' });

/** Holds forward toward each goal in turn; returns the foot position where it arrived or stopped. */
function walk(world: SpatialWorld, doc: AstrolabeDocument, from: Vec3, goals: Vec3[]): { arrived: boolean; foot: Vec3 } {
  const player = new PlayerController();
  const eye: Vec3 = [from[0], from[1] + EYE, from[2]];
  const foot = (): Vec3 => [eye[0], eye[1] - EYE, eye[2]];
  for (const goal of goals) {
    const left = () => Math.hypot(goal[0] - eye[0], goal[2] - eye[2]);
    let stuck = 0;
    for (let i = 0; i < 1500 && left() >= 0.12; i++) {
      const [x, , z] = eye;
      const yaw = Math.atan2(goal[2] - z, goal[0] - x);
      player.step(1 / 60, { forward: 1, strafe: 0, up: 0, sprint: false }, eye, yaw, 0, world, doc);
      stuck = Math.hypot(eye[0] - x, eye[2] - z) < 1e-4 ? stuck + 1 : 0;
      if (stuck > 20) return { arrived: false, foot: foot() };
    }
    if (left() >= 0.12) return { arrived: false, foot: foot() };
  }
  // Let gravity finish a descent before the height is read.
  for (let i = 0; i < 60; i++) player.step(1 / 60, { forward: 0, strafe: 0, up: 0, sprint: false }, eye, 0, 0, world, doc);
  return { arrived: true, foot: foot() };
}

/** A quad whose front face follows a, b, c, d. */
function quad(id: string, a: Vec3, b: Vec3, c: Vec3, d: Vec3): SpatialMeshInstance {
  const points = [a, b, c, d];
  const axis = (i: 0 | 1 | 2) => points.map((p) => p[i]);
  return {
    id, nodeId: id, parentBlockId: 'b',
    positions: new Float32Array(points.flat()),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    bounds: { min: [Math.min(...axis(0)), Math.min(...axis(1)), Math.min(...axis(2))], max: [Math.max(...axis(0)), Math.max(...axis(1)), Math.max(...axis(2))] },
  };
}

// Surfaces span x -1..1 and are crossed walking toward +z.
const floor = (id: string, y: number, z0: number, z1: number) => quad(id, [-1, y, z0], [-1, y, z1], [1, y, z1], [1, y, z0]);
const ramp = (id: string, y0: number, y1: number, z0: number, z1: number) =>
  quad(id, [-1, y0, z0], [-1, y1, z1], [1, y1, z1], [1, y0, z0]);
const ceiling = (id: string, y0: number, y1: number, z0: number, z1: number) =>
  quad(id, [-1, y0, z0], [1, y0, z0], [1, y1, z1], [-1, y1, z1]);
const riser = (id: string, z: number, y0: number, y1: number) => quad(id, [-1, y0, z], [1, y0, z], [1, y1, z], [-1, y1, z]);

/** Treads and risers of equal rise and depth starting at z 0, with a landing at the top. */
function stairs(count: number, rise: number, depth: number): SpatialMeshInstance[] {
  const out = [floor('start', 0, -3, 0)];
  for (let i = 0; i < count; i++) {
    out.push(riser(`r${i}`, i * depth, i * rise, (i + 1) * rise));
    out.push(floor(`t${i}`, (i + 1) * rise, i * depth, (i + 1) * depth));
  }
  out.push(floor('top', count * rise, count * depth, count * depth + 3));
  return out;
}

describe('Walk Mode on stairs and ramps', () => {
  it('climbs and descends a ramp under a ceiling that slopes with it', () => {
    const world = new SpatialWorld([
      floor('low', 0, -3, 0), ramp('ramp', 0, 3.2, 0, 6.4), floor('high', 3.2, 6.4, 9.4),
      ceiling('ceil', 3.2, 6.4, 0, 6.4),
    ]);
    const up = walk(world, emptyDoc(), [0, 0, -2], [[0, 0, 8]]);
    expect(up.arrived, `${up.foot}`).toBe(true);
    expect(up.foot[1]).toBeCloseTo(3.2, 1);
    const down = walk(world, emptyDoc(), [0, 3.2, 8], [[0, 0, -2]]);
    expect(down.arrived).toBe(true);
    expect(down.foot[1]).toBeCloseTo(0, 1);
  });

  it('blocks a sloped ceiling only where it comes down into the body band', () => {
    const world = new SpatialWorld([ceiling('ceil', 1, 4, 0, 6)]);
    expect(world.testClearance(0, 0, 3).blocked).toBe(false);
    expect(world.testClearance(0, 0, 0.8).blocked).toBe(true);
  });

  it('climbs and descends steep stairs', () => {
    const world = new SpatialWorld(stairs(8, 0.4, 0.4));
    const up = walk(world, emptyDoc(), [0, 0, -2], [[0, 0, 5]]);
    expect(up.arrived).toBe(true);
    expect(up.foot[1]).toBeCloseTo(3.2, 1);
    const down = walk(world, emptyDoc(), [0, 3.2, 5], [[0, 0, -2]]);
    expect(down.arrived).toBe(true);
    expect(down.foot[1]).toBeCloseTo(0, 1);
  });

  it('does not climb a ledge above the step height', () => {
    const world = new SpatialWorld([floor('low', 0, -3, 0), riser('face', 0, 0, 0.8), floor('ledge', 0.8, 0, 3)]);
    const res = walk(world, emptyDoc(), [0, 0, -2], [[0, 0, 2]]);
    expect(res.arrived).toBe(false);
    expect(res.foot[2]).toBeLessThan(0);
    expect(res.foot[1]).toBeCloseTo(0, 5);
  });

  it('does not pass a wall behind a step', () => {
    const world = new SpatialWorld([...stairs(1, 0.4, 0.4), riser('wall', 0.4, 0, 3)]);
    const res = walk(world, emptyDoc(), [0, 0, -2], [[0, 0, 2]]);
    expect(res.arrived).toBe(false);
    expect(res.foot[2]).toBeLessThan(0.4);
  });

  it('does not step up under a ceiling too low for the body', () => {
    // The ceiling starts past the edge and the body starts close enough that one step reaches both.
    for (const height of [0.9, 1.0, 1.25]) {
      const world = new SpatialWorld([
        floor('low', 0, -3, 0), riser('face', 0, 0, 0.6), floor('ledge', 0.6, 0, 3), ceiling('ceil', height, height, 0.3, 3),
      ]);
      const res = walk(world, emptyDoc(), [0, 0, -0.05], [[0, 0, 2]]);
      expect(res.arrived, String(height)).toBe(false);
      expect(res.foot[2], String(height)).toBeLessThan(0);
      expect(res.foot[1], String(height)).toBeCloseTo(0, 5);
    }
  });
});

describe('Walk Mode on the modular kit stairs and ramps (real ARCH3D.BSA)', () => {
  it.skipIf(!ARCH3D_PATH || !existsSync(ARCH3D_PATH)).each([67016, 67024, 61015, 61018, 63040])('walks %i in both directions', (modelId) => {
    const doc = emptyDoc();
    doc.nodes = { p: { id: 'p', parentId: null, name: 'p', kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId }] } };
    doc.rootOrder = ['p'];
    const world = SpatialWorld.fromDocument(doc, createArch3dMeshLookup(new Uint8Array(readFileSync(ARCH3D_PATH))));
    const inward = { N: [0, 1], S: [0, -1], E: [-1, 0], W: [1, 0] } as const;
    const [a, b] = getModularPieceByModelId(modelId)!.sockets.map((s): Vec3 => {
      const [dx, dz] = inward[s.facing];
      return [s.localPos[0] + dx * 0.45, s.localPos[1], s.localPos[2] + dz * 0.45];
    }) as [Vec3, Vec3];
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const res = walk(world, doc, from, [[from[0], 0, 0], [to[0], 0, to[2]]]);
      expect(res.arrived, `from ${from} stopped at ${res.foot}`).toBe(true);
      // The goals sit 0.45 m inside each socket, where a 45-degree flight is still short of the landing.
      expect(Math.abs(res.foot[1] - to[1]), `foot ${res.foot}`).toBeLessThan(0.8);
    }
  });
});
