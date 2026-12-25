import { describe, expect, it } from 'vitest';
import type { StageAmbientZone, StageFog } from '@astrolabe/core';
import { buildFlowGraph, wireFlowConnection, type FlowGraphReport } from '@astrolabe/simulation';
import {
  AstrolabeAgentEngine,
  handleJsonRpcRequest,
  MCP_TOOLS,
  READ_ONLY_TOOLS,
} from '../src/index.ts';

async function rpcListTools(engine: AstrolabeAgentEngine) {
  const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(res?.error).toBeUndefined();
  return (res?.result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }).tools;
}

describe('Wave F MCP parity: flow graph inspection, wiring, and stage ambient zones', () => {
  it('registers all 4 new tools with expected read/write policy and 94 total tools', async () => {
    const engine = new AstrolabeAgentEngine();
    const tools = await rpcListTools(engine);
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);

    const byName = new Map(tools.map((t) => [t.name, t]));
    const props = (name: string) =>
      (byName.get(name)?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;

    expect(READ_ONLY_TOOLS.has('inspect_flow_graph')).toBe(true);
    expect(byName.has('inspect_flow_graph')).toBe(true);
    expect(props('inspect_flow_graph').expectedRevision).toBeUndefined();

    for (const writeTool of ['wire_flow_connection', 'add_ambient_zone', 'update_ambient_zone']) {
      expect(READ_ONLY_TOOLS.has(writeTool)).toBe(false);
      expect(byName.has(writeTool)).toBe(true);
      expect(props(writeTool).expectedRevision).toMatchObject({ type: 'number' });
    }

    expect(byName.get('wire_flow_connection')?.inputSchema.required).toEqual([
      'sourceNodeId',
      'targetNodeId',
      'wireKind',
    ]);
    expect(byName.get('add_ambient_zone')?.inputSchema.required).toEqual(['shape', 'center']);
    expect(byName.get('update_ambient_zone')?.inputSchema.required).toEqual(['key']);
  });

  it('inspect_flow_graph returns buildFlowGraph(activeDoc) and bypasses expectedRevision locking', async () => {
    const engine = new AstrolabeAgentEngine();
    await engine.callTool('add_trigger', { name: 'Entry Trigger', t: [0, 0, 0] });
    await engine.callTool('add_prim', { name: 'Gate Prim', shape: 'box', t: [4, 0, 0] });

    const report = (await engine.callTool('inspect_flow_graph', {
      expectedRevision: 9999,
    })) as FlowGraphReport;

    const direct = buildFlowGraph(engine.projectStore.activeDoc);
    expect(report).toEqual(direct);
    expect(Array.isArray(report.nodes)).toBe(true);
    expect(Array.isArray(report.edges)).toBe(true);
    expect(Array.isArray(report.diagnostics)).toBe(true);
    expect(typeof report.summary.nodeCount).toBe('number');
    expect(typeof report.summary.edgeCount).toBe('number');
    expect(typeof report.summary.warningCount).toBe('number');
    expect(typeof report.summary.errorCount).toBe('number');
  });

  it('wire_flow_connection delegates to wireFlowConnection, validates args, and enforces revision locking', async () => {
    const engine = new AstrolabeAgentEngine();
    const baseline = new AstrolabeAgentEngine();

    const triggerRes = (await engine.callTool('add_trigger', { name: 'Lever', t: [0, 0, 0] })) as { nodeId: string };
    const primRes = (await engine.callTool('add_prim', { name: 'Portcullis', shape: 'box', t: [5, 0, 0] })) as { nodeId: string };
    const scriptRes = (await engine.callTool('add_script_rule', {
      name: 'Open Gate Script',
      triggerEvent: 'onEnter',
      actions: [{ type: 'message', value: 'Wait' }],
    })) as { nodeId: string };

    // Mirror identical nodes onto baseline store
    baseline.projectStore.replace(engine.projectStore.activeDoc, 'Mirror nodes');

    const wired = (await engine.callTool('wire_flow_connection', {
      sourceNodeId: triggerRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'trigger',
      value: 'Gate opens',
    })) as { ok: boolean; error?: string; revision: number };

    const expected = wireFlowConnection(baseline.projectStore, {
      sourceNodeId: triggerRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'trigger',
      value: 'Gate opens',
      origin: 'agent',
    });

    expect(wired.ok).toBe(expected.ok);
    expect(wired.error).toBe(expected.error);
    expect(wired.revision).toBe(engine.projectStore.version);

    const scriptWired = (await engine.callTool('wire_flow_connection', {
      sourceNodeId: scriptRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'scriptAction',
      actionType: 'activate',
      value: 'toggle',
    })) as { ok: boolean; error?: string; revision: number };

    const expectedScript = wireFlowConnection(baseline.projectStore, {
      sourceNodeId: scriptRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'scriptAction',
      actionType: 'activate',
      value: 'toggle',
      origin: 'agent',
    });

    expect(scriptWired.ok).toBe(expectedScript.ok);
    expect(scriptWired.error).toBe(expectedScript.error);
    expect(scriptWired.revision).toBe(engine.projectStore.version);

    // Validation errors
    await expect(engine.callTool('wire_flow_connection', {
      sourceNodeId: '',
      targetNodeId: primRes.nodeId,
      wireKind: 'trigger',
    })).rejects.toThrow(/sourceNodeId/);
    await expect(engine.callTool('wire_flow_connection', {
      sourceNodeId: triggerRes.nodeId,
      targetNodeId: '   ',
      wireKind: 'trigger',
    })).rejects.toThrow(/targetNodeId/);
    await expect(engine.callTool('wire_flow_connection', {
      sourceNodeId: triggerRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'bogus',
    })).rejects.toThrow(/wireKind/);
    await expect(engine.callTool('wire_flow_connection', {
      sourceNodeId: scriptRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'scriptAction',
      actionType: 'explode',
    })).rejects.toThrow(/actionType/);
    await expect(engine.callTool('wire_flow_connection', {
      sourceNodeId: triggerRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'trigger',
      value: 123,
    })).rejects.toThrow(/value/);

    // Optimistic lock
    const conflict = (await engine.callTool('wire_flow_connection', {
      sourceNodeId: triggerRes.nodeId,
      targetNodeId: primRes.nodeId,
      wireKind: 'trigger',
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('add_ambient_zone adds box and sphere zones on active or specified stage, validates inputs, and locks revisions', async () => {
    const engine = new AstrolabeAgentEngine();
    const fog: StageFog = {
      mode: 'exp2',
      color: [0.1, 0.2, 0.15],
      start: 2,
      end: 30,
      density: 0.08,
      excludeSky: true,
    };

    const boxRes = (await engine.callTool('add_ambient_zone', {
      key: 'crypt-hall',
      shape: 'box',
      center: [10, 2, -5],
      halfExtents: [6, 3, 8],
      falloffMeters: 1.5,
      ambientSound: 'drip_loop',
      musicTrack: 'crypt_theme',
      fogOverride: fog,
    })) as { ok: boolean; key: string; count: number; revision: number };

    expect(boxRes.ok).toBe(true);
    expect(boxRes.key).toBe('crypt-hall');
    expect(boxRes.count).toBe(1);
    expect(boxRes.revision).toBe(engine.projectStore.version);

    const sphereRes = (await engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
    })) as { ok: boolean; key: string; count: number; revision: number };

    expect(sphereRes.ok).toBe(true);
    expect(sphereRes.key.length).toBeGreaterThan(0);
    expect(sphereRes.count).toBe(2);

    const defaultBoxRes = (await engine.callTool('add_ambient_zone', {
      shape: 'box',
      center: [20, 0, 20],
    })) as { ok: boolean; key: string; count: number };
    expect(defaultBoxRes.ok).toBe(true);
    expect(defaultBoxRes.count).toBe(3);

    const activeZones = engine.projectStore.currentStage.environment.atmosphere.ambientZones ?? [];
    expect(activeZones[0]).toEqual<StageAmbientZone>({
      key: 'crypt-hall',
      shape: 'box',
      center: [10, 2, -5],
      halfExtents: [6, 3, 8],
      falloffMeters: 1.5,
      ambientSound: 'drip_loop',
      musicTrack: 'crypt_theme',
      fogOverride: fog,
    });
    expect(activeZones[1]).toEqual<StageAmbientZone>({
      key: sphereRes.key,
      shape: 'sphere',
      center: [0, 0, 0],
      radius: 8,
    });
    expect(activeZones[2]).toEqual<StageAmbientZone>({
      key: defaultBoxRes.key,
      shape: 'box',
      center: [20, 0, 20],
      halfExtents: [8, 4, 8],
    });

    // Target a separate stage without switching active stage
    const created = (await engine.callTool('create_stage', {
      name: 'Outer Yard',
      kind: 'outdoor_parcel',
      switchTo: false,
    })) as { stage: { id: string } };
    const otherStageId = created.stage.id;

    const otherStageRes = (await engine.callTool('add_ambient_zone', {
      stageId: otherStageId,
      key: 'courtyard-wind',
      shape: 'sphere',
      center: [2, 1, 2],
      radius: 12,
      ambientSound: 'wind_soft',
    })) as { ok: boolean; key: string; count: number };

    expect(otherStageRes.ok).toBe(true);
    expect(otherStageRes.count).toBe(1);
    expect(engine.projectStore.snapshot.stages[otherStageId]!.environment.atmosphere.ambientZones).toEqual([
      {
        key: 'courtyard-wind',
        shape: 'sphere',
        center: [2, 1, 2],
        radius: 12,
        ambientSound: 'wind_soft',
      },
    ]);

    // Validation errors
    await expect(engine.callTool('add_ambient_zone', {
      key: 'crypt-hall',
      shape: 'box',
      center: [0, 0, 0],
    })).rejects.toThrow(/already exists/);
    await expect(engine.callTool('add_ambient_zone', {
      stageId: 'missing-stage',
      shape: 'box',
      center: [0, 0, 0],
    })).rejects.toThrow(/not found/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'cylinder',
      center: [0, 0, 0],
    })).rejects.toThrow(/shape/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'box',
      center: [0, 0],
    })).rejects.toThrow(/center/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'box',
      center: [0, 0, 0],
      halfExtents: [0, 1, 1],
    })).rejects.toThrow(/halfExtents/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      radius: -2,
    })).rejects.toThrow(/radius/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      falloffMeters: -0.5,
    })).rejects.toThrow(/falloffMeters/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      ambientSound: '   ',
    })).rejects.toThrow(/ambientSound/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      musicTrack: '',
    })).rejects.toThrow(/musicTrack/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      fogOverride: { ...fog, mode: 'dense' },
    })).rejects.toThrow(/fogOverride\.mode/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      fogOverride: { ...fog, color: [1.2, 0, 0] },
    })).rejects.toThrow(/fogOverride\.color/);
    await expect(engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      fogOverride: { ...fog, excludeSky: 'yes' },
    })).rejects.toThrow(/fogOverride\.excludeSky/);

    // Optimistic lock
    const conflict = (await engine.callTool('add_ambient_zone', {
      shape: 'sphere',
      center: [0, 0, 0],
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('update_ambient_zone patches fields, clears optionals with null, removes zones, supports stageId, and locks revisions', async () => {
    const engine = new AstrolabeAgentEngine();
    const fog: StageFog = {
      mode: 'linear',
      color: [0.3, 0.25, 0.2],
      start: 4,
      end: 24,
      density: 0,
      excludeSky: false,
    };

    await engine.callTool('add_ambient_zone', {
      key: 'sanctum',
      shape: 'box',
      center: [0, 0, 0],
      halfExtents: [5, 3, 5],
      falloffMeters: 2,
      ambientSound: 'chant_loop',
      musicTrack: 'sanctum_music',
      fogOverride: fog,
    });

    const patched = (await engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      center: [2, 1, -3],
      falloffMeters: 3.5,
      musicTrack: 'boss_music',
    })) as { ok: boolean; key: string; zone: StageAmbientZone; count: number; revision: number };

    expect(patched.ok).toBe(true);
    expect(patched.key).toBe('sanctum');
    expect(patched.count).toBe(1);
    expect(patched.revision).toBe(engine.projectStore.version);
    expect(patched.zone).toEqual<StageAmbientZone>({
      key: 'sanctum',
      shape: 'box',
      center: [2, 1, -3],
      halfExtents: [5, 3, 5],
      falloffMeters: 3.5,
      ambientSound: 'chant_loop',
      musicTrack: 'boss_music',
      fogOverride: fog,
    });

    // Clear optional fields using null and switch shape to sphere with radius
    const cleared = (await engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      shape: 'sphere',
      halfExtents: null,
      radius: 10,
      falloffMeters: null,
      ambientSound: null,
      musicTrack: '',
      fogOverride: null,
    })) as { ok: boolean; zone: StageAmbientZone; count: number };

    expect(cleared.ok).toBe(true);
    expect(cleared.count).toBe(1);
    expect(cleared.zone).toEqual<StageAmbientZone>({
      key: 'sanctum',
      shape: 'sphere',
      center: [2, 1, -3],
      radius: 10,
    });

    // Non-active stage patch and removal
    const created = (await engine.callTool('create_stage', {
      name: 'Cellar',
      kind: 'dungeon',
      switchTo: false,
    })) as { stage: { id: string } };
    const otherStageId = created.stage.id;
    await engine.callTool('add_ambient_zone', {
      stageId: otherStageId,
      key: 'cellar-damp',
      shape: 'sphere',
      center: [1, 0, 1],
      radius: 6,
    });
    const otherPatched = (await engine.callTool('update_ambient_zone', {
      stageId: otherStageId,
      key: 'cellar-damp',
      radius: 9,
    })) as { ok: boolean; zone: StageAmbientZone };
    expect(otherPatched.ok).toBe(true);
    expect(otherPatched.zone.radius).toBe(9);

    const otherRemoved = (await engine.callTool('update_ambient_zone', {
      stageId: otherStageId,
      key: 'cellar-damp',
      remove: true,
    })) as { ok: boolean; key: string; removed: boolean; count: number };
    expect(otherRemoved.ok).toBe(true);
    expect(otherRemoved.removed).toBe(true);
    expect(otherRemoved.count).toBe(0);
    expect(engine.projectStore.snapshot.stages[otherStageId]!.environment.atmosphere.ambientZones).toEqual([]);
    expect(engine.projectStore.currentStage.environment.atmosphere.ambientZones?.length).toBe(1);

    // Validation errors
    await expect(engine.callTool('update_ambient_zone', {
      key: 'does-not-exist',
      radius: 5,
    })).rejects.toThrow(/not found/);
    await expect(engine.callTool('update_ambient_zone', {
      stageId: 'no-such-stage',
      key: 'sanctum',
      radius: 5,
    })).rejects.toThrow(/not found/);
    await expect(engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      remove: 'yes',
    })).rejects.toThrow(/remove/);
    await expect(engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      shape: 'cone',
    })).rejects.toThrow(/shape/);
    await expect(engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      fogOverride: { mode: 'exp', color: [0, 0, 0], start: 0, end: 10, density: -1, excludeSky: false },
    })).rejects.toThrow(/fogOverride\.density/);

    // Optimistic lock
    const conflict = (await engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      radius: 4,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');

    // Remove on active stage and undo
    const removed = (await engine.callTool('update_ambient_zone', {
      key: 'sanctum',
      remove: true,
    })) as { ok: boolean; key: string; removed: boolean; count: number };
    expect(removed.ok).toBe(true);
    expect(removed.removed).toBe(true);
    expect(removed.count).toBe(0);
    expect(engine.projectStore.currentStage.environment.atmosphere.ambientZones).toEqual([]);

    engine.projectStore.undo();
    expect(engine.projectStore.currentStage.environment.atmosphere.ambientZones?.length).toBe(1);
    expect(engine.projectStore.currentStage.environment.atmosphere.ambientZones?.[0]?.key).toBe('sanctum');
  });
});
