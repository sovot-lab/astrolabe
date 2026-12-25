import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

describe('portal triggers', () => {
  it('passes a key-locked portal that a script has unlocked', () => {
    const doc = emptyDoc();
    addNode(doc, 'gate', [20, 0, 0], [{ kind: 'portalLink', targetStageId: 'b', portalKind: 'gate', lockKeyId: 'k' }]);
    addNode(doc, 'plate', [0, 0, 0], [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'portal', targetNodeId: 'gate' } }]);
    const sim = new SimulationEngine();
    sim.unlockedNodeIds.add('gate');
    sim.evaluateProximity(doc, [0, 1.65, 0]);
    expect(sim.consumePendingPortal()?.targetStageId).toBe('b');
  });
});
