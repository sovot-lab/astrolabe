import { describe, expect, it } from 'vitest';
import { AstrolabeAgentEngine, handleJsonRpcRequest } from '@astrolabe/mcp';

describe('wire_action_chain lock level', () => {
  it('rejects a lock level above 15 and leaves the node unchanged', async () => {
    const engine = new AstrolabeAgentEngine();
    engine.projectStore.addNode({ id: 'src', parentId: null, name: 'src', kind: 'block', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] });
    const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'wire_action_chain', arguments: { sourceNodeId: 'src', lockLevel: 16 } } });
    expect(JSON.stringify(res)).toMatch(/lock level/i);
    expect(engine.projectStore.activeDoc.nodes['src']!.components).toHaveLength(0);
  });
});
