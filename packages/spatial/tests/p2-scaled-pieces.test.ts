import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument } from '@astrolabe/core';
import { findModularPieceAt, listOpenArchSockets } from '@astrolabe/spatial';

function corridor(scaleZ: number): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  doc.nodes = {
    c: {
      id: 'c', parentId: null, name: 'Corridor', kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, scaleZ],
      components: [{ kind: 'archRef', modelId: 67000 }],
    },
  };
  doc.rootOrder = ['c'];
  doc.children = { c: [] };
  return doc;
}

describe('scaled modular pieces', () => {
  it('move their snap sockets and bounds with the scale', () => {
    const doc = corridor(2);
    expect(listOpenArchSockets(doc).map((s) => s.worldPos[2]).sort((a, b) => a - b)).toEqual([-6.4, 6.4]);
    expect(findModularPieceAt(doc, [0, 1, 5])).toBe('c');
  });

  it('turn their socket facing around when the scale is negative', () => {
    const north = listOpenArchSockets(corridor(-1)).find((s) => s.worldPos[2] < 0)!;
    expect(north.facing).toBe('N');
  });
});
