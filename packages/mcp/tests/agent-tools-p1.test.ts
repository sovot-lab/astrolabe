import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { createDocumentFromClassicDungeon, type ClassicBsa, type DocNode } from '@astrolabe/core';
import { AstrolabeAgentEngine, AstrolabeLiveBridge, handleJsonRpcRequest } from '../src/index.ts';
import { syntheticBsa, syntheticRdb } from './support/syntheticBsa.ts';

type Result = Record<string, any>;

const call = async (engine: AstrolabeAgentEngine, name: string, args: Result = {}): Promise<Result> => {
  const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  return res!.result as Result;
};

const blocks = (): ClassicBsa => syntheticBsa({ 'N0000001.RDB': syntheticRdb() });

describe('mcp-7 capture_view', () => {
  it('returns the screenshot as an image block and the other fields as text', async () => {
    const bridge = await AstrolabeLiveBridge.start(0);
    const engine = new AstrolabeAgentEngine({ liveBridge: bridge });
    const ws = new WebSocket(bridge.url);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as Result;
      if (msg.type === 'capture_request') ws.send(JSON.stringify({ format: msg.format, type: 'capture_response', requestId: msg.requestId, ok: true, mime: 'image/png', dataBase64: 'aGVsbG8=', width: 4, height: 3 }));
    });
    await new Promise<void>((resolve) => ws.on('open', () => resolve()));
    await expect.poll(() => bridge.clientCount).toBe(1);
    const { content } = await call(engine, 'capture_view');
    expect(content[0]).toEqual({ type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' });
    expect(content[1].type).toBe('text');
    expect(JSON.parse(content[1].text)).toMatchObject({ ok: true, width: 4, height: 3, mode: 'live' });
    expect(content[1].text).not.toContain('aGVsbG8=');
    ws.close();
    await bridge.close();
  });
});

describe('mcp-8 batch_transact checks each operation like a direct call', () => {
  it.each([
    ['add_loot', { lootTable: 'banana' }],
    ['add_scenario_beat', { beatKind: 'banana' }],
    ['add_encounter', { count: '9' }],
    ['new_document', { title: 5 }],
  ])('refuses %s with %j and applies nothing', async (tool, args) => {
    const engine = new AstrolabeAgentEngine();
    const before = engine.projectStore.snapshot;
    const res = JSON.parse((await call(engine, 'batch_transact', { operations: [{ tool: 'add_light', args: { t: [0, 2, 0] } }, { tool, args }] })).content[0].text) as Result;
    expect(res).toMatchObject({ ok: false, failedIndex: 1, tool });
    expect(res.message).toContain(`Invalid arguments for ${tool}`);
    expect(engine.projectStore.snapshot).toBe(before);
  });
});

describe('mcp-10 patch_classic_pin adopt', () => {
  it('puts a moved element back where it was', async () => {
    const bsa = blocks();
    const doc = createDocumentFromClassicDungeon(bsa, { name: 'Keep', regionIndex: 17, locationIndex: 0 }, [{ blockName: 'N0000001.RDB', x: 0, z: 0, isStartingBlock: true }]);
    const engine = new AstrolabeAgentEngine({ initialDoc: doc, blocksBsa: bsa });
    const pinned = (): DocNode => Object.values(engine.projectStore.activeDoc.nodes).find((n) => n.components.some((c) => c.kind === 'classicPin' && c.rootIndex >= 0))!;
    const { id, t } = pinned();
    await engine.callTool('patch_classic_pin', { nodeId: id, mode: 'set', t: [t[0] + 3, t[1], t[2]] });
    await engine.callTool('patch_classic_pin', { nodeId: id, mode: 'set', t: [t[0] + 5, t[1], t[2]] });
    await engine.callTool('patch_classic_pin', { nodeId: id, mode: 'adopt' });
    expect(pinned().t).toEqual(t);
    expect(pinned().components.find((c) => c.kind === 'classicPin')).toMatchObject({ mode: 'adopt', fields: {} });
  });
});
