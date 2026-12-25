import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, createFlatTerrainData, encodeTerrainBlob } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';
import { handleJsonRpcRequest, MCP_TOOLS } from '../src/mcpServer.ts';

describe('P2.3 MCP tools: dialogueNodes patch, add_road_spline, and blend_foundation_skirt', () => {
  it('registers 94 tools and runs dialogue, road bake, and foundation skirt edits', async () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toContain('add_road_spline');
    expect(names).toContain('blend_foundation_skirt');
    expect(MCP_TOOLS.length).toBe(94);

    const engine = new AstrolabeAgentEngine({ initialDoc: createBlankDungeonDocument({ title: 'Overworld MCP' }) });
    const data = createFlatTerrainData(33, 33, 2, 0);
    const hash = await engine.projectStore.blobs.put(encodeTerrainBlob(data));
    engine.projectStore.transactStage('seed land and npc', (draft) => {
      draft.environment.ground = {
        mode: 'land',
        config: { terrainFile: 'terrain/main.alnd', gridX: 33, gridZ: 33, origin: [-32, -32], cellSize: 2, baseY: 0, splatPalette: [] },
        terrainBlobHash: hash,
      };
      draft.nodes['npc-1'] = {
        id: 'npc-1',
        parentId: null,
        name: 'Scout',
        kind: 'flat',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'flat', textureArchive: 184, textureRecord: 2, npcProfile: { name: 'Scout', lines: ['Stay alert.'] } }],
      };
      draft.rootOrder.push('npc-1');
      draft.children['npc-1'] = [];
    });

    const patchRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'update_node_component',
        arguments: {
          nodeId: 'npc-1',
          componentKind: 'npcProfile',
          patch: {
            dialogueNodes: [
              { id: 'root', text: 'Road ahead is clear.', choices: [{ label: 'Thanks', grantKeyId: 'pass-key' }] },
            ],
          },
        },
      },
    });
    const patchData = JSON.parse((patchRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(patchData.ok).toBe(true);
    const f = engine.projectStore.activeDoc.nodes['npc-1']!.components.find((c) => c.kind === 'flat')!;
    expect(f.kind === 'flat' ? f.npcProfile?.dialogueNodes?.[0]?.id : '').toBe('root');

    const roadRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'add_road_spline',
        arguments: {
          name: 'Approach Road',
          surface: 'road',
          widthM: 4,
          blendWidthM: 3,
          points: [[-12, 0, -8], [0, 0, 0], [10, 0, 6]],
          bakeToLand: true,
        },
      },
    });
    const roadData = JSON.parse((roadRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(roadData.ok).toBe(true);
    expect(roadData.bakedCells).toBeGreaterThan(0);

    const skirtRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'blend_foundation_skirt',
        arguments: { bounds: { minX: -4, maxX: 4, minZ: -4, maxZ: 4, targetY: 2.5 }, skirtWidthM: 5 },
      },
    });
    const skirtData = JSON.parse((skirtRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(skirtData.ok).toBe(true);
    expect(skirtData.modifiedCells).toBeGreaterThan(0);
  });
});
