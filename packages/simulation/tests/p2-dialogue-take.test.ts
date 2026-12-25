import { describe, expect, it } from 'vitest';
import { SimulationEngine } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

describe('dialogue choices that take an item', () => {
  it('shows the choice as unavailable when the player lacks the item', () => {
    const doc = emptyDoc();
    addNode(doc, 'sage', [0, 0, 0], [{ kind: 'flat', textureArchive: 184, textureRecord: 0, npcProfile: { name: 'Sage', lines: [], dialogueNodes: [{ id: 'n', text: 'Pay?', choices: [{ label: 'Give', takeItem: { matchMode: 'exact', itemId: 'gem', count: 1, consume: true } }] }] } }]);
    const sim = new SimulationEngine();
    sim.interact(doc, 'sage');
    expect(sim.activeDialogue?.choices[0]).toMatchObject({ available: false, lockedReason: expect.stringContaining('Needs') });
  });
});
