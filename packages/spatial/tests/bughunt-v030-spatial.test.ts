import { describe, expect, it } from 'vitest';
import { SpatialWorld } from '../src/world.js';
import type { DocNode } from '@astrolabe/core';
import type { SpatialMeshInstance } from '../src/types.js';

/** Horizontal quad at height y; `up` selects the facing used by the floor sampler. */
function quad(id: string, y: number, half: number, up: boolean, extra: Partial<SpatialMeshInstance> = {}) {
  const positions = new Float32Array([-half, y, -half, half, y, -half, half, y, half, -half, y, half]);
  const indices = new Uint32Array(up ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  return {
    id,
    nodeId: id,
    parentBlockId: 'b',
    positions,
    indices,
    bounds: { min: [-half, y, -half], max: [half, y, half] },
    ...extra,
  } as SpatialMeshInstance;
}

describe('C-P1-11 low ceilings block clearance', () => {
  it('blocks a 1.8 m body under a 1 m ceiling', () => {
    const world = new SpatialWorld([quad('ceil', 1, 5, false)]);
    expect(world.testClearance(0, 0, 0, { bodyHeight: 1.8 }).blocked).toBe(true);
  });
  it('does not block floors or a ceiling above body height', () => {
    const world = new SpatialWorld([quad('floor', 1, 5, true), quad('high', 2.5, 5, false)]);
    expect(world.testClearance(0, 0, 0, { bodyHeight: 1.8 }).blocked).toBe(false);
  });
});

describe('C-P1-12 editor-only proxies do not block walking', () => {
  it('ignores editor-only geometry in clearance and sweeps', () => {
    const wall = {
      id: 'trig',
      nodeId: 'trig',
      parentBlockId: 'b',
      positions: new Float32Array([1, 0, -2, 1, 2, -2, 1, 2, 2, 1, 0, 2]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      bounds: { min: [1, 0, -2], max: [1, 2, 2] },
      editorOnly: true,
    } as SpatialMeshInstance;
    const world = new SpatialWorld([wall]);
    expect(world.testClearance(0.9, 0, 0).blocked).toBe(false);
    const r = world.sweepHorizontalStep([0, 1.65, 0], 3, 0);
    expect(r.blocked).toBe(false);
    expect(r.pos[0]).toBeCloseTo(3, 5);
  });
});

describe('C-P1-19 seal caps never add open ends', () => {
  it('returns only 1-socket caps and reports exterior as unsupported', async () => {
    const { pickSealCapPiece } = await import('../src/modularSnap.js');
    for (const kit of ['halls', 'cavern', 'crypt', 'exterior'] as const) {
      const cap = pickSealCapPiece(kit);
      if (cap) expect(cap.sockets).toHaveLength(1);
    }
    expect(pickSealCapPiece('exterior')).toBeNull();
    expect(pickSealCapPiece('crypt')).not.toBeNull();
  });
});

describe('C-P1-20 long straight roads leave no gaps', () => {
  it('paints every cell along a 128 m straight road and interpolates height', async () => {
    const { createFlatTerrainData } = await import('@astrolabe/core');
    const { bakeRoadSplineIntoTerrain } = await import('../src/overworldRoads.js');
    const base = createFlatTerrainData(129, 5, 1, 0);
    const origin: [number, number] = [0, 0];
    const baked = bakeRoadSplineIntoTerrain(base, origin, {
      id: 'long',
      name: 'Long',
      surface: 'road',
      widthM: 0.8,
      blendWidthM: 0.5,
      points: [
        [0, 10, 2],
        [128, 10, 2],
      ],
    });
    let painted = 0;
    for (let x = 0; x < 129; x++) if (baked.data.splats[2 * 129 + x] !== 0) painted++;
    expect(painted).toBe(129);
  });
});

describe('C-P2-01 and C-P2-16 batch layout', () => {
  it('aligns rolled bottom-anchored prims to the target plane', async () => {
    const { rotationFields, nodeRotationMat3 } = await import('@astrolabe/core');
    const { alignNodesToPlane } = await import('../src/batchLayout.js');
    const mk = (id: string, x: number, rollUnits: number) => {
      const rot = rotationFields([0, 0, rollUnits]);
      return {
        id,
        parentId: null,
        name: id,
        kind: 'prim',
        t: [x, 0, 0],
        r: rot.r,
        q: rot.q,
        s: [1, 1, 1],
        components: [{ kind: 'prim', shape: 'box', size: [1, 4, 1], textureArchive: 120, textureRecord: 2 }],
      } as never as DocNode;
    };
    const worldMinX = (n: DocNode, x: number) => {
      const m = nodeRotationMat3(n);
      let min = Infinity;
      for (const px of [-0.5, 0.5]) for (const py of [0, 4]) for (const pz of [-0.5, 0.5]) {
        min = Math.min(min, x + m[0] * px + m[1] * py + m[2] * pz);
      }
      return min;
    };
    const a = mk('a', 10, 512);
    const b = mk('b', 20, 0);
    const moved = alignNodesToPlane([a, b], 'minX');
    expect(worldMinX(a, moved.a![0])).toBeCloseTo(worldMinX(b, moved.b![0]), 1);
  });

  it('mirrors waypoint path points about the same axis center', async () => {
    const { mirrorNodesAcrossAxis } = await import('../src/batchLayout.js');
    const mk = (id: string, x: number, points: [number, number, number][]) =>
      ({
        id,
        parentId: null,
        name: id,
        kind: 'empty',
        t: [x, 0, 0],
        r: [0, 0, 0],
        q: [0, 0, 0, 1],
        s: [1, 1, 1],
        components: [{ kind: 'waypointPath', points, loop: false, waitSec: 0, speed: 1 }],
      }) as never;
    const out = mirrorNodesAcrossAxis([mk('a', 2, [[3, 1, 4]]), mk('b', 10, [[9, 0, 0]])], 'x');
    const wp = out.a!.components!.find((c: { kind: string }) => c.kind === 'waypointPath') as { points: number[][] };
    expect(wp.points[0]).toEqual([9, 1, 4]);
  });
});
