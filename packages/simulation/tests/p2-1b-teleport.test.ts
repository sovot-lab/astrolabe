import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { SimulationEngine } from '../src/index.ts';

function makeTeleportDoc(triggerFlag: number, lockLevel = 0) {
  const doc = createBlankDungeonDocument({ title: 'Teleport Probe' });
  doc.nodes['warp-src'] = {
    id: 'warp-src',
    parentId: null,
    name: 'Rune Pad',
    kind: 'pin',
    t: [0, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'actionLink',
        triggerFlag,
        actionFlag: 0x0e,
        axis: 0,
        duration: 0,
        magnitude: 0,
        lockLevel,
        targetNodeId: 'warp-dst',
        label: 'Teleport',
      },
    ],
  };
  doc.nodes['warp-dst'] = {
    id: 'warp-dst',
    parentId: null,
    name: 'Sanctum Landing',
    kind: 'flat',
    t: [16, 3.2, 8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'flat', textureArchive: 199, textureRecord: 20 }],
  };
  doc.rootOrder.push('warp-src', 'warp-dst');
  return doc;
}

describe('P2.1b classic 0x0E intra-dungeon teleporting', () => {
  it('supports reusable direct-interact 0x0E teleports and respects lockLevel', () => {
    const doc = makeTeleportDoc(0x02, 2);
    const sim = new SimulationEngine();

    sim.evaluateProximity(doc, [0, 1.65, 1.0], false);
    expect(sim.nearestInteractable?.prompt).toBe('Locked: Sanctum Landing (Needs Key · Lock Lv 2)');
    expect(sim.nearestInteractable?.locked).toBe(true);
    expect(sim.interact(doc)).toBe(false);
    expect(sim.consumePendingTeleport()).toBeNull();

    sim.collectedKeys.add('iron-key');
    sim.evaluateProximity(doc, [0, 1.65, 1.0], false);
    expect(sim.nearestInteractable?.prompt).toBe("Unlock Sanctum Landing with 'iron-key'");
    expect(sim.nearestInteractable?.unlockable).toBe(true);
    expect(sim.interact(doc)).toBe(true);
    expect(sim.consumePendingTeleport()).toEqual({
      sourceNodeId: 'warp-src',
      targetNodeId: 'warp-dst',
      targetPos: [16, 3.2, 8],
      label: 'Sanctum Landing',
    });
    expect(sim.activatedNodeIds.has('warp-src')).toBe(false);
    expect(sim.eventLog.some((e) => e.event === 'teleport' && e.targetNodeId === 'warp-dst')).toBe(true);

    // Reusable on subsequent interactions without re-checking unlock.
    expect(sim.interact(doc)).toBe(true);
    expect(sim.consumePendingTeleport()?.targetNodeId).toBe('warp-dst');
  });

  it('auto-triggers collision 0x01 teleports with a cooldown guard', () => {
    const doc = makeTeleportDoc(0x01, 0);
    const sim = new SimulationEngine();

    sim.evaluateProximity(doc, [0.4, 1.65, 0.4], false);
    expect(sim.consumePendingTeleport()?.targetNodeId).toBe('warp-dst');

    // Immediate re-evaluation inside cooldown must not re-fire.
    sim.evaluateProximity(doc, [0.4, 1.65, 0.4], false);
    expect(sim.consumePendingTeleport()).toBeNull();

    // Advance past 0.8s cooldown and verify teleporter triggers again.
    for (let i = 0; i < 4; i++) sim.step(0.25, doc, [16, 4.85, 8], false);
    sim.evaluateProximity(doc, [0.4, 1.65, 0.4], false);
    expect(sim.consumePendingTeleport()?.targetNodeId).toBe('warp-dst');
  });
});
