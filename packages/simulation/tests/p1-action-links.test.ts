import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  type ActionLinkComponent,
  type AstrolabeDocument,
  type DocComponent,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import {
  computeActionPreviewPose,
  computeSignedActionOffset,
  SimulationEngine,
} from '../src/index.ts';

function emptyDoc(): AstrolabeDocument {
  const d = createBlankDungeonDocument({ title: 'T' });
  d.nodes = {};
  d.rootOrder = [];
  d.children = {};
  return d;
}

function add(doc: AstrolabeDocument, id: string, t: Vec3, components: DocComponent[], kind: DocNode['kind'] = 'prim'): void {
  doc.nodes[id] = { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
  doc.rootOrder.push(id);
  doc.children[id] = [];
}

function link(patch: Partial<ActionLinkComponent> = {}): ActionLinkComponent {
  return { kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis: 4, duration: 20, magnitude: 96, ...patch };
}

function run(sim: SimulationEngine, doc: AstrolabeDocument, seconds: number): void {
  for (let i = 0; i < seconds * 10; i++) sim.step(0.1, doc);
}

function pull(sim: SimulationEngine, doc: AstrolabeDocument, id: string): void {
  sim.interact(doc, id);
  run(sim, doc, 3);
}

describe('translation axes', () => {
  it('mirrors X and Z translations like DFU and leaves Y alone', () => {
    const offset = (axis: number) => computeSignedActionOffset(link({ axis, magnitude: 80 })).map((v) => v + 0);
    expect([1, 2, 3, 4, 5, 6].map(offset)).toEqual([
      [2, 0, 0], [-2, 0, 0], [0, -2, 0], [0, 2, 0], [0, 0, 2], [0, 0, -2],
    ]);
    expect(computeActionPreviewPose(link({ axis: 2, magnitude: 80 }), 1).offset[0]).toBe(-2);
  });
});

describe('door action flags', () => {
  function leverAndDoor(flag: number): AstrolabeDocument {
    const d = emptyDoc();
    add(d, 'lever', [0, 0, 0], [link({ actionFlag: flag, axis: 3, magnitude: 90, targetNodeId: 'door' })]);
    add(d, 'door', [4, 0, 0], []);
    return d;
  }

  it('leaves a shut door solid and still for lock, unlock, close, and activate', () => {
    for (const flag of [0x10, 0x11, 0x14, 0x1e]) {
      const d = leverAndDoor(flag);
      const sim = new SimulationEngine();
      pull(sim, d, 'lever');
      expect([flag, sim.activatedNodeIds.has('door'), sim.nodeAnimOffsets.get('door'), sim.nodeAnimRotations.get('door')])
        .toEqual([flag, false, undefined, undefined]);
    }
  });

  it('swings an opened door a quarter turn and shuts it again on close', () => {
    const d = leverAndDoor(0x12);
    add(d, 'closer', [0, 0, 2], [link({ actionFlag: 0x14, targetNodeId: 'door' })]);
    const sim = new SimulationEngine();
    pull(sim, d, 'lever');
    expect(sim.nodeAnimRotations.get('door')![1]).toBeCloseTo(-Math.PI / 2, 5);
    expect(sim.activatedNodeIds.has('door')).toBe(true);
    pull(sim, d, 'closer');
    expect(sim.nodeAnimRotations.get('door')![1]).toBeCloseTo(0, 5);
    expect(sim.activatedNodeIds.has('door')).toBe(false);
  });

  it('locks and unlocks the target door', () => {
    const d = emptyDoc();
    add(d, 'lock', [0, 0, 0], [link({ actionFlag: 0x10, targetNodeId: 'door' })]);
    add(d, 'unlock', [0, 0, 2], [link({ actionFlag: 0x11, targetNodeId: 'door' })]);
    add(d, 'door', [4, 0, 0], []);
    const sim = new SimulationEngine();
    pull(sim, d, 'lock');
    expect(sim.lockBlockReason('door', {})).toBe('lock level 16');
    pull(sim, d, 'unlock');
    expect(sim.lockBlockReason('door', {})).toBeNull();
  });
});

describe('action chains', () => {
  function chain(last: Partial<ActionLinkComponent> = {}): AstrolabeDocument {
    const d = emptyDoc();
    add(d, 'lever', [0, 0, 0], [link({ targetNodeId: 'd1' })]);
    add(d, 'd1', [5, 0, 0], [link({ targetNodeId: 'd2' })]);
    add(d, 'd2', [9, 0, 0], [link(last)]);
    return d;
  }

  it('runs every hop of a chain', () => {
    const d = chain();
    const sim = new SimulationEngine();
    pull(sim, d, 'lever');
    expect(sim.nodeAnimOffsets.get('d1')![1]).toBeCloseTo(2.4, 5);
    expect(sim.nodeAnimOffsets.get('d2')![1]).toBeCloseTo(2.4, 5);
  });

  it('ends a looped chain', () => {
    const d = chain({ targetNodeId: 'lever' });
    const sim = new SimulationEngine();
    pull(sim, d, 'lever');
    expect(sim.nodeAnimOffsets.get('d2')![1]).toBeCloseTo(2.4, 5);
  });

  it('ignores a pull while a node down the chain is still moving', () => {
    const d = chain({ duration: 200 });
    add(d, 'other', [0, 0, 3], [link({ targetNodeId: 'd1' })]);
    const sim = new SimulationEngine();
    sim.interact(d, 'lever');
    run(sim, d, 1);
    expect(sim.interact(d, 'other')).toBe(false);
  });

  it('follows the chain from a script activate', () => {
    const d = chain();
    add(d, 'rule', [50, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 0.1, actions: [{ type: 'activate', targetNodeId: 'lever' }] }], 'script');
    const sim = new SimulationEngine();
    run(sim, d, 3);
    expect(sim.nodeAnimOffsets.get('d2')![1]).toBeCloseTo(2.4, 5);
    expect(sim.nodeAnimOffsets.get('lever')![1]).toBeCloseTo(-0.35, 5);
  });

  it('teleports the player from a chained teleport node', () => {
    const d = emptyDoc();
    add(d, 'lever', [0, 0, 0], [link({ targetNodeId: 'pad' })]);
    add(d, 'pad', [5, 0, 0], [link({ actionFlag: 0x0e, targetNodeId: 'exit' })]);
    add(d, 'exit', [30, 0, 0], []);
    const sim = new SimulationEngine();
    sim.interact(d, 'lever');
    expect(sim.consumePendingTeleport()?.targetNodeId).toBe('exit');
  });
});
