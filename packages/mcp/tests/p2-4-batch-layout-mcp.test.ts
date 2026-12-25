import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, createFlatTerrainData, encodeTerrainBlob, rotationFields } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';
import { handleJsonRpcRequest, MCP_TOOLS } from '../src/mcpServer.ts';

describe('P2.4 MCP batch_layout_nodes parity', () => {
  it('registers 94 tools and runs align, ground_snap, and mirror operations', async () => {
    expect(MCP_TOOLS.length).toBe(94);
    expect(MCP_TOOLS.some((t) => t.name === 'batch_layout_nodes')).toBe(true);

    const engine = new AstrolabeAgentEngine({ initialDoc: createBlankDungeonDocument({ title: 'Batch Layout MCP' }) });
    const land = createFlatTerrainData(17, 17, 2, 0);
    for (let i = 0; i < land.heights.length; i++) land.heights[i] = 2.5;
    const hash = await engine.projectStore.blobs.put(encodeTerrainBlob(land));
    const rot = rotationFields([0, 256, 0]);
    engine.projectStore.transactStage('seed land and prims', (draft) => {
      draft.environment.ground = {
        mode: 'land',
        config: { terrainFile: 'terrain/main.alnd', gridX: 17, gridZ: 17, origin: [-16, -16], cellSize: 2, baseY: 0, splatPalette: [] },
        terrainBlobHash: hash,
      };
      draft.nodes.p1 = { id: 'p1', parentId: null, name: 'P1', kind: 'prim', t: [-4, 5, 0], r: rot.r, q: rot.q, s: [1, 1, 1], components: [{ kind: 'prim', shape: 'box', size: [2, 3, 2], textureArchive: 120, textureRecord: 2 }] };
      draft.nodes.p2 = { id: 'p2', parentId: null, name: 'P2', kind: 'prim', t: [4, 1, 0], r: rot.r, q: rot.q, s: [1, 1, 1], components: [{ kind: 'prim', shape: 'box', size: [2, 3, 2], textureArchive: 120, textureRecord: 2 }] };
      draft.rootOrder.push('p1', 'p2');
      draft.children.p1 = [];
      draft.children.p2 = [];
    });

    const call = async (id: number, operation: string) => {
      const res = await handleJsonRpcRequest(engine, {
        jsonrpc: '2.0',
        id,
        method: 'tools/call',
        params: { name: 'batch_layout_nodes', arguments: { nodeIds: ['p1', 'p2'], operation } },
      });
      return JSON.parse((res?.result as { content: Array<{ text: string }> }).content[0]!.text);
    };

    const aligned = await call(1, 'align_floor');
    expect(aligned.ok).toBe(true);
    expect(engine.projectStore.activeDoc.nodes.p1!.t[1]).toBe(1);

    const snapped = await call(2, 'ground_snap');
    expect(snapped.ok).toBe(true);
    expect(engine.projectStore.activeDoc.nodes.p1!.t[1]).toBe(2.5);
    expect(engine.projectStore.activeDoc.nodes.p2!.t[1]).toBe(2.5);

    const mirrored = await call(3, 'mirror_x');
    expect(mirrored.ok).toBe(true);
    expect(engine.projectStore.activeDoc.nodes.p1!.t[0]).toBe(4);
    expect(engine.projectStore.activeDoc.nodes.p2!.t[0]).toBe(-4);
    expect(engine.projectStore.activeDoc.nodes.p1!.r[1]).toBe(-256);
  });
});
