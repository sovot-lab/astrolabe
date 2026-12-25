import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa, nodeFileRotation, type DocComponent } from '@astrolabe/core';
import { AstrolabeAgentEngine, AstrolabeLiveBridge, handleJsonRpcRequest } from '@astrolabe/mcp';

type Out = Record<string, any>;
const run = async (engine: AstrolabeAgentEngine, tool: string, args: Record<string, unknown> = {}): Promise<Out> =>
  (await engine.callTool(tool, args)) as Out;

/** Calls through JSON-RPC so the tool schema is applied, as for a real client. */
async function rpc(engine: AstrolabeAgentEngine, tool: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
  const res = (await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } })) as Out;
  return { isError: Boolean(res.result.isError), text: res.result.content[0].text };
}

const componentsOf = (engine: AstrolabeAgentEngine, nodeId: string): DocComponent[] => engine.projectStore.activeDoc.nodes[nodeId]!.components;

describe('set_document_metadata', () => {
  it('keeps stage names in a project with several stages', async () => {
    const engine = new AstrolabeAgentEngine();
    await run(engine, 'create_stage', { name: 'Rusty Tavern', kind: 'interior_shell' });
    await run(engine, 'set_document_metadata', { title: 'My Adventure' });
    expect(engine.projectStore.snapshot.title).toBe('My Adventure');
    expect((await run(engine, 'list_stages')).stages.map((s: Out) => s.name)).toEqual(['Blank Dungeon', 'Rusty Tavern']);
  });
});

describe('add_script_rule', () => {
  it('stores delaySec', async () => {
    const engine = new AstrolabeAgentEngine();
    const args = { name: 'Bell', triggerEvent: 'onTimer', delaySec: 30, actions: [{ type: 'message', value: 'Bong' }] };
    const res = await rpc(engine, 'add_script_rule', args);
    expect(res.isError).toBe(false);
    expect(componentsOf(engine, JSON.parse(res.text).nodeId)[0]).toMatchObject({ kind: 'scriptRule', delaySec: 30 });
    await expect(run(engine, 'add_script_rule', { ...args, delaySec: -1 })).rejects.toThrow(/delaySec/);
  });
});

describe('batch_transact', () => {
  it('keeps the new project id set inside the batch', async () => {
    const engine = new AstrolabeAgentEngine();
    const res = await run(engine, 'batch_transact', {
      operations: [{ tool: 'new_document', args: { title: 'Fresh' } }, { tool: 'add_light', args: { t: [0, 2, 0] } }],
    });
    expect(res.ok).toBe(true);
    expect(engine.projectStore.snapshot.id).toBe(res.results[0].id);
    expect(Object.keys(engine.projectStore.activeDoc.nodes)).toHaveLength(1);
  });

  it('passes the asset mode into the batch and carries it back', async () => {
    const engine = new AstrolabeAgentEngine();
    engine.projectStore.assetMode = 'arena2';
    const read = await run(engine, 'batch_transact', { operations: [{ tool: 'doc_summary' }] });
    expect(read.results[0].assetMode).toBe('arena2');
    await run(engine, 'batch_transact', { operations: [{ tool: 'new_document', args: { assetMode: 'fallback' } }] });
    expect(engine.projectStore.assetMode).toBe('fallback');
  });

  it.each(['capture_view', 'set_camera', 'set_view_mode', 'select_nodes', 'project_anchors'])('refuses the live-only tool %s', async (tool) => {
    const bridge = await AstrolabeLiveBridge.start(0);
    try {
      const engine = new AstrolabeAgentEngine({ liveBridge: bridge });
      const revision = engine.revision;
      const res = await run(engine, 'batch_transact', { operations: [{ tool: 'add_light', args: { t: [0, 2, 0] } }, { tool }] });
      expect(res).toMatchObject({ ok: false, error: 'INVALID_BATCH_OP', failedIndex: 1, tool });
      expect(res.message).toMatch(/batch_transact/);
      expect(engine.revision).toBe(revision);
      expect(Object.keys(engine.projectStore.activeDoc.nodes)).toHaveLength(0);
    } finally {
      await bridge.close();
    }
  });
});

