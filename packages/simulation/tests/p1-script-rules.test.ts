import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  type AstrolabeDocument,
  type DocComponent,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import {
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

function run(sim: SimulationEngine, doc: AstrolabeDocument, seconds: number): void {
  for (let i = 0; i < seconds * 10; i++) sim.step(0.1, doc);
}

describe('timer rules with unmet requirements', () => {
  function timer(patch: object): AstrolabeDocument {
    const d = emptyDoc();
    add(d, 'r', [50, 0, 50], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 1, actions: [{ type: 'message', value: 'gate opens' }], ...patch }], 'script');
    return d;
  }

  it('fires once the key is picked up after the delay', () => {
    const d = timer({ conditionKeyId: 'k' });
    const sim = new SimulationEngine();
    run(sim, d, 2);
    expect(sim.messages).not.toContain('gate opens');
    sim.collectedKeys.add('k');
    run(sim, d, 2);
    expect(sim.messages.filter((m) => m === 'gate opens')).toHaveLength(1);
  });

  it('shows the missing item hint once and fires when the item arrives', () => {
    const d = timer({ itemRequirement: { matchMode: 'template', templateId: 113 } });
    const sim = new SimulationEngine();
    run(sim, d, 3);
    expect(sim.messages.filter((m) => m.includes('wants'))).toHaveLength(1);
    sim.setInventory([{ uid: 'a', itemGroup: 'Weapons', templateId: 113, material: 0, name: 'Dagger' }]);
    run(sim, d, 1);
    expect(sim.messages).toContain('gate opens');
  });
});

describe('exitUnlock beats', () => {
  function beat(targetNodeId: string): DocComponent {
    return { kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 1, title: 'Leave', text: '', targetNodeId };
  }

  it('ignores a different exit and a locked portal', () => {
    const d = emptyDoc();
    add(d, 'front', [0, 0, 0], [{ kind: 'exit', tag: 'a' }], 'exit');
    add(d, 'gate', [1, 0, 0], [{ kind: 'exit', tag: 'portal' }, { kind: 'portalLink', targetStageId: 'b', portalKind: 'gate', lockKeyId: 'k' }], 'exit');
    add(d, 'back', [80, 0, 0], [{ kind: 'exit', tag: 'b' }], 'exit');
    add(d, 'beat-back', [50, 0, 50], [beat('back')], 'scenario');
    add(d, 'beat-gate', [50, 0, 50], [beat('gate')], 'scenario');
    const sim = new SimulationEngine();
    sim.step(0.1, d, [0, 1.65, 0]);
    expect([...sim.completedBeats]).toEqual([]);
    sim.step(0.1, d, [80, 1.65, 0]);
    expect([...sim.completedBeats]).toEqual(['beat-back']);
  });
});

describe('item delivery rules without a source', () => {
  it('fire only when the rule owner is used', () => {
    const d = emptyDoc();
    add(d, 'smith', [40, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onInteract', itemRequirement: { matchMode: 'template', templateId: 113 }, actions: [{ type: 'grantKey', value: 'forge' }] }], 'script');
    add(d, 'chest', [0, 0, 0], [{ kind: 'loot', containerName: 'C', lootTable: 'gold' }]);
    const sim = new SimulationEngine();
    sim.setInventory([{ uid: 'a', itemGroup: 'Weapons', templateId: 113, material: 0, name: 'Dagger' }]);
    sim.interact(d, 'chest');
    expect(sim.inventory).toHaveLength(1);
    expect(sim.collectedKeys.has('forge')).toBe(false);
  });
});

describe('spawn script action', () => {
  it('keeps a targeted encounter out of combat until it spawns', () => {
    const d = emptyDoc();
    add(d, 'foe', [1, 0, 0], [{ kind: 'encounter', enemyId: 1, enemyName: 'Rat', count: 1, levelTier: 1 }], 'encounter');
    add(d, 'rule', [50, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 5, actions: [{ type: 'spawn', targetNodeId: 'foe' }] }], 'script');
    const sim = new SimulationEngine();
    const eye: Vec3 = [0, 1.65, 0];
    sim.step(0.2, d, eye);
    expect(sim.playerHp).toBe(sim.playerMaxHp);
    expect(sim.attackNearestEncounter(d, eye).ok).toBe(false);
    expect(sim.simulateKill(d, 'foe').ok).toBe(false);
    expect(sim.snapshotHud(d, false, true).activeCombatant).toBeNull();
    for (let i = 0; i < 30; i++) sim.step(0.2, d, eye);
    expect(sim.playerHp).toBeLessThan(sim.playerMaxHp);
    expect(sim.attackNearestEncounter(d, eye).ok).toBe(true);
  });
});
