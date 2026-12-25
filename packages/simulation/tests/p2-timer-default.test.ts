import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

describe('onTimer rules', () => {
  it('runs a rule with no delay at once, as the companion mod does', () => {
    const doc = emptyDoc();
    addNode(doc, 'rule', [0, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onTimer', actions: [{ type: 'message', value: 'now' }] }]);
    const sim = new SimulationEngine();
    sim.step(0.1, doc);
    expect(sim.messages).toContain('now');
  });
});
