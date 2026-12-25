import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { makeRmbBuildingExitTag } from '@astrolabe/spatial';
import { SimulationEngine } from '@astrolabe/simulation';

describe('P0.3 simulation triggers, timers, key gating, and multi-RMB tags', () => {
  it('fires onTimer script rules independently using delaySec without cross-firing', () => {
    const doc = createTwoRoomCryptFixture();
    const room = doc.rootOrder[0]!;
    doc.nodes['timer-a'] = {
      id: 'timer-a',
      parentId: room,
      name: 'Timer A',
      kind: 'script',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onTimer',
        delaySec: 0.2,
        actions: [{ type: 'message', value: 'A fired' }],
      }],
    };
    doc.nodes['timer-b'] = {
      id: 'timer-b',
      parentId: room,
      name: 'Timer B',
      kind: 'script',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onTimer',
        delaySec: 0.6,
        actions: [{ type: 'message', value: 'B fired' }],
      }],
    };
    doc.children[room]!.push('timer-a', 'timer-b');

    const rt = new SimulationEngine();
    rt.step(0.25, doc);
    expect(rt.messages).toEqual(['A fired']);
    rt.step(0.2, doc);
    rt.step(0.2, doc);
    expect(rt.messages).toEqual(['A fired', 'B fired']);
    rt.step(0.25, doc);
    expect(rt.messages).toEqual(['A fired', 'B fired']);
  });

  it('supports sphere triggers and executes door, trap, and portal trigger actions', () => {
    const doc = createTwoRoomCryptFixture();
    const room = doc.rootOrder[0]!;
    doc.nodes['door-target'] = {
      id: 'door-target',
      parentId: room,
      name: 'Trap Door',
      kind: 'block',
      t: [12, 0, 12],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 45001, description: 'DOR' }],
    };
    doc.nodes['trig-door'] = {
      id: 'trig-door',
      parentId: room,
      name: 'Door Sphere',
      kind: 'trigger',
      t: [2, 0, 2],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [2, 2, 2], radius: 2.0, action: { kind: 'door', targetNodeId: 'door-target' } }],
    };
    doc.nodes['trig-trap'] = {
      id: 'trig-trap',
      parentId: room,
      name: 'Spike Trap',
      kind: 'trigger',
      t: [10, 0, 2],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [2, 2, 2], radius: 2.0, action: { kind: 'trap', magnitude: 20 } }],
    };
    doc.nodes['trig-portal'] = {
      id: 'trig-portal',
      parentId: room,
      name: 'Portal Pad',
      kind: 'trigger',
      t: [18, 0, 2],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [2, 2, 2], radius: 2.0, action: { kind: 'portal', targetNodeId: 'stage-next' } }],
    };
    doc.children[room]!.push('door-target', 'trig-door', 'trig-trap', 'trig-portal');

    const rt = new SimulationEngine();
    rt.evaluateProximity(doc, [2, 1.65, 2]);
    expect(rt.activatedNodeIds.has('door-target')).toBe(true);

    const startHp = rt.playerHp;
    rt.evaluateProximity(doc, [10, 1.65, 2]);
    expect(rt.playerHp).toBe(startHp - 20);

    rt.evaluateProximity(doc, [18, 1.65, 2]);
    const portal = rt.consumePendingPortal();
    expect(portal?.targetStageId).toBe('stage-next');
  });

  it('refuses to lock key-gated shrine triggers before the key is collected and succeeds afterward', () => {
    const doc = createTwoRoomCryptFixture();
    const rt = new SimulationEngine();
    rt.evaluateProximity(doc, [33.6, 1.65, 12.8]);
    expect(rt.triggeredIds.has('room-b-shrine-trigger')).toBe(false);
    expect(rt.activeMessage).toContain('crypt-silver-key');

    rt.collectedKeys.add('crypt-silver-key');
    rt.evaluateProximity(doc, [33.6, 1.65, 12.8]);
    expect(rt.triggeredIds.has('room-b-shrine-trigger')).toBe(true);
    expect(rt.completedBeats.has('room-b-beat-shrine')).toBe(true);
  });

  it('generates distinct exit tags for identical building indices in different RMB blocks', () => {
    expect(makeRmbBuildingExitTag('WALLAA03.RMB', 0)).not.toBe(makeRmbBuildingExitTag('WALLAA04.RMB', 0));
  });
});
