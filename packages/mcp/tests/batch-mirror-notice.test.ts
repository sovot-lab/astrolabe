import { describe, expect, it } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';

function box(id: string, yaw = 0, size: [number, number, number] = [20, 4, 4]): DocNode {
  return {
    id, parentId: null, name: id, kind: 'prim', t: [10, 2, -4], r: [0, yaw, 0], s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size, textureArchive: 119, textureRecord: 0 }],
  };
}

describe('mirroring shapes that can only be turned', () => {
  it('names them in the batch tool result', async () => {
    const engine = new AstrolabeAgentEngine();
    const add = (node: DocNode) => engine.projectStore.addNode(node, { origin: 'agent' });
    add(box('box'));
    add({ ...box('elbow'), kind: 'mesh', components: [{ kind: 'archRef', modelId: 67009 }] });
    const result = (await engine.callTool('batch_layout_nodes', { nodeIds: ['box', 'elbow'], operation: 'mirror_x' })) as {
      notMirrored?: string[];
      warning?: string;
    };
    expect(result.notMirrored).toEqual(['elbow']);
    expect(result.warning).toMatch(/could not be mirrored/);
  });
});
