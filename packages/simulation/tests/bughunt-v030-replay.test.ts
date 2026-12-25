import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  degToFileRot,
  ProjectStore,
  type AstrolabeDocument,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import {
  buildFlowGraph,
  evaluateAmbientZones,
  grantedKeysInOtherStages,
  simulateMultiStagePlaythrough,
  simulatePlaythrough,
  validatePlayability,
} from '../src/index.ts';

function blankDoc(): AstrolabeDocument {
  return { ...createTwoRoomCryptFixture(), nodes: {}, rootOrder: [], children: {} };
}

function add(doc: AstrolabeDocument, node: Partial<DocNode> & Pick<DocNode, 'id' | 'kind' | 'components'>): void {
  doc.nodes[node.id] = { parentId: null, name: node.id, t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], ...node } as DocNode;
  doc.rootOrder.push(node.id);
  doc.children[node.id] = [];
}

describe('C-P1-13: multi-stage replay does not credit a stale pending portal', () => {
  it('reports a key-locked portal as blocked even when a trigger queued a different portal', () => {
    const base = blankDoc();
    base.id = 'stale-portal';
    add(base, { id: 'spawn', kind: 'spawn', t: [0, 0, 0], components: [{ kind: 'spawn', tag: 'entry', isStarting: true }] });
    add(base, {
      id: 'locked-portal',
      kind: 'exit',
      t: [20, 0, 0],
      components: [
        { kind: 'exit', tag: 'exit' },
        { kind: 'portalLink', targetStageId: 'stage-b', portalKind: 'dungeon_door', bidirectional: false, lockKeyId: 'missing' },
      ],
    });
    add(base, {
      id: 'hidden-portal',
      kind: 'exit',
      visible: false,
      t: [40, 0, 0],
      components: [
        { kind: 'exit', tag: 'exit' },
        { kind: 'portalLink', targetStageId: 'stage-b', portalKind: 'teleporter', bidirectional: false },
      ],
    });
    add(base, {
      id: 'plate',
      kind: 'trigger',
      t: [0, 0, 6],
      components: [
        { kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'portal', targetNodeId: 'hidden-portal' } },
      ],
    });
    const ps = new ProjectStore(base);
    ps.createStage({ id: 'stage-b', name: 'Stage B', kind: 'dungeon', switchTo: false });
    ps.transactStage(
      'Populate stage B',
      (draft) => {
        draft.nodes = {
          b: { id: 'b', parentId: null, name: 'b', kind: 'spawn', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'spawn', tag: 'entry', isStarting: true }] },
        };
        draft.rootOrder = ['b'];
        draft.children = { b: [] };
      },
      { stageId: 'stage-b' },
    );
    const report = simulateMultiStagePlaythrough(ps.snapshot);
    expect(report.transitions.map((t) => t.portalNodeId)).not.toContain('locked-portal');
    expect(report.blockedPortals.map((b) => b.nodeId)).toEqual(['locked-portal']);
    expect(report.ok).toBe(false);
  });
});

describe('C-P1-14: headless replay relocates the player on teleports and prefers the starting spawn', () => {
  it('moves the eye to the teleport target so a trigger there fires', () => {
    const doc = blankDoc();
    add(doc, { id: 'spawn', kind: 'spawn', t: [0, 0, 0], components: [{ kind: 'spawn', tag: 'entry', isStarting: true }] });
    add(doc, { id: 'exit', kind: 'exit', t: [2, 0, 0], components: [{ kind: 'exit', tag: 'exit' }] });
    add(doc, { id: 'dest', kind: 'flat', t: [60, 0, 0], components: [{ kind: 'flat', textureArchive: 199, textureRecord: 20 }] });
    add(doc, {
      id: 'pad',
      kind: 'prim',
      t: [0, 0, 3],
      components: [{ kind: 'actionLink', triggerFlag: 0x02, actionFlag: 0x0e, axis: 0, duration: 0, magnitude: 0, lockLevel: 0, targetNodeId: 'dest', label: 'pad' }],
    });
    add(doc, {
      id: 'far-plate',
      kind: 'trigger',
      t: [60, 0, 0],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'message', message: 'arrived' } }],
    });
    const report = simulatePlaythrough(doc, undefined, [
      { kind: 'spawn' },
      { kind: 'interact', nodeId: 'pad' },
      { kind: 'wait', seconds: 0.2 },
    ]);
    expect(report.eventLog.some((e) => e.event === 'teleport')).toBe(true);
    expect(report.triggeredIds).toContain('far-plate');
  });

  it('spawns at the starting spawn marker', () => {
    const doc = blankDoc();
    add(doc, { id: 's1', kind: 'spawn', t: [10, 0, 10], components: [{ kind: 'spawn', tag: 'a', isStarting: false }] });
    add(doc, { id: 's2', kind: 'spawn', t: [0, 0, 0], components: [{ kind: 'spawn', tag: 'b', isStarting: true }] });
    add(doc, {
      id: 'start-plate',
      kind: 'trigger',
      t: [0, 0, 0],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'message', message: 'start' } }],
    });
    const report = simulatePlaythrough(doc, SpatialWorld.fromDocument(doc), [{ kind: 'spawn' }, { kind: 'wait', seconds: 0.2 }]);
    expect(report.triggeredIds).toContain('start-plate');
  });
});

