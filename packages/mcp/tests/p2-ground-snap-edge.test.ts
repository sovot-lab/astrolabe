import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { applyTerrainBrush, decodeTerrainBlob, encodeTerrainBlob } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '@astrolabe/mcp';

type Engine = AstrolabeAgentEngine;

async function add(engine: Engine, tool: string, args: Record<string, unknown>): Promise<string> {
  const out = (await engine.callTool(tool, args)) as { nodeId?: string; id?: string };
  return (out.nodeId ?? out.id)!;
}

describe('ground snap on sculptable land', () => {
  it('uses the edge height outside the land grid', async () => {
    const engine = new AstrolabeAgentEngine();
    await engine.callTool('create_stage', { kind: 'outdoor_parcel', name: 'Parcel' });
    await engine.callTool('sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 2, strength: 1 });
    const store = engine.projectStore;
    const ground = store.currentStage.environment.ground;
    if (ground.mode !== 'land') throw new Error('expected land');
    const [ox, oz] = ground.config.origin;
    const edge = applyTerrainBrush(decodeTerrainBlob(store.blobs.get(ground.terrainBlobHash)!), ox, oz + 8, ground.config.origin, {
      mode: 'flatten', radiusM: 4, strength: 4, targetHeight: 4,
    }).data;
    const bytes = encodeTerrainBlob(edge);
    const hash = createHash('sha256').update(bytes).digest('hex');
    store.blobs.putSyncHash(hash, bytes);
    store.transactStage('edge', (d) => {
      if (d.environment.ground.mode === 'land') d.environment.ground.terrainBlobHash = hash;
    });
    const on = await add(engine, 'add_prim', { shape: 'box', size: [1, 1, 1], t: [ox, 9, oz + 8] });
    const outside = await add(engine, 'add_prim', { shape: 'box', size: [1, 1, 1], t: [ox - 1, 9, oz + 8] });
    await engine.callTool('batch_layout_nodes', { nodeIds: [on, outside], operation: 'ground_snap' });
    const nodes = store.activeDoc.nodes;
    expect(nodes[on]!.t[1]).toBeGreaterThan(1);
    expect(nodes[outside]!.t[1]).toBeCloseTo(nodes[on]!.t[1], 2);
  });
});
