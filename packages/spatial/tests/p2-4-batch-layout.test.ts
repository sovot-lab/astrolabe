import { describe, expect, it } from 'vitest';
import { nodeFileRotation, rotationFields, type DocNode } from '@astrolabe/core';
import { alignNodesToPlane, groundSnapNodes, mirrorNodesAcrossAxis } from '../src/index.ts';

function primNode(id: string, t: [number, number, number], size: [number, number, number], yawUnits = 0): DocNode {
  const rot = rotationFields([0, yawUnits, 0]);
  return {
    id,
    parentId: null,
    name: id,
    kind: 'prim',
    t,
    r: rot.r,
    q: rot.q,
    s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size, textureArchive: 120, textureRecord: 2 }],
  };
}

describe('P2.4 batch layout tools: align, ground-snap, and mirror', () => {
  it('aligns nodes flush to lowest floor plane and outer wall planes', () => {
    const a = primNode('a', [-2, 4, 1], [2, 3, 2]);
    const b = primNode('b', [5, 1.5, -3], [4, 2, 2]);

    const floorPos = alignNodesToPlane([a, b], 'floor');
    expect(floorPos.a).toEqual([-2, 1.5, 1]);
    expect(floorPos.b).toEqual([5, 1.5, -3]);

    const explicitFloor = alignNodesToPlane([a, b], 'floor', { floorY: 0 });
    expect(explicitFloor.a![1]).toBe(0);
    expect(explicitFloor.b![1]).toBe(0);

    // West (-X) outer plane is min(-2 - 1 = -3, 5 - 2 = 3) = -3.
    const minX = alignNodesToPlane([a, b], 'minX');
    expect(minX.a![0]).toBe(-2);
    expect(minX.b![0]).toBe(-1);

    // East (+X) outer plane is max(-2 + 1 = -1, 5 + 2 = 7) = 7.
    const maxX = alignNodesToPlane([a, b], 'maxX');
    expect(maxX.a![0]).toBe(6);
    expect(maxX.b![0]).toBe(5);

    // South (-Z) outer plane is -4; North (+Z) outer plane is 2.
    expect(alignNodesToPlane([a, b], 'minZ').a![2]).toBe(-3);
    expect(alignNodesToPlane([a, b], 'maxZ').b![2]).toBe(1);
  });

  it('ground-snaps nodes to sampled terrain heights and skips null samples', () => {
    const a = primNode('a', [0, 5, 0], [2, 2, 2]);
    const b = primNode('b', [10, 8, 0], [2, 2, 2]);
    const c = primNode('c', [99, 3, 99], [2, 2, 2]);
    const snapped = groundSnapNodes([a, b, c], (x) => (x > 50 ? null : x * 0.25 + 1.5));
    expect(snapped.a).toEqual([0, 1.5, 0]);
    expect(snapped.b).toEqual([10, 4, 0]);
    expect(snapped.c).toBeUndefined();
  });

  it('mirrors positions across bounding center and keeps classic r and q synchronized', () => {
    const a = primNode('a', [-4, 1, 2], [2, 2, 2], 256);
    const b = primNode('b', [6, 1, 8], [2, 2, 2], 512);

    const mx = mirrorNodesAcrossAxis([a, b], 'x');
    expect(mx.a!.t).toEqual([6, 1, 2]);
    expect(mx.b!.t).toEqual([-4, 1, 8]);
    expect(mx.a!.r[1]).toBe(-256);
    expect(nodeFileRotation({ r: mx.a!.r, q: mx.a!.q })[1]).toBe(-256);

    const mz = mirrorNodesAcrossAxis([a, b], 'z');
    expect(mz.a!.t).toEqual([-4, 1, 8]);
    expect(mz.b!.t).toEqual([6, 1, 2]);
    expect(mz.a!.r[1]).toBe(768);
    expect(mz.b!.r[1]).toBe(512);
  });
});
