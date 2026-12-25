import { describe, expect, it } from 'vitest';
import { AstrolabeAgentEngine, handleJsonRpcRequest, type JsonRpcResponse } from '@astrolabe/mcp';

async function call(engine: AstrolabeAgentEngine, name: string, args?: unknown): Promise<JsonRpcResponse> {
  const res = await handleJsonRpcRequest(engine, {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name, ...(args === undefined ? {} : { arguments: args }) },
  } as never);
  return res as JsonRpcResponse;
}

function failure(res: JsonRpcResponse): string {
  expect(res.error).toBeUndefined();
  const r = res.result as { isError?: boolean; content: Array<{ text: string }> };
  expect(r.isError).toBe(true);
  return r.content[0]!.text;
}

function payload(res: JsonRpcResponse): any {
  expect(res.error).toBeUndefined();
  const r = res.result as { isError?: boolean; content: Array<{ text: string }> };
  expect(r.isError).toBeUndefined();
  return JSON.parse(r.content[0]!.text);
}

async function withNode() {
  const engine = new AstrolabeAgentEngine();
  const added = payload(await call(engine, 'add_prim', { shape: 'box' }));
  return { engine, nodeId: added.nodeId as string };
}

describe('C-P0-05 and C-P2-03: tool arguments are validated before dispatch', () => {
  it('rejects non-object arguments without running the handler', async () => {
    const { engine } = await withNode();
    const before = Object.keys(engine.projectStore.activeDoc.nodes);
    expect(failure(await call(engine, 'new_document', 'invalid'))).toMatch(/arguments must be object/);
    expect(failure(await call(engine, 'new_document', [1]))).toMatch(/arguments must be object/);
    expect(failure(await call(engine, 'new_document', null))).toMatch(/arguments must be object/);
    expect(Object.keys(engine.projectStore.activeDoc.nodes)).toEqual(before);
    expect(engine.projectStore.canUndo()).toBe(true);
  });

  it('rejects wrong property types, bad enums, and missing required fields', async () => {
    const engine = new AstrolabeAgentEngine();
    expect(failure(await call(engine, 'new_document', { title: 5 }))).toMatch(/title must be string/);
    expect(failure(await call(engine, 'new_document', { assetMode: 'nope' }))).toMatch(/assetMode must be one of/);
    const stages = engine.projectStore.snapshot.stageOrder.length;
    expect(failure(await call(engine, 'create_stage', {}))).toMatch(/\.name is required/);
    expect(engine.projectStore.snapshot.stageOrder).toHaveLength(stages);
  });

  it('accepts valid arguments and an optimistic revision lock', async () => {
    const engine = new AstrolabeAgentEngine();
    expect(payload(await call(engine, 'doc_summary')).nodeCount).toBe(0);
    expect(payload(await call(engine, 'new_document', { title: 'T', expectedRevision: 99 })).error).toBe('REVISION_CONFLICT');
  });
});

describe('C-P2-04 and C-P2-29: JSON-RPC envelope', () => {
  it('rejects a wrong version, bad method, and bad id with -32600', async () => {
    const engine = new AstrolabeAgentEngine();
    for (const bad of [
      { jsonrpc: '1.0', id: 1, method: 'initialize' },
      { id: 1, method: 'initialize' },
      { jsonrpc: '2.0', id: 1, method: 5 },
      { jsonrpc: '2.0', id: {}, method: 'ping' },
    ]) {
      const res = (await handleJsonRpcRequest(engine, bad as never)) as JsonRpcResponse;
      expect(res.error?.code).toBe(-32600);
    }
  });

  it('answers ping with an empty result', async () => {
    const res = (await handleJsonRpcRequest(new AstrolabeAgentEngine(), { jsonrpc: '2.0', id: 3, method: 'ping' })) as JsonRpcResponse;
    expect(res.result).toEqual({});
  });

  it('handles batches per JSON-RPC 2.0', async () => {
    const engine = new AstrolabeAgentEngine();
    const empty = (await handleJsonRpcRequest(engine, [])) as JsonRpcResponse;
    expect(empty.error?.code).toBe(-32600);
    const res = (await handleJsonRpcRequest(engine, [
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'nope' },
      7,
    ])) as unknown as JsonRpcResponse[];
    expect(res).toHaveLength(3);
    expect(res[0]!.result).toEqual({});
    expect(res[1]!.error?.code).toBe(-32601);
    expect(res[2]!.error?.code).toBe(-32600);
    expect(await handleJsonRpcRequest(engine, [{ jsonrpc: '2.0', method: 'notifications/initialized' }])).toBeNull();
  });

  it('returns tool handler failures as isError results', async () => {
    const engine = new AstrolabeAgentEngine();
    expect(failure(await call(engine, 'switch_stage', { stageId: 'missing' }))).toMatch(/not found/);
    expect(failure(await call(engine, 'no_such_tool', {}))).toMatch(/no_such_tool/);
  });
});

