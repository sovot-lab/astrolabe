import { describe, expect, it } from 'vitest';
import {
  listNamedSounds,
  type AmbientSoundComponent,
  type EncounterComponent,
  type GridPlacementComponent,
  type LightComponent,
  type PrimComponent,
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

describe('Wave B MCP parity: sounds, stage metadata, cross-stage copy, and batch node updates', () => {
  it('registers all 5 new tools with expected read/write policy and 94 total tools', async () => {
    const engine = new AstrolabeAgentEngine();
    const tools = await rpcListTools(engine);
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);

    const byName = new Map(tools.map((t) => [t.name, t]));
    const props = (name: string) =>
      (byName.get(name)?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;

    expect(READ_ONLY_TOOLS.has('list_sounds')).toBe(true);
    expect(props('list_sounds')).toMatchObject({ query: { type: 'string' } });
    expect(props('list_sounds').expectedRevision).toBeUndefined();

    for (const writeTool of [
      'add_ambient_sound',
      'update_stage_metadata',
      'copy_nodes_to_stage',
      'batch_update_nodes',
    ]) {
      expect(READ_ONLY_TOOLS.has(writeTool)).toBe(false);
      expect(props(writeTool).expectedRevision).toMatchObject({ type: 'number' });
    }

    expect(byName.get('add_ambient_sound')?.inputSchema.required).toEqual(['soundIndex']);
    expect(props('add_ambient_sound')).toMatchObject({
      soundIndex: { type: 'number' },
      soundName: { type: 'string' },
      radius: { type: 'number' },
      volume: { type: 'number' },
      loop: { type: 'boolean' },
      position: { type: 'array' },
      parentId: { type: 'string' },
      name: { type: 'string' },
    });

    expect(props('update_stage_metadata')).toMatchObject({
      name: { type: 'string' },
      regionIndex: { type: 'number' },
      locationType: { type: 'number' },
      dungeonType: { type: 'number' },
      worldClimate: { type: 'number' },
      pixelX: { type: 'number' },
      pixelY: { type: 'number' },
      discovered: { type: 'boolean' },
      entranceBlock: { type: 'string' },
      idRange: { type: 'number' },
      dungeonNumber: { type: 'number' },
      cellNodeId: { type: 'string' },
      gridCell: { type: 'object' },
    });

    expect(byName.get('copy_nodes_to_stage')?.inputSchema.required).toEqual(['nodeIds']);
    expect(props('copy_nodes_to_stage')).toMatchObject({
      nodeIds: { type: 'array' },
      sourceStageId: { type: 'string' },
      targetStageId: { type: 'string' },
      parentId: { type: ['string', 'null'] },
      offset: { type: 'array' },
    });

    expect(byName.get('batch_update_nodes')?.inputSchema.required).toEqual(['nodeIds']);
    expect(props('batch_update_nodes')).toMatchObject({
      nodeIds: { type: 'array' },
      deltaPosition: { type: 'array' },
      scale: { type: 'array' },
      visible: { type: 'boolean' },
      locked: { type: 'boolean' },
      textureArchive: { type: 'number' },
      textureRecord: { type: 'number' },
      lightRadius: { type: 'number' },
      lightColor: { type: 'string' },
      encounterBehavior: { type: 'string', enum: ['guard', 'patrol', 'ambush', 'boss'] },
      encounterLevelTier: { type: 'number' },
      soundRadius: { type: 'number' },
      soundVolume: { type: 'number' },
    });

    expect(props('update_node_component').componentKind).toMatchObject({
      type: 'string',
      enum: [...UPDATE_NODE_COMPONENT_KINDS],
    });
  });

  it('lists named sounds with optional query filtering', async () => {
    const engine = new AstrolabeAgentEngine();
    const all = await engine.callTool('list_sounds', {});
    expect(all).toEqual(listNamedSounds());

    const filtered = await engine.callTool('list_sounds', { query: 'water' });
    expect(filtered).toEqual(listNamedSounds('water'));

    await expect(engine.callTool('list_sounds', { query: 123 })).rejects.toThrow(/string/);
  });

  it('adds ambient sound nodes with clamping/defaults, patches via update_node_component, and validates errors', async () => {
    const engine = new AstrolabeAgentEngine();

    const addedDefault = (await engine.callTool('add_ambient_sound', {
      soundIndex: 12,
    })) as { ok: boolean; nodeId: string; soundIndex: number; radius: number; volume: number; loop: boolean; t: number[] };
    expect(addedDefault.ok).toBe(true);
    expect(addedDefault.radius).toBe(14);
    expect(addedDefault.volume).toBe(0.75);
    expect(addedDefault.loop).toBe(true);
    expect(addedDefault.t).toEqual([0, 0, 0]);

    const nodeDefault = engine.projectStore.activeDoc.nodes[addedDefault.nodeId]!;
    expect(nodeDefault.kind).toBe('sound');
    expect(nodeDefault.components[0]).toMatchObject({
      kind: 'ambientSound',
      soundIndex: 12,
      radius: 14,
      volume: 0.75,
      loop: true,
    });

    const addedClamped = (await engine.callTool('add_ambient_sound', {
      soundIndex: 7,
      soundName: 'Cavern Drip',
      name: 'Hall Drip Emitter',
      radius: 250,
      volume: 1.8,
      loop: false,
      position: [4, 1.5, -3],
    })) as { ok: boolean; nodeId: string; soundName: string; radius: number; volume: number; loop: boolean };
    expect(addedClamped.ok).toBe(true);
    expect(addedClamped.radius).toBe(120);
    expect(addedClamped.volume).toBe(1);
    expect(addedClamped.loop).toBe(false);
    expect(addedClamped.soundName).toBe('Cavern Drip');
    expect(engine.projectStore.activeDoc.nodes[addedClamped.nodeId]?.name).toBe('Hall Drip Emitter');

    const addedLow = (await engine.callTool('add_ambient_sound', {
      soundIndex: 3,
      radius: 0.2,
      volume: -0.4,
    })) as { radius: number; volume: number };
    expect(addedLow.radius).toBe(1);
    expect(addedLow.volume).toBe(0);

    // update_node_component for ambientSound
    const patched = (await engine.callTool('update_node_component', {
      nodeId: addedDefault.nodeId,
      componentKind: 'ambientSound',
      patch: { soundIndex: 18, soundName: 'Torch Crackle', radius: 300, volume: 0.4, loop: false },
    })) as { ok: boolean; componentKind: string; component: AmbientSoundComponent };
    expect(patched.ok).toBe(true);
    expect(patched.componentKind).toBe('ambientSound');
    expect(patched.component).toEqual({
      kind: 'ambientSound',
      soundIndex: 18,
      soundName: 'Torch Crackle',
      radius: 120,
      volume: 0.4,
      loop: false,
    });

    // Preserve unspecified fields on partial patch
    await engine.callTool('update_node_component', {
      nodeId: addedDefault.nodeId,
      componentKind: 'ambientSound',
      patch: { volume: 0.6 },
    });
    expect(engine.projectStore.activeDoc.nodes[addedDefault.nodeId]?.components[0]).toEqual({
      kind: 'ambientSound',
      soundIndex: 18,
      soundName: 'Torch Crackle',
      radius: 120,
      volume: 0.6,
      loop: false,
    });

    // Validation errors
    await expect(engine.callTool('add_ambient_sound', { soundIndex: -1 })).rejects.toThrow(/soundIndex/);
    await expect(engine.callTool('add_ambient_sound', { soundIndex: 1.5 })).rejects.toThrow(/soundIndex/);
    await expect(engine.callTool('add_ambient_sound', { soundIndex: 5, loop: 'yes' })).rejects.toThrow(/loop/);
    await expect(engine.callTool('update_node_component', {
      nodeId: addedDefault.nodeId,
      componentKind: 'ambientSound',
      patch: { radius: 0 },
    })).rejects.toThrow(/radius/);
    await expect(engine.callTool('update_node_component', {
      nodeId: addedDefault.nodeId,
      componentKind: 'ambientSound',
      patch: { loop: 1 },
    })).rejects.toThrow(/loop/);

    // Optimistic lock
    const conflict = (await engine.callTool('add_ambient_sound', {
      soundIndex: 9,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('updates StageLocation metadata and optional gridCell patch with validation and conflict lock', async () => {
    const engine = new AstrolabeAgentEngine();
    const cellId = engine.projectStore.allocId('grid-cell');
    engine.projectStore.addNode({
      id: cellId,
      parentId: null,
      name: 'Starter Block',
      kind: 'block',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'gridCell',
        x: 0,
        z: 0,
        isStartingBlock: false,
        blockName: 'S0000001.RDB',
        waterLevel: 0,
        castleBlock: false,
      }],
    });

    const res = (await engine.callTool('update_stage_metadata', {
      name: 'Crypt of Echoes',
      regionIndex: 17,
      locationType: 3,
      dungeonType: 5,
      worldClimate: 223,
      pixelX: 1400,
      pixelY: 800,
      discovered: true,
      entranceBlock: 'n0000001.rdb',
      idRange: 42,
      dungeonNumber: 7,
      cellNodeId: cellId,
      gridCell: {
        isStartingBlock: true,
        waterLevel: 2,
        castleBlock: true,
        blockName: 'n0000002.rdb',
      },
    })) as {
      ok: boolean;
      metadata: Record<string, unknown>;
      gridCell: GridPlacementComponent;
    };

    expect(res.ok).toBe(true);
    expect(res.metadata).toMatchObject({
      name: 'Crypt of Echoes',
      regionIndex: 17,
      locationType: 3,
      dungeonType: 5,
      worldClimate: 223,
      pixelX: 999,
      pixelY: 499,
      discovered: true,
      entranceBlock: 'N0000001.RDB',
      idRange: 42,
      dungeonNumber: 7,
    });
    expect(res.gridCell).toMatchObject({
      kind: 'gridCell',
      x: 0,
      z: 0,
      isStartingBlock: true,
      waterLevel: 2,
      castleBlock: true,
      blockName: 'N0000002.RDB',
    });

    // Validation errors
    await expect(engine.callTool('update_stage_metadata', {
      gridCell: { isStartingBlock: true },
    })).rejects.toThrow(/cellNodeId/);
    await expect(engine.callTool('update_stage_metadata', {
      pixelX: -5,
    })).rejects.toThrow(/pixelX/);
    await expect(engine.callTool('update_stage_metadata', {
      discovered: 'true',
    })).rejects.toThrow(/discovered/);
    await expect(engine.callTool('update_stage_metadata', {
      cellNodeId: cellId,
      gridCell: { isStartingBlock: 'yes' },
    })).rejects.toThrow(/isStartingBlock/);

    const nonCell = (await engine.callTool('add_spawn', { t: [0, 0, 0] })) as { nodeId: string };
    await expect(engine.callTool('update_stage_metadata', {
      cellNodeId: nonCell.nodeId,
      gridCell: { isStartingBlock: true },
    })).rejects.toThrow(/gridCell/);

    // Optimistic lock
    const conflict = (await engine.callTool('update_stage_metadata', {
      regionIndex: 1,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('copies node subtrees across stages via copy_nodes_to_stage with validation and conflict lock', async () => {
    const engine = new AstrolabeAgentEngine();
    const sourceStageId = engine.projectStore.currentStageId;

    const root = (await engine.callTool('add_prim', {
      name: 'Relic Pillar',
      t: [2, 0, 3],
    })) as { nodeId: string };
    const child = (await engine.callTool('add_light', {
      name: 'Pillar Torch',
      t: [0, 2, 0],
      parentId: root.nodeId,
    })) as { nodeId: string };

    const targetStage = engine.projectStore.createStage({
      name: 'East Wing',
      kind: 'dungeon',
      switchTo: false,
    });

    const copied = (await engine.callTool('copy_nodes_to_stage', {
      nodeIds: [root.nodeId, child.nodeId],
      sourceStageId,
      targetStageId: targetStage.id,
      offset: [10, 0, -5],
    })) as { ok: boolean; pastedRootIds: string[]; targetStageId: string };

    expect(copied.ok).toBe(true);
    expect(copied.targetStageId).toBe(targetStage.id);
    expect(copied.pastedRootIds).toHaveLength(1);

    const pastedRootId = copied.pastedRootIds[0]!;
    const destStage = engine.projectStore.snapshot.stages[targetStage.id]!;
    expect(destStage.nodes[pastedRootId]?.t).toEqual([12, 0, -2]);
    expect(destStage.children[pastedRootId]).toHaveLength(1);

    // Validation errors
    await expect(engine.callTool('copy_nodes_to_stage', { nodeIds: [] })).rejects.toThrow(/non-empty/);
    await expect(engine.callTool('copy_nodes_to_stage', {
      nodeIds: [root.nodeId],
      sourceStageId: 'missing-stage',
    })).rejects.toThrow(/Source stage/);
    await expect(engine.callTool('copy_nodes_to_stage', {
      nodeIds: [root.nodeId],
      targetStageId: 'missing-stage',
    })).rejects.toThrow(/Target stage/);
    await expect(engine.callTool('copy_nodes_to_stage', {
      nodeIds: ['does-not-exist'],
    })).rejects.toThrow(/not found/);
    await expect(engine.callTool('copy_nodes_to_stage', {
      nodeIds: [root.nodeId],
      targetStageId: targetStage.id,
      parentId: 'missing-parent',
    })).rejects.toThrow(/Parent node/);

    // Optimistic lock
    const conflict = (await engine.callTool('copy_nodes_to_stage', {
      nodeIds: [root.nodeId],
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('batch updates multiple nodes in one transaction with validation and conflict lock', async () => {
    const engine = new AstrolabeAgentEngine();
    const prim = (await engine.callTool('add_prim', { name: 'Block A', t: [1, 2, 3] })) as { nodeId: string };
    const light = (await engine.callTool('add_light', { name: 'Lamp A', t: [0, 2, 0], radius: 9, color: '#ffa84c' })) as { nodeId: string };
    const enc = (await engine.callTool('add_encounter', { name: 'Guard A', t: [4, 0, 5], levelTier: 2 })) as { nodeId: string };
    const sound = (await engine.callTool('add_ambient_sound', { soundIndex: 10, radius: 14, volume: 0.75 })) as { nodeId: string };

    const revBefore = engine.revision;
    const res = (await engine.callTool('batch_update_nodes', {
      nodeIds: [prim.nodeId, light.nodeId, enc.nodeId, sound.nodeId],
      deltaPosition: [2, 0, -1],
      scale: [1.5, 1.5, 1.5],
      visible: false,
      locked: true,
      textureArchive: 80,
      textureRecord: 4,
      lightRadius: 20,
      lightColor: '#88ccff',
      encounterBehavior: 'boss',
      encounterLevelTier: 7,
      soundRadius: 40,
      soundVolume: 0.5,
    })) as { ok: boolean; updatedCount: number; revision: number };

    expect(res.ok).toBe(true);
    expect(res.updatedCount).toBe(4);
    expect(res.revision).toBe(revBefore + 1);

    const nodes = engine.projectStore.activeDoc.nodes;
    expect(nodes[prim.nodeId]?.t).toEqual([3, 2, 2]);
    expect(nodes[prim.nodeId]?.s).toEqual([1.5, 1.5, 1.5]);
    expect(nodes[prim.nodeId]?.visible).toBe(false);
    expect(nodes[prim.nodeId]?.locked).toBe(true);
    expect(nodes[prim.nodeId]?.components[0] as PrimComponent).toMatchObject({ textureArchive: 80, textureRecord: 4 });
    expect(nodes[light.nodeId]?.components[0] as LightComponent).toMatchObject({ radius: 20, color: '#88ccff' });
    expect(nodes[enc.nodeId]?.components[0] as EncounterComponent).toMatchObject({ behavior: 'boss', levelTier: 7 });
    expect(nodes[sound.nodeId]?.components[0] as AmbientSoundComponent).toMatchObject({ radius: 40, volume: 0.5 });

    // Validation errors
    await expect(engine.callTool('batch_update_nodes', { nodeIds: [] })).rejects.toThrow(/non-empty/);
    await expect(engine.callTool('batch_update_nodes', { nodeIds: [prim.nodeId], visible: 'no' })).rejects.toThrow(/visible/);
    await expect(engine.callTool('batch_update_nodes', { nodeIds: [prim.nodeId], textureArchive: 999 })).rejects.toThrow(/textureArchive/);
    await expect(engine.callTool('batch_update_nodes', { nodeIds: [prim.nodeId], lightColor: 'red' })).rejects.toThrow(/lightColor/);
    await expect(engine.callTool('batch_update_nodes', { nodeIds: [prim.nodeId], encounterBehavior: 'swarm' })).rejects.toThrow(/encounterBehavior/);
    await expect(engine.callTool('batch_update_nodes', { nodeIds: [prim.nodeId], soundRadius: 0 })).rejects.toThrow(/soundRadius/);

    // Optimistic lock
    const conflict = (await engine.callTool('batch_update_nodes', {
      nodeIds: [prim.nodeId],
      locked: false,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });
});
