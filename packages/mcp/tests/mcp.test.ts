import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { ClassicBsa, createTwoRoomCryptFixture } from '@astrolabe/core';
import {
  AstrolabeAgentEngine,
  AstrolabeLiveBridge,
  handleJsonRpcRequest,
  MCP_TOOLS,
} from '@astrolabe/mcp';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_BSA_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';

async function rpcCall(engine: AstrolabeAgentEngine, id: number, name: string, args: Record<string, unknown> = {}) {
  const res = await handleJsonRpcRequest(engine, {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  expect(res?.error).toBeUndefined();
  const payload = res?.result as { content: Array<{ text: string }> };
  return JSON.parse(payload.content[0]!.text);
}

describe('@astrolabe/mcp: JSON-RPC 2.0 protocol, autonomous dungeon tools, playability, and live bridge', () => {
  it('handles initialize, tools/list (50 tools), and unknown methods cleanly', async () => {
    const engine = new AstrolabeAgentEngine();
    expect(engine.projectStore.activeDoc.title).toBe('Blank Dungeon');
    expect(Object.keys(engine.projectStore.activeDoc.nodes)).toHaveLength(0);

    const init = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'initialize' });
    expect((init?.result as { serverInfo: { name: string } }).serverInfo.name).toBe('astrolabe-mcp');

    const notif = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(notif).toBeNull();

    const list = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const tools = (list?.result as { tools: typeof MCP_TOOLS }).tools;
    expect(tools.length).toBe(94);
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'wire_action_chain', 'link_nodes', 'duplicate_node',
        'add_encounter', 'add_loot', 'add_scenario_beat', 'paint_prim_face',
        'set_authoring_mode', 'add_custom_monster', 'create_waypoint_path',
        'attach_patrol', 'add_script_rule', 'build_multipart_dungeon',
      ]),
    );

    const bad = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 3, method: 'does/not/exist' });
    expect(bad?.error?.code).toBe(-32601);
  });

  it.skipIf(!BLOCKS_BSA_PATH || !fs.existsSync(BLOCKS_BSA_PATH))('executes full autonomous dungeon mutation, ClassicPin edit/revert, playability, and DFO remediation', async () => {
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH)));
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), blocksBsa: bsa });

    const summary0 = await rpcCall(engine, 10, 'doc_summary');
    expect(summary0.id).toBe('two-room-crypt-fixture');

    const play0 = await rpcCall(engine, 11, 'check_playability');
    expect(play0.ok).toBe(true);
    expect(play0.hasSpawn).toBe(true);
    expect(play0.hasExit).toBe(true);
    expect(play0.reachableExit).toBe(true);

    const sockets = await rpcCall(engine, 12, 'get_door_sockets');
    expect(sockets.length).toBeGreaterThanOrEqual(2);

    const placed = await rpcCall(engine, 13, 'place_room_at_socket', {
      anchorNodeId: 'room-b-shrine',
      edge: 'E',
      name: 'Agent East Vault',
    });
    expect(placed.ok).toBe(true);

    const primAdded = await rpcCall(engine, 14, 'add_prim', {
      name: 'Agent Obelisk',
      shape: 'prism',
      size: [1.2, 3.0, 1.2],
      t: [35, 0, 12],
      rDeg: [0, 45, 0],
      parentId: placed.nodeId,
    });
    expect(primAdded.ok).toBe(true);

    const editedPrim = await rpcCall(engine, 15, 'edit_prim_shape', {
      nodeId: primAdded.nodeId,
      shape: 'cylinder',
      hollow: 0.4,
      twist: 35,
    });
    expect(editedPrim.ok).toBe(true);

    const trig = await rpcCall(engine, 16, 'add_trigger', {
      name: 'Vault Seal Trigger',
      halfExtents: [1.0, 1.2, 1.0],
      parentId: placed.nodeId,
    });
    expect(trig.ok).toBe(true);

    // ClassicPin hide -> revert round-trip
    const hidden = await rpcCall(engine, 17, 'patch_classic_pin', {
      nodeId: 'room-a-pin-lantern',
      mode: 'hide',
    });
    expect(hidden.visible).toBe(false);
    const reverted = await rpcCall(engine, 18, 'patch_classic_pin', {
      nodeId: 'room-a-pin-lantern',
      mode: 'adopt',
    });
    expect(reverted.visible).toBe(true);

    // DFO target lint + 1-click remediation
    const dfoLint = await rpcCall(engine, 19, 'target_lint', { target: 'dfo' });
    expect(dfoLint.diagnostics.some((d: { code: string }) => d.code === 'DFO_SINGLE_AXIS_YAW_ONLY')).toBe(true);

    const fix = await rpcCall(engine, 20, 'apply_remediation', {
      target: 'dfo',
      code: 'DFO_SINGLE_AXIS_YAW_ONLY',
    });
    expect(fix.applied).toBe(true);

    const dfoLintAfter = await rpcCall(engine, 21, 'target_lint', { target: 'dfo' });
    expect(dfoLintAfter.diagnostics.some((d: { code: string }) => d.code === 'DFO_SINGLE_AXIS_YAW_ONLY')).toBe(false);

    // Compile, archive pack, undo/redo, and open real classic block
    const compiled = await rpcCall(engine, 22, 'compile_target', { target: 'dfu' });
    expect(compiled.summary.zeroSilentDrops).toBe(true);

    const packed = await rpcCall(engine, 23, 'pack_archive');
    expect(packed.format).toBe('astrolabe-archive/1');
    expect(packed.bytes).toBeGreaterThan(1000);

    const undone = await rpcCall(engine, 24, 'undo');
    expect(undone.ok).toBe(true);
    const redone = await rpcCall(engine, 25, 'redo');
    expect(redone.ok).toBe(true);

    const classic = await rpcCall(engine, 26, 'open_classic_block', { blockName: 'S0000001.RDB' });
    expect(classic.ok).toBe(true);
    expect(classic.title).toContain('S0000001.RDB');
  });

  it('broadcasts stage-scoped astrolabe-live/2 syncs over 127.0.0.1 WebSocket live bridge', async () => {
    const bridge = await AstrolabeLiveBridge.start(0);
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });

    const ws = new WebSocket(bridge.url);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    expect(bridge.clientCount).toBe(1);

    const received = new Promise<{ format: string; type: string; label: string; nodeCount: number; stageId: string; stages: unknown[] }>((resolve) => {
      ws.once('message', (raw) => {
        const parsed = JSON.parse(raw.toString());
        resolve({
          format: parsed.format,
          type: parsed.type,
          label: parsed.label,
          nodeCount: Object.keys(parsed.stage.nodes).length,
          stageId: parsed.stageId,
          stages: parsed.stages,
        });
      });
    });

    await engine.callTool('place_room_at_socket', {
      anchorNodeId: 'room-b-shrine',
      edge: 'E',
      name: 'Live Broadcast Room',
    });

    const msg = await received;
    expect(msg.format).toBe('astrolabe-live/2');
    expect(msg.type).toBe('doc_replace');
    expect(msg.stageId).toBe(engine.projectStore.currentStageId);
    expect(msg.stages).toHaveLength(engine.projectStore.snapshot.stageOrder.length);
    expect(msg.nodeCount).toBeGreaterThan(10);

    ws.close();
    await bridge.close();
  });

  it('Phase 3: supports wire_action_chain, link_nodes, duplicate_node, and playability action validation', async () => {
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture() });

    const baseAudit = await rpcCall(engine, 40, 'check_playability');
    expect(baseAudit.ok).toBe(true);
    expect(baseAudit.actionCount).toBeGreaterThanOrEqual(1);

    const dup = await rpcCall(engine, 41, 'duplicate_node', { nodeId: 'room-a-lever' });
    expect(dup.ok).toBe(true);
    expect(typeof dup.copyId).toBe('string');

    const linked = await rpcCall(engine, 42, 'link_nodes', { nodeIds: ['room-a-lever', dup.copyId] });
    expect(linked.ok).toBe(true);
    expect(linked.count).toBe(2);

    const wired = await rpcCall(engine, 43, 'wire_action_chain', {
      sourceNodeId: dup.copyId,
      targetNodeId: 'room-b-reliquary',
      actionFlag: 0x01,
      duration: 0,
      label: 'Bad Zero-Duration Lift',
    });
    expect(wired.ok).toBe(true);

    const badAudit = await rpcCall(engine, 44, 'check_playability');
    expect(badAudit.ok).toBe(false);
    expect(badAudit.issues.some((s: string) => s.includes('non-positive duration'))).toBe(true);

    const undone = await rpcCall(engine, 45, 'undo');
    expect(undone.ok).toBe(true);
  });

  it('Phase 4: supports add_encounter, add_loot, add_scenario_beat, paint_prim_face, and key-before-lock checks', async () => {
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture() });

    const baseAudit = await rpcCall(engine, 50, 'check_playability');
    expect(baseAudit.ok).toBe(true);
    expect(baseAudit.encounterCount).toBeGreaterThanOrEqual(1);
    expect(baseAudit.lootCount).toBeGreaterThanOrEqual(1);
    expect(baseAudit.beatCount).toBeGreaterThanOrEqual(2);

    const enc = await rpcCall(engine, 51, 'add_encounter', {
      parentId: 'room-b-shrine',
      enemyId: 129,
      enemyName: 'Crypt Imp',
      count: 2,
      levelTier: 2,
    });
    expect(enc.ok).toBe(true);

    const loot = await rpcCall(engine, 52, 'add_loot', {
      parentId: 'room-b-shrine',
      containerName: 'Ruby Coffer',
      lootTable: 'gold',
      lockLevel: 3,
      grantsKeyId: 'ruby-vault-key',
    });
    expect(loot.ok).toBe(true);

    const painted = await rpcCall(engine, 53, 'paint_prim_face', {
      nodeId: 'room-b-pedestal',
      faceIndex: 0,
      textureArchive: 75,
      textureRecord: 3,
    });
    expect(painted.ok).toBe(true);
    expect(painted.texture).toEqual([75, 3]);

    const badBeat = await rpcCall(engine, 54, 'add_scenario_beat', {
      parentId: 'room-b-shrine',
      beatKind: 'objective',
      order: 3,
      title: 'Open Missing Vault',
      text: 'Requires an ungranted obsidian key.',
      requiredKeyId: 'ungranted-obsidian-key',
    });
    expect(badBeat.ok).toBe(true);

    const missingKeyAudit = await rpcCall(engine, 55, 'check_playability');
    expect(missingKeyAudit.ok).toBe(false);
    expect(missingKeyAudit.issues.some((s: string) => s.includes('ungranted-obsidian-key'))).toBe(true);
  });

  it('Wave B: builds a playable multi-part dungeon and supports custom monsters, waypoints, patrols, script rules, and dungeonOnly toggle', async () => {
    const engine = new AstrolabeAgentEngine();

    const built = await rpcCall(engine, 60, 'build_multipart_dungeon', {
      title: 'Crimson Lich Citadel',
      rooms: 4,
      theme: 'citadel',
      authoringMode: 'dungeonAndScenario',
      includePatrols: true,
      includeCustomBoss: true,
      includeScripts: true,
      includeScenario: true,
    });
    expect(built.ok).toBe(true);
    expect(built.rooms).toBe(4);
    expect(built.playability.issues).toEqual([]);
    expect(built.playability.waypointCount).toBeGreaterThanOrEqual(1);
    expect(built.playability.scriptRuleCount).toBeGreaterThanOrEqual(1);

    const wp = await rpcCall(engine, 61, 'create_waypoint_path', {
      name: 'Boss Arena Patrol',
      parentId: 'mp-room-4',
      points: [[65, 0, 10], [70, 0, 10], [70, 0, 15]],
      loop: true,
      speed: 2.5,
    });
    expect(wp.ok).toBe(true);

    const attached = await rpcCall(engine, 62, 'attach_patrol', {
      monsterNodeId: 'mp-boss',
      waypointPathId: wp.nodeId,
    });
    expect(attached.ok).toBe(true);

    const customGuard = await rpcCall(engine, 63, 'add_custom_monster', {
      name: 'Obsidian Sentinel',
      parentId: 'mp-room-2',
      t: [32, 0, 12],
      enemyId: 136,
      displayName: 'Obsidian Knight',
      hp: 185,
      damageMin: 10,
      damageMax: 24,
      behavior: 'guard',
      dropsKeyId: 'vault-bonus-key',
    });
    expect(customGuard.ok).toBe(true);

    const scriptRes = await rpcCall(engine, 64, 'add_script_rule', {
      name: 'Bonus Seal Script',
      parentId: 'mp-room-4',
      triggerEvent: 'onInteract',
      sourceNodeId: 'mp-lever-1',
      actions: [{ type: 'message', value: 'Hidden seals hum with power.' }],
      targetScripts: { dfu: 'Debug.Log("Seal unlocked");' },
    });
    expect(scriptRes.ok).toBe(true);

    const modeRes = await rpcCall(engine, 65, 'set_authoring_mode', { mode: 'dungeonOnly' });
    expect(modeRes.ok).toBe(true);
    expect(modeRes.authoringMode).toBe('dungeonOnly');

    const auditAfter = await rpcCall(engine, 66, 'check_playability');
    expect(auditAfter.ok).toBe(true);
    expect(auditAfter.beatCount).toBe(0);
  });
});
