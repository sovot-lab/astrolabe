import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type AstrolabeDocument, type DocComponent, type DocNode, type Vec3 } from '@astrolabe/core';
import { SimulationEngine } from '../src/index.ts';

function addNode(doc: AstrolabeDocument, id: string, kind: DocNode['kind'], t: Vec3, components: DocComponent[], extra: Partial<DocNode> = {}): void {
  doc.nodes[id] = { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components, ...extra };
  doc.rootOrder.push(id);
}

const msg = (value: string) => ({ type: 'message' as const, value });
const EYE: Vec3 = [0, 1.65, 0];

describe('bughunt v030 simulation engine', () => {
  it('C-P1-10: two timers on one node fire on their own delays', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'n', 'script', [50, 0, 50], [
      { kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 5, actions: [msg('late')] },
      { kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 0.2, actions: [msg('early')] },
    ]);
    const sim = new SimulationEngine();
    sim.step(0.25, doc);
    expect(sim.messages).toEqual(['early']);
  });

  it('C-P1-10: two onEnter rules on one node both fire', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'tr', 'trigger', [0, 0, 0], [
      { kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'message', message: 'in' } },
      { kind: 'scriptRule', triggerEvent: 'onEnter', actions: [msg('first')] },
      { kind: 'scriptRule', triggerEvent: 'onEnter', actions: [msg('second')] },
    ]);
    const sim = new SimulationEngine();
    sim.evaluateProximity(doc, EYE);
    expect(sim.messages).toEqual(['in', 'first', 'second']);
  });

  it('C-P2-11: an onTimer rule with a sourceNodeId still produces its messages', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'n', 'script', [50, 0, 50], [
      { kind: 'scriptRule', triggerEvent: 'onTimer', sourceNodeId: 'other', delaySec: 0.1, actions: [msg('tick')] },
    ]);
    const sim = new SimulationEngine();
    sim.step(0.2, doc);
    expect(sim.messages).toEqual(['tick']);
  });

  it('C-P2-14: a new stage timer starts at stage entry, not at global elapsed time', () => {
    const a = createBlankDungeonDocument({ title: 'A' });
    const b = createBlankDungeonDocument({ title: 'B' });
    addNode(b, 'n', 'script', [50, 0, 50], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 5, actions: [msg('b-timer')] }]);
    const sim = new SimulationEngine();
    for (let i = 0; i < 40; i++) sim.step(0.25, a);
    sim.resetForStageSwitch('stage-b');
    sim.step(0.25, b);
    expect(sim.messages).toEqual([]);
    for (let i = 0; i < 20; i++) sim.step(0.25, b);
    expect(sim.messages).toEqual(['b-timer']);
  });

  it('C-P1-15: an automatic proximity teleport spends the key and fires onKeyUsed', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'pad', 'script', [0, 0, 0], [
      { kind: 'actionLink', triggerFlag: 1, actionFlag: 0x0e, axis: 0, duration: 0, magnitude: 0, targetNodeId: 'dest', lockLevel: 1 },
      { kind: 'scriptRule', triggerEvent: 'onKeyUsed', actions: [msg('used')] },
    ]);
    addNode(doc, 'dest', 'pin', [20, 0, 0], []);
    const sim = new SimulationEngine();
    sim.collectedKeys.add('any');
    sim.evaluateProximity(doc, EYE);
    expect(sim.consumePendingTeleport()?.targetNodeId).toBe('dest');
    expect(sim.unlockedNodeIds.has('pad')).toBe(true);
    expect(sim.messages).toContain('used');
  });

  it('C-P1-16: hidden encounters neither hurt the player nor take attacks', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'foe', 'encounter', [1, 0, 0], [
      { kind: 'encounter', enemyId: 1, enemyName: 'Rat', count: 1, levelTier: 1, damageMin: 5, damageMax: 5, behavior: 'ambush' },
    ], { visible: false });
    const sim = new SimulationEngine();
    for (let i = 0; i < 20; i++) sim.step(0.25, doc, EYE);
    expect(sim.playerHp).toBe(sim.playerMaxHp);
    expect(sim.attackNearestEncounter(doc, EYE).ok).toBe(false);
    expect(sim.snapshotHud(doc, false, true).activeCombatant).toBeNull();
  });

  it('C-P1-17: dialogue choices reflect keys granted by onInteract rules', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'npc', 'flat', [0, 0, 0], [
      {
        kind: 'flat', textureArchive: 184, textureRecord: 0,
        npcProfile: { name: 'Sage', lines: ['Hi'], dialogueNodes: [{ id: 'n1', text: 'Well?', choices: [{ label: 'Ask', whenKeyId: 'k' }] }] },
      },
      { kind: 'scriptRule', triggerEvent: 'onInteract', actions: [{ type: 'grantKey', value: 'k' }] },
    ]);
    const sim = new SimulationEngine();
    expect(sim.interact(doc, 'npc')).toBe(true);
    expect(sim.activeDialogue?.choices[0]?.available).toBe(true);
  });

  it('C-P2-13: entryMessage completes on the first step and exitUnlock at the exit', () => {
    const doc = createBlankDungeonDocument({ title: 'T' });
    addNode(doc, 'b1', 'scenario', [50, 0, 50], [{ kind: 'scenarioBeat', beatKind: 'entryMessage', order: 1, title: 'In', text: '' }]);
    addNode(doc, 'b2', 'scenario', [50, 0, 50], [{ kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 2, title: 'Out', text: '' }]);
    addNode(doc, 'exit', 'exit', [20, 0, 0], [{ kind: 'exit', tag: 'x' }]);
    const sim = new SimulationEngine();
    sim.step(0.1, doc, EYE);
    expect(sim.completedBeats.has('b1')).toBe(true);
    expect(sim.completedBeats.has('b2')).toBe(false);
    sim.step(0.1, doc, [20, 1.65, 0]);
    expect(sim.completedBeats.has('b2')).toBe(true);
  });
});