describe('component edit tools', () => {
  it.each([
    ['patch_classic_pin', { mode: 'detach' }, /classicPin component/],
    ['edit_prim_shape', { hollow: 0.5 }, /prim component/],
    ['paint_prim_face', { textureArchive: 1, textureRecord: 1 }, /prim component/],
  ])('%s rejects a node without the component', async (tool, args, message) => {
    const engine = new AstrolabeAgentEngine();
    const { nodeId } = await run(engine, 'add_light', { t: [0, 2, 0] });
    const revision = engine.revision;
    await expect(run(engine, tool, { nodeId, ...args })).rejects.toThrow(message);
    expect(engine.revision).toBe(revision);
    expect(engine.projectStore.activeDoc.nodes[nodeId]!.visible).not.toBe(false);
  });
});

describe('update_node_component yawDeg', () => {
  it('turns a node that already has a quaternion', async () => {
    const engine = new AstrolabeAgentEngine();
    const { nodeId } = await run(engine, 'add_npc', { name: 'Guard', t: [0, 0, 0] });
    engine.projectStore.updateNode(nodeId, { q: [0, 1, 0, 0] });
    await run(engine, 'update_node_component', { nodeId, componentKind: 'npcProfile', patch: { yawDeg: 90 } });
    expect(nodeFileRotation(engine.projectStore.activeDoc.nodes[nodeId]!).map((v) => Math.round(v) + 0)).toEqual([0, -512, 0]);
  });
});

describe('place_room_at_socket', () => {
  it('does not overlap a wide anchor with a wide room', async () => {
    const engine = new AstrolabeAgentEngine();
    const anchor = await run(engine, 'add_prim', { size: [30, 4, 30], t: [0, 0, 0] });
    const room = await run(engine, 'place_room_at_socket', { anchorNodeId: anchor.nodeId, edge: 'E', size: [40, 5, 40] });
    expect(room.t).toEqual([35, 0, 0]);
  });

  it('keeps the 12 m spacing when the rooms already fit', async () => {
    const engine = new AstrolabeAgentEngine();
    const anchor = await run(engine, 'add_prim', { size: [10, 4, 10], t: [0, 0, 0] });
    const room = await run(engine, 'place_room_at_socket', { anchorNodeId: anchor.nodeId, edge: 'N' });
    expect(Math.hypot(room.t[0], room.t[2])).toBe(12);
  });
});

describe('link_stage_portal', () => {
  it('rejects an inherited property name before writing anything', async () => {
    const engine = new AstrolabeAgentEngine();
    const revision = engine.revision;
    await expect(run(engine, 'link_stage_portal', { targetStageId: 'constructor' })).rejects.toThrow(/not found/);
    expect(engine.revision).toBe(revision);
  });
});

describe('enum and parent checks', () => {
  it('place_on_floor rejects an unknown loot table and parent', async () => {
    const engine = new AstrolabeAgentEngine();
    await run(engine, 'add_prim', { size: [20, 1, 20], t: [0, -1, 0] });
    const bad = await rpc(engine, 'place_on_floor', { x: 0, z: 0, kind: 'loot', lootTable: 'banana', force: true });
    expect(bad).toMatchObject({ isError: true });
    expect(bad.text).toMatch(/lootTable/);
    await expect(run(engine, 'place_on_floor', { x: 0, z: 0, kind: 'loot', lootTable: 'banana', force: true })).rejects.toThrow(/lootTable/);
    await expect(run(engine, 'place_on_floor', { x: 0, z: 0, kind: 'loot', parentId: 'ghost', force: true })).rejects.toThrow(/ghost/);
  });

  it.each([{ skybox: 'bogus' }, { weather: 'hail' }])('create_stage rejects %o without creating a stage', async (bad) => {
    const engine = new AstrolabeAgentEngine();
    await expect(run(engine, 'create_stage', { name: 'S', kind: 'outdoor_parcel', ...bad })).rejects.toThrow(/Invalid/);
    expect(engine.projectStore.snapshot.stageOrder).toHaveLength(1);
  });
});

