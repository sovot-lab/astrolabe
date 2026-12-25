import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument, type DocNode, type Vec3 } from '@astrolabe/core';
import { SpatialWorld } from '../src/index.ts';

function slab(id: string, t: Vec3): DocNode {
  return {
    id,
    parentId: null,
    name: id,
    kind: 'prim',
    t,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size: [4, 0.2, 4], textureArchive: 0, textureRecord: 0 }],
  };
}

/** Three slabs stacked at x=60 (y 8, 1, and -6) and a lone basement slab at x=70 (y -6). */
function stackedDoc(): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  const nodes = [slab('upper', [60, 8, 60]), slab('middle', [60, 1, 60]), slab('lower', [60, -6, 60]), slab('basement', [70, -6, 60])];
  doc.nodes = Object.fromEntries(nodes.map((n) => [n.id, n]));
  doc.rootOrder = nodes.map((n) => n.id);
  doc.children = Object.fromEntries(nodes.map((n) => [n.id, []]));
  return doc;
}

const DOWN: Vec3 = [0, -1, 0];

describe('SpatialWorld.raycast honors the slice band', () => {
  const world = SpatialWorld.fromDocument(stackedDoc());
  const hitAt = (x: number, opts?: Parameters<SpatialWorld['raycast']>[2]) => world.raycast([x, 20, 60], DOWN, opts)?.nodeId ?? null;

  it('ignores geometry above sliceY and, when isolating, below sliceMinY', () => {
    expect(hitAt(60)).toBe('upper');
    expect(hitAt(60, { sliceEnabled: true, sliceY: 5 })).toBe('middle');
    expect(hitAt(70, { sliceEnabled: true, sliceY: 5 })).toBe('basement');
    expect(hitAt(70, { sliceEnabled: true, sliceY: 5, sliceMinY: -2, isolateLevel: true })).toBeNull();
    expect(hitAt(60, { sliceEnabled: true, sliceY: 5, sliceMinY: -2, isolateLevel: true })).toBe('middle');
  });

  it('rejects hits below sliceMinY on a ray that starts inside the band', () => {
    expect(world.raycast([60, 0, 60], DOWN, { sliceEnabled: true, sliceY: 5 })?.nodeId).toBe('lower');
    expect(world.raycast([60, 0, 60], DOWN, { sliceEnabled: true, sliceY: 5, sliceMinY: -2, isolateLevel: true })).toBeNull();
  });

  it('applies sliceMinY only while isolating an active slice outside Walk Mode', () => {
    expect(hitAt(70, { sliceEnabled: true, sliceY: 5, sliceMinY: -2 })).toBe('basement');
    expect(hitAt(70, { sliceEnabled: false, sliceY: 5, sliceMinY: -2, isolateLevel: true })).toBe('basement');
    expect(hitAt(60, { sliceEnabled: true, sliceY: 5, sliceMinY: -2, isolateLevel: true, walkMode: true })).toBe('upper');
  });
});
