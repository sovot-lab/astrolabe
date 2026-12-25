import { describe, expect, it } from 'vitest';
import type { AstrolabeDocument, Vec3 } from '@astrolabe/core';
import { validatePlayability } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

function room(doc: AstrolabeDocument, id: string, x: number, y: number, edge: 'E' | 'W'): void {
  addNode(doc, id, [x, y, 0], [{ kind: 'gridCell', blockName: 'N0000000.RDB', x: x > 0 ? 1 : 0, z: 0, isStartingBlock: false }], 'room');
  addNode(doc, `${id}-door`, [x, y, 0], [{ kind: 'doorSocket', edge, slot: 0 }]);
  doc.nodes[`${id}-door`]!.parentId = id;
  doc.rootOrder.pop();
  doc.children[id] = [`${id}-door`];
}

describe('doorway pairing in the playability report', () => {
  it('does not call a pair aligned that the connectivity check calls misaligned', () => {
    const doc = emptyDoc();
    room(doc, 'a', 0, 0, 'E');
    room(doc, 'b', 10, 9, 'W');
    const report = validatePlayability(doc);
    expect(report.openPortals).toBe(2);
    expect(report.socketPairs).toEqual([{ aNodeId: 'a-door', bNodeId: 'b-door', distanceM: 10, aligned: false }]);
    expect(report.unalignedSockets).toHaveLength(2);
  });
});