describe('update_stage_metadata', () => {
  const cellOf = (engine: AstrolabeAgentEngine): string =>
    Object.values(engine.projectStore.activeDoc.nodes).find((n) => n.components.some((c) => c.kind === 'gridCell'))!.id;

  it('rejects a bad block name and region without writing', async () => {
    const engine = new AstrolabeAgentEngine();
    await run(engine, 'build_multipart_dungeon', { rooms: 2 });
    const cellNodeId = cellOf(engine);
    const revision = engine.revision;
    await expect(run(engine, 'update_stage_metadata', { cellNodeId, gridCell: { blockName: 'not a block' } })).rejects.toThrow(/\.RDB/);
    await expect(run(engine, 'update_stage_metadata', { regionIndex: 999 })).rejects.toThrow(/regionIndex/);
    expect(engine.revision).toBe(revision);
  });

  it('records metadata and cell changes as one undo step', async () => {
    const engine = new AstrolabeAgentEngine();
    await run(engine, 'build_multipart_dungeon', { rooms: 2 });
    const before = engine.projectStore.currentStage;
    const cellNodeId = cellOf(engine);
    await run(engine, 'update_stage_metadata', { name: 'New', cellNodeId, gridCell: { waterLevel: 5 } });
    expect(engine.projectStore.currentStage.name).toBe('New');
    await run(engine, 'undo');
    expect(engine.projectStore.currentStage.metadata.name).toBe(before.metadata.name);
    expect(engine.projectStore.currentStage.nodes[cellNodeId]).toEqual(before.nodes[cellNodeId]);
  });
});

describe('sculpt_terrain', () => {
  it('creates land with the same splat palette as painting does', async () => {
    const painted = new AstrolabeAgentEngine();
    await run(painted, 'paint_terrain_splat', { x: 0, z: 0, radiusM: 4, splatIndex: 0 });
    const sculpted = new AstrolabeAgentEngine();
    await run(sculpted, 'sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 4, strength: 1 });
    expect((await run(sculpted, 'list_terrain_splats')).splatPalette).toEqual((await run(painted, 'list_terrain_splats')).splatPalette);
  });
});

const arena2 = process.env.ASTROLABE_ARENA2 ?? '';
const blocksPath = arena2 ? path.join(arena2, 'BLOCKS.BSA') : '';

describe.skipIf(!blocksPath || !fs.existsSync(blocksPath))('open_building_interior', () => {
  it('reopens the existing interior of a building', async () => {
    const engine = new AstrolabeAgentEngine({ blocksBsa: ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath))) });
    await run(engine, 'load_classic_rmb_block', { blockName: 'GRVEAM11.RMB' });
    const parentStageId = engine.projectStore.currentStageId;
    const first = await run(engine, 'open_building_interior', { buildingIndex: 1, parentStageId });
    await run(engine, 'switch_stage', { stageId: parentStageId });
    const stages = engine.projectStore.snapshot.stageOrder.length;
    const nodes = Object.keys(engine.projectStore.currentStage.nodes).length;
    const second = await run(engine, 'open_building_interior', { buildingIndex: 1, parentStageId });
    expect(second.stageId).toBe(first.stageId);
    expect(engine.projectStore.currentStageId).toBe(first.stageId);
    expect(engine.projectStore.snapshot.stageOrder).toHaveLength(stages);
    expect(Object.keys(engine.projectStore.snapshot.stages[parentStageId]!.nodes)).toHaveLength(nodes);
  });
});
