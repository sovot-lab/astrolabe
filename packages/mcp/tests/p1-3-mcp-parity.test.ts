import { describe, expect, it } from 'vitest';
import { type DocComponent, type DocNode } from '@astrolabe/core';
import type { FlowGraphReport } from '@astrolabe/simulation';
import { AstrolabeAgentEngine, MCP_TOOLS, READ_ONLY_TOOLS, UPDATE_NODE_COMPONENT_KINDS } from '../src/index.ts';
import { syntheticBsa, syntheticRdb } from './support/syntheticBsa.ts';

type Result = Record<string, any>;

function seed(engine: AstrolabeAgentEngine, nodes: Array<Partial<DocNode> & { id: string; components: DocComponent[] }>, parents: Record<string, string> = {}) {
  engine.projectStore.transactStage('Seed nodes', (draft) => {
    for (const n of nodes) {
      const parentId = parents[n.id] ?? null;
      draft.nodes[n.id] = { name: n.id, kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ...n, parentId } as DocNode;
      if (parentId) (draft.children[parentId] ??= []).push(n.id);
      else draft.rootOrder.push(n.id);
    }
  });
}

describe('P1.3 MCP parity tools', () => {
  it('registers the four new write tools', () => {
    const names = new Set(MCP_TOOLS.map((t) => t.name));
    for (const name of ['delete_nodes', 'delete_stage', 'open_classic_dungeon', 'set_prim_face_uvs']) {
      expect(names.has(name), name).toBe(true);
      expect(READ_ONLY_TOOLS.has(name)).toBe(false);
    }
    const update = MCP_TOOLS.find((t) => t.name === 'update_node_component')!;
    const kinds = (update.inputSchema.properties as Record<string, { enum?: string[] }>).componentKind!.enum!;
    expect(kinds).toEqual([...UPDATE_NODE_COMPONENT_KINDS]);
    expect(kinds.length).toBeGreaterThanOrEqual(22);
  });

  it('delete_nodes removes subtrees in one undo step and clears dangling references', async () => {
    const engine = new AstrolabeAgentEngine();
    seed(
      engine,
      [
        { id: 'p13-parent', components: [{ kind: 'prim', shape: 'box', size: [2, 2, 2], textureArchive: 0, textureRecord: 0 }], linkGroupId: 'g1' },
        { id: 'p13-child', components: [{ kind: 'spawn', tag: 'c', isStarting: false }], kind: 'spawn' },
        { id: 'p13-route', kind: 'waypoint', components: [{ kind: 'waypointPath', points: [[0, 0, 0], [2, 0, 0]], loop: false, waitSec: 0, speed: 1 }] },
        { id: 'p13-lever', kind: 'trigger', components: [{ kind: 'actionLink', triggerFlag: 1, actionFlag: 1, axis: 0, duration: 1, magnitude: 1, targetNodeId: 'p13-child' }], linkGroupId: 'g1' },
        {
          id: 'p13-rule',
          kind: 'script',
          components: [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'p13-parent', actions: [{ type: 'activate', targetNodeId: 'p13-child' }, { type: 'message', value: 'hi' }] }],
        },
      ],
      { 'p13-child': 'p13-parent' },
    );
    const before = engine.projectStore.version;

    const res = (await engine.callTool('delete_nodes', { nodeIds: ['p13-parent', 'p13-child', 'p13-ghost'] })) as Result;
    expect(res.ok).toBe(true);
    expect(res.removedRootIds).toEqual(['p13-parent']);
    expect(res.removedDescendantIds).toEqual(['p13-child']);
    expect(res.removedCount).toBe(2);
    expect(res.missingIds).toEqual(['p13-ghost']);
    expect(res.unlinkedNodeIds).toEqual(['p13-lever']);
    expect(res.clearedReferences.map((c: Result) => `${c.nodeId}:${c.field}`).sort()).toEqual([
      'p13-lever:targetNodeId',
      'p13-rule:actions[0].targetNodeId',
      'p13-rule:sourceNodeId',
    ]);
    const doc = engine.projectStore.activeDoc;
    expect(doc.nodes['p13-parent']).toBeUndefined();
    expect(doc.nodes['p13-child']).toBeUndefined();
    expect(doc.nodes['p13-lever']!.linkGroupId).toBeUndefined();
    expect(engine.projectStore.version).toBeGreaterThan(before);

    expect(engine.projectStore.undo()).toBe(true);
    expect(engine.projectStore.activeDoc.nodes['p13-child']).toBeDefined();
    expect((engine.projectStore.activeDoc.nodes['p13-lever']!.components[0] as Result).targetNodeId).toBe('p13-child');

    const none = (await engine.callTool('delete_nodes', { nodeIds: ['nope'] })) as Result;
    expect(none).toMatchObject({ ok: false, error: 'NODES_NOT_FOUND' });
    await expect(engine.callTool('delete_nodes', { nodeIds: [] })).rejects.toThrow(/nodeIds/);
  });

  it('delete_stage protects entry and last stages and requires confirm for non-empty stages', async () => {
    const engine = new AstrolabeAgentEngine();
    const store = engine.projectStore;
    const entryId = store.snapshot.entryStageId;
    expect(await engine.callTool('delete_stage', { stageId: entryId })).toMatchObject({ ok: false, error: 'LAST_STAGE_PROTECTED' });

    const yard = store.createStage({ name: 'Yard', kind: 'outdoor_parcel' });
    seed(engine, [{ id: 'yard-marker', kind: 'spawn', components: [{ kind: 'spawn', tag: 'yard', isStarting: true }] }]);
    store.switchStage(entryId);
    seed(engine, [{ id: 'to-yard', kind: 'portal', components: [{ kind: 'portalLink', targetStageId: yard.id, portalKind: 'gate' }] }]);

    expect(await engine.callTool('delete_stage', { stageId: entryId })).toMatchObject({ ok: false, error: 'ENTRY_STAGE_PROTECTED' });
    expect(await engine.callTool('delete_stage', { stageId: 'missing' })).toMatchObject({ ok: false, error: 'STAGE_NOT_FOUND' });
    expect(await engine.callTool('delete_stage', { stageId: yard.id })).toMatchObject({ ok: false, error: 'CONFIRM_REQUIRED', nodeCount: 1 });

    const res = (await engine.callTool('delete_stage', { stageId: yard.id, confirm: true })) as Result;
    expect(res).toMatchObject({ ok: true, deletedStageId: yard.id, removedNodeCount: 1, undoable: false, remainingStageIds: [entryId] });
    expect(res.danglingPortals).toEqual([{ stageId: entryId, nodeId: 'to-yard' }]);
    expect(store.snapshot.stages[yard.id]).toBeUndefined();
  });

  it('open_classic_dungeon fails gracefully without BLOCKS.BSA', async () => {
    const engine = new AstrolabeAgentEngine();
    const before = engine.projectStore.version;
    const res = (await engine.callTool('open_classic_dungeon', { blockNames: ['N0000001.RDB'] })) as Result;
    expect(res).toMatchObject({ ok: false, error: 'BLOCKS_BSA_REQUIRED' });
    expect(engine.projectStore.version).toBe(before);
  });

  it('open_classic_dungeon loads blocks from a synthetic BLOCKS.BSA as one undo step', async () => {
    const bsa = syntheticBsa({ 'N0000001.RDB': syntheticRdb(), 'N0000002.RDB': syntheticRdb() });
    const engine = new AstrolabeAgentEngine({ blocksBsa: bsa });

    const missing = (await engine.callTool('open_classic_dungeon', { blockNames: ['N0000009.RDB'] })) as Result;
    expect(missing).toMatchObject({ ok: false, error: 'BLOCK_NOT_FOUND', missingBlocks: ['N0000009.RDB'] });
    await expect(engine.callTool('open_classic_dungeon', { blockNames: ['TEMPAA00.RMB'] })).rejects.toThrow(/\.RDB/);
    await expect(
      engine.callTool('open_classic_dungeon', { blocks: [{ blockName: 'N0000001.RDB', x: 0, z: 0 }, { blockName: 'N0000002.RDB', x: 0, z: 0 }] }),
    ).rejects.toThrow(/grid cell/);

    const res = (await engine.callTool('open_classic_dungeon', {
      blocks: [
        { blockName: 'n0000001.rdb', x: 0, z: 0 },
        { blockName: 'N0000002.RDB', x: 1, z: 0, isStartingBlock: true },
      ],
      name: 'Test Keep',
    })) as Result;
    expect(res).toMatchObject({ ok: true, name: 'Test Keep', blockCount: 2 });
    expect(res.blocks.map((b: Result) => b.blockName)).toEqual(['N0000001.RDB', 'N0000002.RDB']);
    const doc = engine.projectStore.activeDoc;
    const cells = Object.values(doc.nodes).flatMap((n) => n.components.filter((c) => c.kind === 'gridCell')) as Result[];
    expect(cells).toHaveLength(2);
    expect(cells.find((c) => c.isStartingBlock)!.blockName).toBe('N0000002.RDB');
    expect(res.rootIds.length).toBe(2);

    expect(engine.projectStore.undo()).toBe(true);
    expect(Object.values(engine.projectStore.activeDoc.nodes).some((n) => n.components.some((c) => c.kind === 'gridCell' && c.blockName === 'N0000002.RDB'))).toBe(false);
  });

  it('set_prim_face_uvs validates input and writes per-face UVs and textures', async () => {
    const engine = new AstrolabeAgentEngine();
    const prim = (await engine.callTool('add_prim', { name: 'UV Box', shape: 'box', t: [0, 0, 0] })) as { nodeId: string };

    const res = (await engine.callTool('set_prim_face_uvs', {
      nodeId: prim.nodeId,
      faceIndices: [0, 2, 2],
      uv: { scale: [2, 0.5], offset: [0.25, 0], angle: -90 },
      textureArchive: 19,
      textureRecord: 3,
    })) as Result;
    expect(res.ok).toBe(true);
    expect(res.faceIndices).toEqual([0, 2]);
    expect(res.faceUvs[0]).toEqual({ scale: [2, 0.5], offset: [0.25, 0], angle: 270 });
    expect(res.faceTextures[2]).toEqual([19, 3]);

    const cleared = (await engine.callTool('set_prim_face_uvs', { nodeId: prim.nodeId, faceIndex: 0, clear: true })) as Result;
    expect(cleared.faceUvs[0]).toBeNull();
    expect(cleared.faceTextures[0]).toBeNull();

    await expect(engine.callTool('set_prim_face_uvs', { nodeId: prim.nodeId, faceIndex: 0, uv: { scale: [0, 1] } })).rejects.toThrow(/scale/);
    await expect(engine.callTool('set_prim_face_uvs', { nodeId: prim.nodeId, faceIndex: 99, uv: { angle: 10 } })).rejects.toThrow(/faceIndices/);
    await expect(engine.callTool('set_prim_face_uvs', { nodeId: prim.nodeId, faceIndex: 0, uv: { offset: [Number.NaN, 0] } })).rejects.toThrow(/offset/);
    await expect(engine.callTool('set_prim_face_uvs', { nodeId: prim.nodeId, faceIndex: 0 })).rejects.toThrow(/requires/);
  });

  it('update_node_component patches every geometry, placement, and stage component kind', async () => {
    const engine = new AstrolabeAgentEngine();
    const entryId = engine.projectStore.snapshot.entryStageId;
    const yard = engine.projectStore.createStage({ name: 'Yard', kind: 'outdoor_parcel' });
    engine.projectStore.switchStage(entryId);

    const cases: Array<{ component: DocComponent; patch: Record<string, unknown>; expected: Record<string, unknown> }> = [
      { component: { kind: 'prim', shape: 'box', size: [2, 2, 2], textureArchive: 0, textureRecord: 0 }, patch: { shape: 'wedge', hollow: 0.5, surface: 'floor' }, expected: { shape: 'wedge', hollow: 0.5, surface: 'floor', size: [2, 2, 2] } },
      {
        component: { kind: 'mesh', points: [[0, 0, 0], [1, 0, 0], [0, 0, 1]], faces: [{ points: [0, 1, 2], texture: [0, 0] }], textureArchive: 0, textureRecord: 0 },
        patch: { textureArchive: 7 },
        expected: { textureArchive: 7 },
      },
      { component: { kind: 'archRef', modelId: 100 }, patch: { modelId: 41000 }, expected: { modelId: 41000 } },
      { component: { kind: 'flat', textureArchive: 210, textureRecord: 0 }, patch: { textureRecord: 4, flags: 2 }, expected: { textureArchive: 210, textureRecord: 4, flags: 2 } },
      { component: { kind: 'spawn', tag: 'a', isStarting: false }, patch: { isStarting: true }, expected: { tag: 'a', isStarting: true } },
      { component: { kind: 'exit', tag: 'out' }, patch: { tag: 'gate' }, expected: { tag: 'gate' } },
      { component: { kind: 'doorSocket', edge: 'N', slot: 0 }, patch: { edge: 'W', slot: 1 }, expected: { edge: 'W', slot: 1 } },
      { component: { kind: 'classicPin', bsaIndex: 1, blockName: 'N0000001.RDB', rootIndex: 0, objectIndex: 0, mode: 'set' }, patch: { mode: 'hide' }, expected: { mode: 'hide', bsaIndex: 1 } },
      { component: { kind: 'gridCell', x: 0, z: 0, isStartingBlock: false, blockName: 'N0000001.RDB' }, patch: { x: 2, blockName: 'w0000005.rdb' }, expected: { x: 2, z: 0, blockName: 'W0000005.RDB' } },
      { component: { kind: 'actionLink', triggerFlag: 1, actionFlag: 1, axis: 0, duration: 1, magnitude: 1 }, patch: { duration: 3, lockLevel: 4 }, expected: { duration: 3, lockLevel: 4 } },
      { component: { kind: 'waypointPath', points: [[0, 0, 0], [1, 0, 0]], loop: false, waitSec: 0, speed: 1 }, patch: { loop: true, speed: 2 }, expected: { loop: true, speed: 2 } },
      { component: { kind: 'rmbBlockRef', blockName: 'TEMPAA00.RMB', bsaIndex: 0, gridX: 0, gridZ: 0 }, patch: { gridX: 3 }, expected: { gridX: 3, blockName: 'TEMPAA00.RMB' } },
      { component: { kind: 'portalLink', targetStageId: entryId, portalKind: 'dungeon_door' }, patch: { targetStageId: yard.id, portalKind: 'gate' }, expected: { targetStageId: yard.id, portalKind: 'gate' } },
      { component: { kind: 'poimMesh', assetHash: 'f'.repeat(64), physicsShape: 'prim' }, patch: { physicsShape: 'box', hiddenFaces: [3, 1, 3] }, expected: { physicsShape: 'box', hiddenFaces: [1, 3] } },
      { component: { kind: 'scriptRule', triggerEvent: 'onTimer', actions: [{ type: 'message', value: 'x' }] }, patch: { delaySec: 30 }, expected: { delaySec: 30, triggerEvent: 'onTimer' } },
    ];
    seed(engine, cases.map((c, i) => ({ id: `kind-${i}`, components: [c.component] })));

    for (const [i, c] of cases.entries()) {
      const res = (await engine.callTool('update_node_component', { nodeId: `kind-${i}`, componentKind: c.component.kind, patch: c.patch })) as Result;
      expect(res.ok, c.component.kind).toBe(true);
      expect(engine.projectStore.activeDoc.nodes[`kind-${i}`]!.components[0], c.component.kind).toMatchObject(c.expected);
    }

    const idx = (kind: string) => `kind-${cases.findIndex((c) => c.component.kind === kind)}`;
    await expect(engine.callTool('update_node_component', { nodeId: idx('prim'), componentKind: 'prim', patch: { bogus: 1 } })).rejects.toThrow(/Unknown prim patch field/);
    await expect(engine.callTool('update_node_component', { nodeId: idx('portalLink'), componentKind: 'portalLink', patch: { targetStageId: 'ghost' } })).rejects.toThrow(/not part of the project/);
    await expect(engine.callTool('update_node_component', { nodeId: idx('scriptRule'), componentKind: 'scriptRule', patch: { delaySec: 100000 } })).rejects.toThrow(/delaySec/);
    await expect(engine.callTool('update_node_component', { nodeId: idx('gridCell'), componentKind: 'gridCell', patch: { blockName: 'TEMPAA00.RMB' } })).rejects.toThrow(/\.RDB/);
    await expect(engine.callTool('update_node_component', { nodeId: idx('spawn'), componentKind: 'exit', patch: { tag: 'x' } })).rejects.toThrow(/does not have component/);
    await expect(engine.callTool('update_node_component', { nodeId: idx('spawn'), componentKind: 'spawn', componentIndex: 3, patch: { tag: 'x' } })).rejects.toThrow(/component 3/);
  });

  it('inspect_flow_graph reports a portal to a missing stage as an error', async () => {
    const engine = new AstrolabeAgentEngine();
    const entryId = engine.projectStore.snapshot.entryStageId;
    seed(engine, [
      { id: 'good-portal', kind: 'portal', components: [{ kind: 'portalLink', targetStageId: entryId, portalKind: 'ladder' }] },
      { id: 'bad-portal', kind: 'portal', components: [{ kind: 'portalLink', targetStageId: 'vanished-stage', portalKind: 'teleporter' }] },
    ]);
    const report = (await engine.callTool('inspect_flow_graph', {})) as FlowGraphReport;
    const dead = report.diagnostics.filter((d) => d.code === 'DEAD_END_PORTAL');
    expect(dead).toHaveLength(1);
    expect(dead[0]).toMatchObject({ severity: 'error', nodeId: 'bad-portal' });
    expect(report.nodes.some((n) => n.id === `stage:${entryId}`)).toBe(true);
  });
});