describe('C-P2-02: doc_summary undo state', () => {
  it('returns booleans', async () => {
    const { engine } = await withNode();
    const s = payload(await call(engine, 'doc_summary'));
    expect(s.canUndo).toBe(true);
    expect(s.canRedo).toBe(false);
  });
});

describe('C-P2-26: prototype keys are not stages', () => {
  it('rejects constructor as a stage id', async () => {
    const engine = new AstrolabeAgentEngine();
    const active = engine.projectStore.currentStageId;
    expect(failure(await call(engine, 'switch_stage', { stageId: 'constructor' }))).toMatch(/not found/);
    expect(engine.projectStore.currentStageId).toBe(active);
    expect(failure(await call(engine, 'set_stage_environment', { stageId: '__proto__', weather: 'clear' }))).toMatch(/not found/);
    expect(payload(await call(engine, 'doc_summary')).nodeCount).toBe(0);
  });
});

describe('C-P2-28: legacy handlers validate their inputs', () => {
  it('rejects a non-numeric timeOfDayHours', async () => {
    const engine = new AstrolabeAgentEngine();
    expect(failure(await call(engine, 'set_stage_environment', { timeOfDayHours: 'noon' }))).toMatch(/timeOfDayHours/);
  });

  it('rejects bad prim shape, pin vector, loot table, and beat kind', async () => {
    const { engine, nodeId } = await withNode();
    expect(failure(await call(engine, 'edit_prim_shape', { nodeId, shape: 'blob' }))).toMatch(/shape/);
    expect(failure(await call(engine, 'add_prim', { shape: 'blob' }))).toMatch(/shape/);
    expect(failure(await call(engine, 'patch_classic_pin', { nodeId, t: ['a', 'b', 'c'] }))).toMatch(/t/);
    expect(failure(await call(engine, 'patch_classic_pin', { nodeId, mode: 'bogus' }))).toMatch(/mode/);
    expect(failure(await call(engine, 'add_loot', { lootTable: 'banana' }))).toMatch(/lootTable/);
    expect(failure(await call(engine, 'add_scenario_beat', { beatKind: 'banana' }))).toMatch(/beatKind/);
    expect(engine.projectStore.activeDoc.nodes[nodeId]!.components[0]).toMatchObject({ shape: 'box' });
  });

  it('rejects out-of-range overworld slot values', async () => {
    const engine = new AstrolabeAgentEngine();
    const before = engine.projectStore.currentStage.metadata;
    expect(failure(await call(engine, 'set_overworld_slot', { regionIndex: -5 }))).toMatch(/regionIndex/);
    expect(failure(await call(engine, 'set_overworld_slot', { worldClimate: 99999 }))).toMatch(/worldClimate/);
    expect(failure(await call(engine, 'set_overworld_slot', { pixelX: 'x' }))).toMatch(/pixelX/);
    expect(engine.projectStore.currentStage.metadata).toEqual(before);
  });
});

describe('C-P2-30: link_nodes reports the actual linked count', () => {
  it('counts only existing nodes and lists the missing ones', async () => {
    const engine = new AstrolabeAgentEngine();
    const a = payload(await call(engine, 'add_prim', {})).nodeId;
    const b = payload(await call(engine, 'add_prim', {})).nodeId;
    const res = payload(await call(engine, 'link_nodes', { nodeIds: [a, b, 'ghost'] }));
    expect(res.count).toBe(2);
    expect(res.missing).toEqual(['ghost']);
  });
});
