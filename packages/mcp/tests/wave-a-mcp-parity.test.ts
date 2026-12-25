import { describe, expect, it } from 'vitest';
import {
  degToFileRot,
  type EncounterComponent,
  type FlatComponent,
  type LightComponent,
  type LootComponent,
  type ScenarioBeatComponent,
  type ScriptRuleComponent,
  type TriggerComponent,
  type WaypointPathComponent,
} from '@astrolabe/core';
import {
  AstrolabeAgentEngine,
  handleJsonRpcRequest,
  MCP_TOOLS,
  READ_ONLY_TOOLS,
  UPDATE_NODE_COMPONENT_KINDS,
} from '../src/index.ts';

async function rpcListTools(engine: AstrolabeAgentEngine) {
  const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(res?.error).toBeUndefined();
  return (res?.result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }).tools;
}

describe('Wave A MCP parity: extended authoring tools, waypoint editing, and component patching', () => {
  it('registers updated schemas and new write tools in mcpServer.ts', async () => {
    const engine = new AstrolabeAgentEngine();
    const tools = await rpcListTools(engine);
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);

    const byName = new Map(tools.map((t) => [t.name, t]));
    const props = (name: string) =>
      (byName.get(name)?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;

    expect(props('add_npc')).toMatchObject({
      routeNodeId: { type: 'string' },
      heightM: { type: 'number' },
      yawDeg: { type: 'number' },
      conditionalLines: { type: 'array' },
    });

    expect(props('add_trigger')).toMatchObject({
      shape: { type: 'string', enum: ['box', 'sphere'] },
      radius: { type: 'number' },
      halfExtents: { type: 'array' },
      actionKind: { type: 'string', enum: ['door', 'trap', 'message', 'script', 'portal'] },
      targetNodeId: { type: 'string' },
      message: { type: 'string' },
    });

    expect(props('add_light')).toMatchObject({
      radius: { type: 'number' },
      color: { type: 'string' },
    });

    expect(byName.get('edit_waypoint_point')?.inputSchema.required).toEqual(['nodeId', 'op']);
    expect(props('edit_waypoint_point')).toMatchObject({
      nodeId: { type: 'string' },
      op: { type: 'string', enum: ['add', 'move', 'remove', 'reorder', 'settings'] },
      index: { type: 'number' },
      toIndex: { type: 'number' },
      position: { type: 'array' },
      waitSec: { type: 'number' },
      speed: { type: 'number' },
      loop: { type: 'boolean' },
      expectedRevision: { type: 'number' },
    });

    expect(byName.get('update_node_component')?.inputSchema.required).toEqual(['nodeId', 'componentKind', 'patch']);
    expect(props('update_node_component')).toMatchObject({
      nodeId: { type: 'string' },
      componentKind: {
        type: 'string',
        enum: [...UPDATE_NODE_COMPONENT_KINDS],
      },
      patch: { type: 'object' },
      expectedRevision: { type: 'number' },
    });

    expect(READ_ONLY_TOOLS.has('edit_waypoint_point')).toBe(false);
    expect(READ_ONLY_TOOLS.has('update_node_component')).toBe(false);
  });

  it('extends add_npc, add_trigger, and add_light with validation and backwards compatibility', async () => {
    const engine = new AstrolabeAgentEngine();

    const wp = (await engine.callTool('create_waypoint_path', {
      name: 'Watch Route',
      points: [[0, 0, 0], [4, 0, 0]],
    })) as { nodeId: string };

    const npc = (await engine.callTool('add_npc', {
      name: 'Guard Captain',
      t: [1, 0, 2],
      routeNodeId: wp.nodeId,
      heightM: 1.9,
      yawDeg: 90,
      lines: ['Halt, traveler.'],
      conditionalLines: [
        { whenKeyId: 'crypt-key', lines: ['You hold the seal.'] },
        { whenBeatId: 'beat-1', whenKilledId: 'boss-1', lines: ['The vault is quiet now.'] },
      ],
    })) as { ok: boolean; nodeId: string; routeNodeId: string; heightM: number; yawDeg: number };
    expect(npc.ok).toBe(true);
    expect(npc.routeNodeId).toBe(wp.nodeId);
    expect(npc.heightM).toBe(1.9);
    expect(npc.yawDeg).toBe(90);

    const npcFlat = engine.projectStore.activeDoc.nodes[npc.nodeId]?.components[0] as FlatComponent;
    expect(npcFlat.npcProfile).toEqual({
      name: 'Guard Captain',
      lines: ['Halt, traveler.'],
      routeNodeId: wp.nodeId,
      heightM: 1.9,
      yawDeg: 90,
      conditionalLines: [
        { whenKeyId: 'crypt-key', lines: ['You hold the seal.'] },
        { whenBeatId: 'beat-1', whenKilledId: 'boss-1', lines: ['The vault is quiet now.'] },
      ],
    });

    await expect(engine.callTool('add_npc', {
      name: 'Bad NPC',
      t: [0, 0, 0],
      conditionalLines: [{ lines: [42] }],
    })).rejects.toThrow(/must be a string/);
    await expect(engine.callTool('add_npc', {
      name: 'Bad NPC',
      t: [0, 0, 0],
      heightM: 0,
    })).rejects.toThrow(/heightM/);

    const trig = (await engine.callTool('add_trigger', {
      name: 'Portal Trigger',
      t: [2, 0.5, 3],
      shape: 'sphere',
      radius: 2.75,
      halfExtents: [2.0, 1.5, 2.0],
      actionKind: 'portal',
      targetNodeId: npc.nodeId,
      message: 'Step through.',
    })) as { ok: boolean; nodeId: string; shape: string; radius: number; actionKind: string };
    expect(trig.ok).toBe(true);
    expect(trig.shape).toBe('sphere');
    expect(trig.radius).toBe(2.75);
    expect(trig.actionKind).toBe('portal');

    const trigComp = engine.projectStore.activeDoc.nodes[trig.nodeId]?.components[0] as TriggerComponent;
    expect(trigComp).toEqual({
      kind: 'trigger',
      shape: 'sphere',
      halfExtents: [2.0, 1.5, 2.0],
      radius: 2.75,
      action: {
        kind: 'portal',
        targetNodeId: npc.nodeId,
        message: 'Step through.',
      },
    });

    const trigDefault = (await engine.callTool('add_trigger', { name: 'Legacy Trigger' })) as { nodeId: string };
    const trigDefaultComp = engine.projectStore.activeDoc.nodes[trigDefault.nodeId]?.components[0] as TriggerComponent;
    expect(trigDefaultComp.shape).toBe('box');
    expect(trigDefaultComp.radius).toBe(1.5);
    expect(trigDefaultComp.action.kind).toBe('message');

    await expect(engine.callTool('add_trigger', { shape: 'cone' })).rejects.toThrow(/shape/);
    await expect(engine.callTool('add_trigger', { actionKind: 'explode' })).rejects.toThrow(/actionKind/);
    await expect(engine.callTool('add_trigger', { radius: -1 })).rejects.toThrow(/radius/);

    const lightClampHigh = (await engine.callTool('add_light', {
      t: [0, 2, 0],
      radius: 360,
      color: '#4cf',
    })) as { ok: boolean; radius: number; color: string; nodeId: string };
    expect(lightClampHigh.ok).toBe(true);
    expect(lightClampHigh.radius).toBe(36);
    expect(lightClampHigh.color).toBe('#4cf');

    const lightClampLow = (await engine.callTool('add_light', {
      t: [1, 2, 0],
      radius: 0.2,
    })) as { ok: boolean; radius: number; color: string };
    expect(lightClampLow.radius).toBe(1);
    expect(lightClampLow.color).toBe('#ffa84c');

    const lightFrac = (await engine.callTool('add_light', {
      t: [2, 2, 0],
      radius: 8.75,
      color: '#33aaee',
    })) as { radius: number; color: string };
    expect(lightFrac.radius).toBe(8.75);
    expect(lightFrac.color).toBe('#33aaee');

    await expect(engine.callTool('add_light', { t: [0, 2, 0], color: 'orange' })).rejects.toThrow(/color/);
  });

  it('supports all 5 edit_waypoint_point operations and validates bounds', async () => {
    const engine = new AstrolabeAgentEngine();
    const wp = (await engine.callTool('create_waypoint_path', {
      name: 'Hall Patrol',
      points: [[0, 0, 0], [5, 0, 0]],
      loop: true,
      waitSec: 0.5,
      speed: 2.0,
    })) as { nodeId: string };

    const getWp = () =>
      engine.projectStore.activeDoc.nodes[wp.nodeId]?.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent;

    // 1. add (append and indexed insert)
    const addAppend = (await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'add',
      position: [10, 0, 0],
    })) as { ok: boolean; pointCount: number };
    expect(addAppend.ok).toBe(true);
    expect(addAppend.pointCount).toBe(3);

    await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'add',
      index: 1,
      position: [2, 0, 1],
    });
    expect(getWp().points).toEqual([[0, 0, 0], [2, 0, 1], [5, 0, 0], [10, 0, 0]]);

    // 2. move
    await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'move',
      index: 1,
      position: [3, 0, 2],
    });
    expect(getWp().points[1]).toEqual([3, 0, 2]);

    // 3. reorder
    await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'reorder',
      index: 3,
      toIndex: 0,
    });
    expect(getWp().points).toEqual([[10, 0, 0], [0, 0, 0], [3, 0, 2], [5, 0, 0]]);

    // 4. remove
    await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'remove',
      index: 2,
    });
    await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'remove',
      index: 0,
    });
    expect(getWp().points).toEqual([[0, 0, 0], [5, 0, 0]]);

    // Cannot drop below 2 points
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'remove',
      index: 0,
    })).rejects.toThrow(/at least 2/);

    // 5. settings
    await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'settings',
      waitSec: 1.25,
      speed: 3.5,
      loop: false,
    });
    expect(getWp()).toMatchObject({ waitSec: 1.25, speed: 3.5, loop: false });

    // Error bounds
    const nonWp = (await engine.callTool('add_spawn', { t: [0, 0, 0] })) as { nodeId: string };
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: nonWp.nodeId,
      op: 'settings',
      loop: false,
    })).rejects.toThrow(/waypointPath/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'spin',
    })).rejects.toThrow(/Invalid edit_waypoint_point op/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'move',
      index: 5,
      position: [1, 1, 1],
    })).rejects.toThrow(/index/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'reorder',
      index: 0,
      toIndex: -1,
    })).rejects.toThrow(/toIndex/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'add',
      index: 1.5,
      position: [1, 1, 1],
    })).rejects.toThrow(/index/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'settings',
      speed: 0,
    })).rejects.toThrow(/speed/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'settings',
      waitSec: -0.1,
    })).rejects.toThrow(/waitSec/);
    await expect(engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'settings',
      loop: 'yes',
    })).rejects.toThrow(/boolean/);

    // Optimistic lock enforcement
    const conflict = (await engine.callTool('edit_waypoint_point', {
      nodeId: wp.nodeId,
      op: 'settings',
      loop: true,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('patches all 7 component kinds with update_node_component while preserving unspecified fields and validating input', async () => {
    const engine = new AstrolabeAgentEngine();

    const wp = (await engine.callTool('create_waypoint_path', {
      name: 'Boss Route',
      points: [[0, 0, 0], [6, 0, 0]],
    })) as { nodeId: string };

    // 1. encounter
    const enc = (await engine.callTool('add_custom_monster', {
      name: 'Crypt Warden',
      t: [1, 0, 1],
      enemyId: 134,
      hp: 100,
      damageMin: 5,
      damageMax: 15,
      behavior: 'guard',
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: enc.nodeId,
      componentKind: 'encounter',
      patch: { hp: 220, behavior: 'patrol', patrolPathId: wp.nodeId, customTags: ['elite'] },
    });
    const encComp = engine.projectStore.activeDoc.nodes[enc.nodeId]?.components[0] as EncounterComponent;
    expect(encComp).toMatchObject({
      enemyId: 134,
      hp: 220,
      damageMin: 5,
      damageMax: 15,
      behavior: 'patrol',
      patrolPathId: wp.nodeId,
      customTags: ['elite'],
    });
    await expect(engine.callTool('update_node_component', {
      nodeId: enc.nodeId,
      componentKind: 'encounter',
      patch: { behavior: 'flying' },
    })).rejects.toThrow(/behavior/);
    await expect(engine.callTool('update_node_component', {
      nodeId: enc.nodeId,
      componentKind: 'encounter',
      patch: { damageMax: 2 },
    })).rejects.toThrow(/damageMax/);

    // 2. loot
    const loot = (await engine.callTool('add_loot', {
      containerName: 'Vault Chest',
      lootTable: 'gold',
      lockLevel: 2,
      grantsKeyId: 'inner-key',
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: loot.nodeId,
      componentKind: 'loot',
      patch: { lootTable: 'artifact', lockLevel: 5 },
    });
    const lootComp = engine.projectStore.activeDoc.nodes[loot.nodeId]?.components[0] as LootComponent;
    expect(lootComp).toMatchObject({
      containerName: 'Vault Chest',
      lootTable: 'artifact',
      lockLevel: 5,
      grantsKeyId: 'inner-key',
    });
    await expect(engine.callTool('update_node_component', {
      nodeId: loot.nodeId,
      componentKind: 'loot',
      patch: { lootTable: 'junk' },
    })).rejects.toThrow(/lootTable/);

    // 3. scenarioBeat
    const beat = (await engine.callTool('add_scenario_beat', {
      beatKind: 'objective',
      order: 1,
      title: 'Find Key',
      text: 'Search the east wing.',
      requiredKeyId: 'gate-key',
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: beat.nodeId,
      componentKind: 'scenarioBeat',
      patch: { title: 'Unlock Sanctum', order: 2 },
    });
    const beatComp = engine.projectStore.activeDoc.nodes[beat.nodeId]?.components[0] as ScenarioBeatComponent;
    expect(beatComp).toMatchObject({
      beatKind: 'objective',
      order: 2,
      title: 'Unlock Sanctum',
      text: 'Search the east wing.',
      requiredKeyId: 'gate-key',
    });
    await expect(engine.callTool('update_node_component', {
      nodeId: beat.nodeId,
      componentKind: 'scenarioBeat',
      patch: { beatKind: 'cutscene' },
    })).rejects.toThrow(/beatKind/);

    // 4. scriptRule
    const rule = (await engine.callTool('add_script_rule', {
      name: 'Seal Trigger',
      triggerEvent: 'onEnter',
      conditionKeyId: 'gate-key',
      actions: [{ type: 'message', value: 'Seal opened.' }],
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: rule.nodeId,
      componentKind: 'scriptRule',
      patch: {
        triggerEvent: 'onInteract',
        actions: [{ type: 'completeBeat', targetNodeId: beat.nodeId }],
        targetScripts: { dfu: 'Debug.Log("ok");' },
      },
    });
    const ruleComp = engine.projectStore.activeDoc.nodes[rule.nodeId]?.components[0] as ScriptRuleComponent;
    expect(ruleComp).toMatchObject({
      triggerEvent: 'onInteract',
      conditionKeyId: 'gate-key',
      actions: [{ type: 'completeBeat', targetNodeId: beat.nodeId }],
      targetScripts: { dfu: 'Debug.Log("ok");' },
    });
    await expect(engine.callTool('update_node_component', {
      nodeId: rule.nodeId,
      componentKind: 'scriptRule',
      patch: { actions: [{ type: 'teleport' }] },
    })).rejects.toThrow(/type/);

    // 5. trigger (nested action merge)
    const trig = (await engine.callTool('add_trigger', {
      name: 'Trap Pad',
      shape: 'box',
      halfExtents: [1, 1, 1],
      actionKind: 'trap',
      message: 'Watch your step.',
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: trig.nodeId,
      componentKind: 'trigger',
      patch: {
        shape: 'sphere',
        radius: 2.25,
        action: { magnitude: 15, targetNodeId: enc.nodeId },
      },
    });
    const trigComp = engine.projectStore.activeDoc.nodes[trig.nodeId]?.components[0] as TriggerComponent;
    expect(trigComp).toEqual({
      kind: 'trigger',
      shape: 'sphere',
      halfExtents: [1, 1, 1],
      radius: 2.25,
      action: {
        kind: 'trap',
        message: 'Watch your step.',
        magnitude: 15,
        targetNodeId: enc.nodeId,
      },
    });

    // 6. light
    const light = (await engine.callTool('add_light', {
      t: [0, 2, 0],
      radius: 9,
      color: '#ffa84c',
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: light.nodeId,
      componentKind: 'light',
      patch: { radius: 80, color: '#88ccff' },
    });
    const lightComp = engine.projectStore.activeDoc.nodes[light.nodeId]?.components[0] as LightComponent;
    expect(lightComp).toMatchObject({ radius: 36, color: '#88ccff', unknown1: 0, unknown2: 0 });
    await expect(engine.callTool('update_node_component', {
      nodeId: light.nodeId,
      componentKind: 'light',
      patch: { color: 'blue' },
    })).rejects.toThrow(/color/);

    // 7. npcProfile
    const npc = (await engine.callTool('add_npc', {
      name: 'Scholar',
      t: [3, 0, 2],
      lines: ['Read the tablets.'],
      heightM: 1.7,
      yawDeg: 0,
    })) as { nodeId: string };
    await engine.callTool('update_node_component', {
      nodeId: npc.nodeId,
      componentKind: 'npcProfile',
      patch: {
        routeNodeId: wp.nodeId,
        yawDeg: 180,
        conditionalLines: [{ whenKeyId: 'inner-key', lines: ['You found it.'] }],
      },
    });
    const npcNode = engine.projectStore.activeDoc.nodes[npc.nodeId]!;
    const npcFlat = npcNode.components[0] as FlatComponent;
    expect(npcFlat.npcProfile).toEqual({
      name: 'Scholar',
      lines: ['Read the tablets.'],
      heightM: 1.7,
      yawDeg: 180,
      routeNodeId: wp.nodeId,
      conditionalLines: [{ whenKeyId: 'inner-key', lines: ['You found it.'] }],
    });
    expect(npcNode.r).toEqual(degToFileRot([0, 180, 0]));

    // Common error cases
    await expect(engine.callTool('update_node_component', {
      nodeId: light.nodeId,
      componentKind: 'encounter',
      patch: { hp: 10 },
    })).rejects.toThrow(/does not have component/);
    await expect(engine.callTool('update_node_component', {
      nodeId: light.nodeId,
      componentKind: 'light',
      patch: [],
    })).rejects.toThrow(/plain object/);
    await expect(engine.callTool('update_node_component', {
      nodeId: enc.nodeId,
      componentKind: 'encounter',
      patch: { patrolPathId: light.nodeId },
    })).rejects.toThrow(/waypointPath/);

    const conflict = (await engine.callTool('update_node_component', {
      nodeId: light.nodeId,
      componentKind: 'light',
      patch: { radius: 10 },
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });
});
