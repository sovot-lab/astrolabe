import { describe, expect, it } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { foundationFootprint } from '@astrolabe/spatial';

function box(yaw: number, id = 'hall'): DocNode {
  return {
    id, parentId: null, name: id, kind: 'prim', t: [10, 2, -4], r: [0, yaw, 0], s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size: [20, 4, 4], textureArchive: 119, textureRecord: 0 }],
  };
}

describe('foundation footprint', () => {
  it('follows the building rotation', () => {
    const turned = foundationFootprint(box(512));
    expect([turned.minX, turned.maxX, turned.minZ, turned.maxZ].map((v) => Math.round(v))).toEqual([8, 12, -14, 6]);
    expect(turned.targetY).toBe(2);
  });
});
