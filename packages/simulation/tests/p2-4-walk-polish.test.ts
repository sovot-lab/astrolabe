import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type DocNode } from '@astrolabe/core';
import { SimulationEngine } from '../src/index.ts';

function makeDocWithNodes(nodes: DocNode[]) {
  const doc = createBlankDungeonDocument({ title: 'P2.4 Walk Polish' });
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}

describe('P2.4 Walk Mode lock prompts, trap cooldowns, and damage flash', () => {
  it('shows locked and unlockable prompts across loot, actionLink, and portalLink while preserving interact messages', () => {
    const doc = makeDocWithNodes([
      {
        id: 'chest-1', parentId: null, name: 'Iron Chest', kind: 'loot', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'loot', containerName: 'Iron Chest', lootTable: 'gold', keyId: 'crypt-key' }],
      },
      {
        id: 'lever-1', parentId: null, name: 'Vault Lever', kind: 'script', t: [10, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'actionLink', triggerFlag: 2, actionFlag: 2, axis: 1, duration: 1, magnitude: 2, lockLevel: 2 }],
      },
      {
        id: 'gate-1', parentId: null, name: 'Sanctum Gate', kind: 'exit', t: [20, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'portalLink', targetStageId: 'inner', portalKind: 'dungeon_door', lockKeyId: 'seal-key' }],
      },
    ]);

    const sim = new SimulationEngine();
    sim.evaluateProximity(doc, [0, 1.65, 1], false);
    expect(sim.nearestInteractable).toMatchObject({ nodeId: 'chest-1', locked: true });
    expect(sim.nearestInteractable?.prompt).toContain("Needs 'crypt-key'");
    expect(sim.snapshotHud(doc, false, false).promptLocked).toBe(true);
    expect(sim.interact(doc, 'chest-1')).toBe(false);
    expect(sim.activeMessage).toBe("Locked container (Iron Chest). Required key: 'crypt-key'.");

    sim.collectedKeys.add('crypt-key');
    sim.evaluateProximity(doc, [0, 1.65, 1], false);
    expect(sim.nearestInteractable).toMatchObject({ nodeId: 'chest-1', unlockable: true });
    expect(sim.nearestInteractable?.prompt).toBe("Unlock Iron Chest with 'crypt-key'");
    expect(sim.snapshotHud(doc, false, false).promptUnlockable).toBe(true);
    expect(sim.interact(doc, 'chest-1')).toBe(true);
    expect(sim.eventLog.some((e) => e.event === 'unlock' && e.nodeId === 'chest-1')).toBe(true);

    // Check lockLevel lever prompt & portal prompt
    sim.collectedKeys.clear();
    sim.evaluateProximity(doc, [10, 1.65, 1], false);
    expect(sim.nearestInteractable?.prompt).toContain('Lock Lv 2');
    expect(sim.nearestInteractable?.locked).toBe(true);
    sim.evaluateProximity(doc, [20, 1.65, 1], false);
    expect(sim.nearestInteractable?.prompt).toContain("Needs 'seal-key'");
    expect(sim.nearestInteractable?.locked).toBe(true);
  });

  it('triggers repeating traps with cooldown, ignores traps in fly mode, and decays damageFlash', () => {
    const doc = makeDocWithNodes([
      {
        id: 'trap-1', parentId: null, name: 'Spike Grate', kind: 'trigger', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'trigger', shape: 'box', halfExtents: [1.5, 1, 1.5], radius: 1.5, action: { kind: 'trap', magnitude: 15, duration: 2.0 } }],
      },
    ]);

    const sim = new SimulationEngine();
    // Fly mode does not damage the player.
    sim.step(0.1, doc, [0, 1.65, 0], true);
    expect(sim.playerHp).toBe(100);
    expect(sim.trapCooldowns.size).toBe(0);

    // Stepping into trap deals 15 damage and raises damageFlash.
    sim.step(0.1, doc, [0, 1.65, 0], false);
    expect(sim.playerHp).toBe(85);
    expect(sim.trapCooldowns.get('trap-1')).toBeCloseTo(2.0, 2);
    expect(sim.snapshotHud(doc, false, false).damageFlash).toBeGreaterThan(0.5);
    expect(sim.snapshotHud(doc, false, false).lastDamageSource).toBe('Spike Grate');

    // During cooldown, trap does not double-fire, and damageFlash decays to zero after 0.6s.
    for (let i = 0; i < 4; i++) sim.step(0.2, doc, [0, 1.65, 0], false);
    expect(sim.playerHp).toBe(85);
    expect(sim.snapshotHud(doc, false, false).damageFlash).toBe(0);

    // Once cooldown expires, repeating trap fires again.
    for (let i = 0; i < 8; i++) sim.step(0.2, doc, [0, 1.65, 0], false);
    expect(sim.playerHp).toBe(70);
  });
});
