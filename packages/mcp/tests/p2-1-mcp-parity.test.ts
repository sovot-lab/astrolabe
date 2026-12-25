import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';
import { handleJsonRpcRequest, MCP_TOOLS } from '../src/mcpServer.ts';

describe('P2.1 MCP parity tools: import_worlddata_json and set_dungeon_texture_table', () => {
  const sampleRdb = {
    Name: 'MCPTEST1.RDB',
    Index: 55,
    Position: 100,
    RdbBlock: {
      ModelReferenceList: [{ ModelId: '72100', ModelIdNum: 72100, Description: 'DOR' }],
      ObjectRootList: [
        {
          RdbObjects: [
            {
              Position: 10,
              Index: 0,
              XPos: 64,
              YPos: 0,
              ZPos: 64,
              Type: 'Model',
              Resources: {
                ModelResource: {
                  XRotation: 0, YRotation: 0, ZRotation: 0, ModelIndex: 0, TriggerFlag_StartingLock: 2, SoundIndex: 0,
                  ActionResource: { Position: 18, Axis: 4, Duration: 10, Magnitude: 512, NextObjectOffset: -1, PreviousObjectOffset: -1, NextObjectIndex: -1, Flags: 8 },
                },
              },
            },
          ],
        },
      ],
    },
  };

  it('registers both new tools and supports expectedRevision locking', async () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toContain('import_worlddata_json');
    expect(names).toContain('set_dungeon_texture_table');
    expect(MCP_TOOLS.length).toBe(94);

    const engine = new AstrolabeAgentEngine({ initialDoc: createBlankDungeonDocument({ title: 'MCP Base' }) });
    const resPreset = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'set_dungeon_texture_table', arguments: { preset: 'desert', expectedRevision: engine.projectStore.version } },
    });
    expect(resPreset?.error).toBeUndefined();
    expect(engine.projectStore.activeDoc.stage.textureTable).toEqual([19, 20, 22, 23, 24, 68]);

    const resSeed = await engine.callTool('set_dungeon_texture_table', { locationSeed: 18776 });
    expect((resSeed as { textureTable: number[] }).textureTable).toHaveLength(6);

    const resInsert = await engine.callTool('import_worlddata_json', {
      json: sampleRdb,
      filename: 'MCPTEST1.RDB.json',
      mode: 'insert',
      gridX: 2,
      gridZ: 1,
    }) as { ok: boolean; rootNodeId: string; childCount: number };
    expect(resInsert.ok).toBe(true);
    expect(resInsert.childCount).toBe(1);
    expect(engine.projectStore.activeDoc.nodes[resInsert.rootNodeId]).toBeDefined();

    const resNew = await engine.callTool('import_worlddata_json', {
      json: JSON.stringify(sampleRdb),
      filename: 'MCPTEST1.RDB.json',
      mode: 'new',
    }) as { ok: boolean; mode: string; nodeCount: number };
    expect(resNew.ok).toBe(true);
    expect(resNew.mode).toBe('new');
    expect(resNew.nodeCount).toBe(2);

    await expect(engine.callTool('set_dungeon_texture_table', { textureTable: [1, 2, 3] })).rejects.toThrow();
    await expect(engine.callTool('set_dungeon_texture_table', { preset: 'crypt', expectedRevision: 0 })).resolves.toMatchObject({
      ok: false,
      error: 'REVISION_CONFLICT',
    });
  });
});
