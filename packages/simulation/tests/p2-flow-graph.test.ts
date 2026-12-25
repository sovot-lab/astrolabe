import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore, type DocComponent, type DocNode } from '@astrolabe/core';
import { buildFlowGraph, SimulationEngine, wireFlowConnection } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

const node = (id: string, components: DocComponent[]): DocNode => ({ id, parentId: null, name: id, kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components });
const trigger = (action: Extract<DocComponent, { kind: 'trigger' }>['action']): DocComponent => ({ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 1, action });

function wired(action: Extract<DocComponent, { kind: 'trigger' }>['action'], target: DocComponent[]) {
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'Wire' }));
  store.addNode(node('plate', [trigger(action)]));
  store.addNode(node('door', target));
  const result = wireFlowConnection(store, { sourceNodeId: 'plate', targetNodeId: 'door', wireKind: 'trigger' });
  const stored = store.activeDoc.nodes.plate!.components[0] as Extract<DocComponent, { kind: 'trigger' }>;
  return { result, action: stored.action, store };
}

describe('flow graph orphan scripts', () => {
  it('accepts a rule with actions and no source node', () => {
    const doc = emptyDoc();
    addNode(doc, 'bell', [0, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 5, actions: [{ type: 'message', value: 'ding' }] }]);
    expect(buildFlowGraph(doc).diagnostics.filter((d) => d.code === 'ORPHAN_SCRIPT')).toEqual([]);
  });
});

describe('wiring a trigger to a target', () => {
  it('turns a message trigger into a door trigger that keeps its message and works', () => {
    const { result, action, store } = wired({ kind: 'message', message: 'hi' }, []);
    expect(result.ok).toBe(true);
    expect(action).toEqual({ kind: 'door', message: 'hi', targetNodeId: 'door' });
    const sim = new SimulationEngine();
    sim.evaluateProximity(store.activeDoc, [0, 1.65, 0]);
    expect(sim.activatedNodeIds.has('door')).toBe(true);
  });

  it('turns it into a portal trigger for a portal target', () => {
    const { action } = wired({ kind: 'message', message: 'hi' }, [{ kind: 'portalLink', targetStageId: 'b', portalKind: 'gate' }]);
    expect(action.kind).toBe('portal');
  });

  it('refuses a trap trigger, which has no target', () => {
    const { result, action } = wired({ kind: 'trap', magnitude: 20 }, []);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('Trap') });
    expect(action).toEqual({ kind: 'trap', magnitude: 20 });
  });
});
