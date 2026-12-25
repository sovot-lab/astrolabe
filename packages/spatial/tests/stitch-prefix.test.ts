import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, nodeGraph, type DocNode } from '@astrolabe/core';
import { applyClassicStitch, freeStitchPrefix, type ClassicStitchPlan } from '@astrolabe/spatial';

const room = (id: string, x: number): DocNode => ({ id, parentId: null, name: id, kind: 'room', t: [x, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: false, blockName: 'N0000002.RDB', waterLevel: 10000, castleBlock: false }] });

function plan(gridX: number): ClassicStitchPlan {
  const block = createBlankDungeonDocument({ title: 'Block' });
  Object.assign(block, { nodes: {}, rootOrder: [], children: {} });
  nodeGraph.addNode(block, room('cell', 0));
  return { ok: true, block, blockRootId: 'cell', blockName: 'N0000002.RDB', gridX, gridZ: 0, edge: 'E' } as unknown as ClassicStitchPlan;
}

describe('stitched node ids', () => {
  it('stay free in a project that already holds stitched blocks', () => {
    const doc = createBlankDungeonDocument({ title: 'Stitched' });
    nodeGraph.addNode(doc, room('stitch-1-cell', 0));
    nodeGraph.addNode(doc, room('stitch-3-cell', 0));
    const ids = [applyClassicStitch(doc, plan(1)).rootId, applyClassicStitch(doc, plan(2)).rootId];
    expect(ids).toEqual(['stitch-2-cell', 'stitch-4-cell']);
  });

  it('do not mistake a longer number for a used one', () => {
    expect(freeStitchPrefix({ nodes: { 'stitch-12-cell': room('stitch-12-cell', 0) } }, 'stitch')).toBe('stitch-1-');
  });
});