describe('C-P1-43: playability follows paired modular sockets', () => {
  it('reaches an exit through flush-snapped corridor pieces', () => {
    const doc = blankDoc();
    const arch = (id: string, t: Vec3): void =>
      add(doc, { id, kind: 'mesh', t, r: degToFileRot([0, 0, 0]), components: [{ kind: 'archRef', modelId: 67000, description: 'C00' }] });
    arch('c1', [0, 0, 0]);
    arch('c2', [0, 0, 6.4]);
    add(doc, { id: 'spawn', kind: 'spawn', t: [0, 0.2, -1], components: [{ kind: 'spawn', tag: 'entry', isStarting: true }] });
    add(doc, { id: 'exit', kind: 'exit', t: [0, 0.2, 7], components: [{ kind: 'exit', tag: 'exit' }] });
    const report = validatePlayability(doc);
    expect(report.reachableExit).toBe(true);
    expect(report.issues).not.toContain('No connected block or doorway path links spawn to exit.');
  });
});

describe('C-P2-12: flow graph key producers and traps', () => {
  function npcDoc(): AstrolabeDocument {
    const doc = blankDoc();
    add(doc, {
      id: 'sage',
      kind: 'flat',
      components: [
        {
          kind: 'flat',
          npcProfile: { name: 'Sage', dialogueNodes: [{ id: 'n', text: 'hi', choices: [{ label: 'Take', grantKeyId: 'sage-key' }] }] },
        } as never,
      ],
    });
    add(doc, { id: 'chest', kind: 'loot', components: [{ kind: 'loot', containerName: 'chest', lootTable: 'key', keyId: 'sage-key' }] });
    add(doc, {
      id: 'spikes',
      kind: 'trigger',
      components: [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'trap', magnitude: 5 } }],
    });
    return doc;
  }

  it('treats dialogue grantKeyId as a producer and exempts traps from UNWIRED_TRIGGER', () => {
    const codes = buildFlowGraph(npcDoc()).diagnostics.map((d) => `${d.code}:${d.nodeId}`);
    expect(codes).not.toContain('UNREACHABLE_KEY:chest');
    expect(codes).not.toContain('UNWIRED_TRIGGER:spikes');
  });

  it('accepts keys granted by other stages in the flow graph and playability checks', () => {
    const doc = blankDoc();
    add(doc, { id: 'door', kind: 'loot', components: [{ kind: 'loot', containerName: 'door', lootTable: 'key', keyId: 'cellar-key' }] });
    expect(buildFlowGraph(doc).diagnostics.map((d) => d.code)).toContain('UNREACHABLE_KEY');
    const external = new Set(['cellar-key']);
    expect(buildFlowGraph(doc, { externalKeyIds: external }).diagnostics.map((d) => d.code)).not.toContain('UNREACHABLE_KEY');
    expect(validatePlayability(doc).issues.join('\n')).toContain('cellar-key');
    expect(validatePlayability(doc, { externalKeyIds: external }).issues.join('\n')).not.toContain('cellar-key');
  });

  it('collects granted keys from other stages only', () => {
    const base = npcDoc();
    const ps = new ProjectStore(base);
    ps.createStage({ id: 'other', name: 'Other', kind: 'dungeon', switchTo: false });
    expect([...grantedKeysInOtherStages(ps.snapshot, 'other')]).toEqual(['sage-key']);
    expect([...grantedKeysInOtherStages(ps.snapshot, ps.snapshot.entryStageId)]).toEqual([]);
  });
});

describe('C-P2-15: sphere ambient zone falloff clamps to the radius', () => {
  it('reaches full weight at the center when falloff exceeds radius', () => {
    const state = evaluateAmbientZones(
      [{ id: 'z', shape: 'sphere', center: [0, 0, 0], radius: 3, falloffMeters: 4 } as never],
      [0, 0, 0],
    );
    expect(state.weight).toBe(1);
  });
});
