import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';
import { handleJsonRpcRequest, MCP_TOOLS } from '../src/mcpServer.ts';

describe('P2.2 MCP kit tools: list_kits, save_kit, and stamp_kit', () => {
  it('lists bundled kits, saves a selection, and stamps copies with remapped IDs', async () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toContain('list_kits');
    expect(names).toContain('save_kit');
    expect(names).toContain('stamp_kit');
    expect(MCP_TOOLS.length).toBe(94);

    const engine = new AstrolabeAgentEngine({ initialDoc: createBlankDungeonDocument({ title: 'MCP Kits' }) });
    const listRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_kits', arguments: {} },
    });
    const listData = JSON.parse((listRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(listData.count).toBe(4);

    const stampRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'stamp_kit', arguments: { kitId: 'lever-gated-door', position: [12, 0, 8] } },
    });
    const stampData = JSON.parse((stampRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(stampData.ok).toBe(true);
    expect(stampData.count).toBe(2);

    const saveRes = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'save_kit', arguments: { nodeIds: stampData.allNodeIds, name: 'Saved Door', category: 'Mechanism' } },
    });
    const saveData = JSON.parse((saveRes?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(saveData.ok).toBe(true);
    expect(saveData.kit.id).toBe('saved-door');

    const listAfter = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'list_kits', arguments: { category: 'Mechanism' } },
    });
    const afterData = JSON.parse((listAfter?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(afterData.count).toBe(2);
    expect(afterData.kits.some((k: { source: string; id: string }) => k.source === 'saved' && k.id === 'saved-door')).toBe(true);

    const stampSaved = await handleJsonRpcRequest(engine, {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'stamp_kit', arguments: { kitId: 'saved-door', position: [30, 0, 10] } },
    });
    const stampSavedData = JSON.parse((stampSaved?.result as { content: Array<{ text: string }> }).content[0]!.text);
    expect(stampSavedData.ok).toBe(true);
    expect(stampSavedData.allNodeIds.every((id: string) => !stampData.allNodeIds.includes(id))).toBe(true);
  });
});
