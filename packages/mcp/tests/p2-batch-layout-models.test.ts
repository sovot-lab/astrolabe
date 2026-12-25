import { describe, expect, it } from 'vitest';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';

type Engine = AstrolabeAgentEngine;

async function add(engine: Engine, tool: string, args: Record<string, unknown>): Promise<string> {
  const out = (await engine.callTool(tool, args)) as { nodeId?: string; id?: string };
  return (out.nodeId ?? out.id)!;
}

/** A headless lookup where 67000 is 1.6 m and 63000 is 3.8 m from its pivot to each side face. */
const mesh = (modelId: number) => {
  const h = (modelId === 67000 ? 1.6 : 3.8) * 40;
  return {
    positions: new Float32Array([-h, 0, -h, h, 0, -h, h, 40, h]),
    indices: new Uint32Array([0, 1, 2]),
  };
};

describe('batch layout for models', () => {
  it('aligns faces, not pivots', async () => {
    const engine = new AstrolabeAgentEngine({ getArch3dMesh: mesh as never });
    const a = await add(engine, 'add_arch_model', { modelId: 67000, t: [0, 0, 0] });
    const b = await add(engine, 'add_arch_model', { modelId: 63000, t: [10, 0, 0] });
    await engine.callTool('batch_layout_nodes', { nodeIds: [a, b], operation: 'align_min_x' });
    const nodes = engine.projectStore.activeDoc.nodes;
    expect(nodes[b]!.t[0]).toBeCloseTo(nodes[a]!.t[0] + 2.2, 2);
  });
});
