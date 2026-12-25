import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  ProjectStore,
  type ActionLinkComponent,
  type DocNode,
} from '@astrolabe/core';
import {
  buildFlowGraph,
  computeActionPreviewPose,
  computeActionTargetRotationRad,
  computeSignedActionOffset,
  isRotateActionFlag,
  SimulationEngine,
} from '../src/index.ts';

function addNodes(nodes: DocNode[]) {
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'P2.2 Test' }));
  store.transact('seed', (draft) => {
    for (const n of nodes) {
      draft.nodes[n.id] = n;
      draft.rootOrder.push(n.id);
      draft.children[n.id] = [];
    }
  });
  return store.activeDoc;
}

describe('P2.2 rotation kinematics, action preview poses, and ScriptRule.delaySec queues', () => {
  it('computes signed translation offsets, rotation radians, and preview poses', () => {
    expect(isRotateActionFlag(0x08)).toBe(true);
    expect(isRotateActionFlag(0x11)).toBe(false);
    expect(isRotateActionFlag(0x12)).toBe(true);
    expect(isRotateActionFlag(0x01)).toBe(false);
    expect(isRotateActionFlag(0x0e)).toBe(false);

    const rotAl: ActionLinkComponent = {
      kind: 'actionLink',
      triggerFlag: 0x02,
      actionFlag: 0x08,
      axis: 4,
      duration: 20,
      magnitude: 512,
    };
    const rot = computeActionTargetRotationRad(rotAl);
    expect(rot[0]).toBe(0);
    expect(rot[1]).toBeCloseTo(Math.PI / 2, 5);
    expect(rot[2]).toBe(0);

    const halfRot = computeActionPreviewPose(rotAl, 0.5);
    expect(halfRot.isRotation).toBe(true);
    expect(halfRot.offset).toEqual([0, 0, 0]);
    expect(halfRot.rotationRad[1]).toBeCloseTo(Math.PI / 4, 5);

    const slideNegX: ActionLinkComponent = {
      kind: 'actionLink',
      triggerFlag: 0x02,
      actionFlag: 0x01,
      axis: 1,
      duration: 15,
      magnitude: 80,
    };
    expect(computeSignedActionOffset(slideNegX)).toEqual([2, 0, 0]);
    expect(computeActionPreviewPose(slideNegX, 0.5).offset).toEqual([1, 0, 0]);

    const warp: ActionLinkComponent = {
      kind: 'actionLink',
      triggerFlag: 0x02,
      actionFlag: 0x0e,
      axis: 4,
      duration: 0,
      magnitude: 512,
    };
    expect(computeActionPreviewPose(warp, 1)).toEqual({
      offset: [0, 0, 0],
      rotationRad: [0, 0, 0],
      isRotation: false,
    });
  });

  it('animates rotating doors via nodeAnimRotations without upward translation', () => {
    const doc = addNodes([
      {
        id: 'lever-1',
        parentId: null,
        name: 'Lever',
        kind: 'mesh',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x08,
            axis: 4,
            duration: 10,
            magnitude: 512,
            targetNodeId: 'door-1',
          },
        ],
      },
      {
        id: 'door-1',
        parentId: null,
        name: 'Door',
        kind: 'prim',
        t: [2, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x08,
            axis: 4,
            duration: 10,
            magnitude: 512,
          },
        ],
      },
    ]);

    const sim = new SimulationEngine();
    expect(sim.interact(doc, 'lever-1')).toBe(true);
    for (let i = 0; i < 6; i++) sim.step(0.1, doc);

    expect(sim.nodeAnimOffsets.get('door-1')).toBeUndefined();
    const doorRot = sim.nodeAnimRotations.get('door-1');
    expect(doorRot).toBeDefined();
    expect(doorRot![1]).toBeCloseTo(Math.PI / 2, 4);
    expect(sim.nodeAnimOffsets.get('lever-1')![1]).toBeCloseTo(-0.35, 3);
  });

  it('queues non-onTimer ScriptRule.delaySec, fires deterministically, and tags flow graph edges', () => {
    const doc = addNodes([
      {
        id: 'plate',
        parentId: null,
        name: 'Plate',
        kind: 'trigger',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'trigger',
            shape: 'box',
            halfExtents: [2, 1, 2],
            radius: 2,
            action: { kind: 'message', message: 'Click!' },
          },
        ],
      },
      {
        id: 'gate',
        parentId: null,
        name: 'Gate',
        kind: 'prim',
        t: [4, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x01,
            axis: 3,
            duration: 10,
            magnitude: 80,
          },
        ],
      },
      {
        id: 'delay-rule',
        parentId: null,
        name: 'Delayed Rule',
        kind: 'script',
        t: [2, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scriptRule',
            triggerEvent: 'onEnter',
            sourceNodeId: 'plate',
            delaySec: 1.5,
            actions: [
              { type: 'message', value: 'Delayed boom.' },
              { type: 'activate', targetNodeId: 'gate' },
            ],
          },
        ],
      },
    ]);

    const sim = new SimulationEngine();
    sim.evaluateProximity(doc, [0, 1.65, 0]);
    expect(sim.pendingDelayedScripts.length).toBe(1);
    expect(sim.messages).not.toContain('Delayed boom.');
    expect(sim.activatedNodeIds.has('gate')).toBe(false);

    for (let i = 0; i < 4; i++) sim.step(0.25, doc);
    expect(sim.messages).not.toContain('Delayed boom.');
    expect(sim.pendingDelayedScripts.length).toBe(1);

    for (let i = 0; i < 4; i++) sim.step(0.25, doc);
    expect(sim.pendingDelayedScripts.length).toBe(0);
    expect(sim.messages).toContain('Delayed boom.');
    expect(sim.activatedNodeIds.has('gate')).toBe(true);

    // Stage switch and reset clear pending delayed queues cleanly.
    sim.scheduleDelayedRule({ ruleNodeId: 'delay-rule', componentIndex: 0, event: 'onEnter', delaySec: 5 });
    expect(sim.pendingDelayedScripts.length).toBe(1);
    sim.resetForStageSwitch('stage-other');
    sim.enterStage('stage-main');
    expect(sim.pendingDelayedScripts.length).toBe(0);

    sim.scheduleDelayedRule({ ruleNodeId: 'delay-rule', componentIndex: 0, event: 'onEnter', delaySec: 5 });
    sim.reset();
    expect(sim.pendingDelayedScripts.length).toBe(0);

    const graph = buildFlowGraph(doc);
    const ruleNode = graph.nodes.find((n) => n.id === 'delay-rule');
    expect(ruleNode?.detail).toBe('onEnter · +1.5s');
    const actionEdge = graph.edges.find((e) => e.kind === 'scriptAction' && e.targetId === 'gate');
    expect(actionEdge?.delaySec).toBe(1.5);
    expect(actionEdge?.label).toBe('activate (+1.5s)');
  });
});
