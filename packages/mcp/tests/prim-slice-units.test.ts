import { describe, expect, it } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/index.ts';

function engineWithCylinder() {
  const engine = new AstrolabeAgentEngine();
  engine.projectStore.addNode({
    id: 'cyl', parentId: null, name: 'cyl', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'cylinder', size: [2, 2, 2], textureArchive: 0, textureRecord: 0 }],
  } as DocNode);
  const patch = (slice: unknown) => engine.callTool('update_node_component', { nodeId: 'cyl', componentKind: 'prim', patch: { slice } });
  const stored = () => (engine.projectStore.activeDoc.nodes['cyl']!.components[0] as { slice?: [number, number] }).slice;
  return { patch, stored };
}

describe('prim slice patches', () => {
  it('take degrees from 0 to 360', async () => {
    const { patch, stored } = engineWithCylinder();
    await patch([0, 180]);
    expect(stored()).toEqual([0, 180]);
    await patch([90, 360]);
    expect(stored()).toEqual([90, 360]);
  });

  it('refuse angles outside 0 to 360', async () => {
    const { patch } = engineWithCylinder();
    await expect(patch([-1, 180])).rejects.toThrow(/slice/);
    await expect(patch([0, 361])).rejects.toThrow(/slice/);
  });
});
