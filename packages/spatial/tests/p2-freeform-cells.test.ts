import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { findBlockStitchCandidates, getNeighborCellCoords } from '@astrolabe/spatial';

describe('freeform rooms in the second half of a cell', () => {
  it('stitch from the cell that holds them', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes = { r: { id: 'r', parentId: null, name: 'R', kind: 'room', t: [40, 0, 40], r: [0, 0, 0], s: [1, 1, 1], components: [] } };
    doc.rootOrder = ['r'];
    doc.children = {};
    expect(getNeighborCellCoords(doc, 'r', 'E')).toMatchObject({ x: 1, z: 0 });
    expect(findBlockStitchCandidates(doc, 'r', 'E', ['N0000001.RDB'])[0]).toMatchObject({ gridX: 1, gridZ: 0 });
  });
});
