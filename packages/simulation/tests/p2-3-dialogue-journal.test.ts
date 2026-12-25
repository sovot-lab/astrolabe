import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore, type DocNode } from '@astrolabe/core';
import { buildQuestJournalState, SimulationEngine } from '../src/index.ts';

function buildDialogueDoc() {
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'Sunken Shrine' }));
  const npc: DocNode = {
    id: 'npc-aldric',
    parentId: null,
    name: 'Brother Aldric',
    kind: 'flat',
    t: [0, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'flat',
        textureArchive: 184,
        textureRecord: 2,
        npcProfile: {
          name: 'Brother Aldric',
          lines: ['Carry the lantern well.'],
          dialogueNodes: [
            {
              id: 'root',
              text: 'The crypt seal holds. What brings you here?',
              choices: [
                { label: 'Hand over the Iron Blade', whenItem: { matchMode: 'exact', itemId: 'iron-blade', label: 'Iron Blade' }, takeItem: { matchMode: 'exact', itemId: 'iron-blade', consume: true }, grantKeyId: 'crypt-key', completeBeatId: 'beat-1', nextNodeId: 'blessed' },
                { label: 'Show the Crypt Key', whenKeyId: 'crypt-key', nextNodeId: 'blessed' },
                { label: 'Ask about the ward', grantItem: { matchMode: 'exact', itemId: 'torch-token', label: 'Torch Token' }, nextNodeId: 'ward' },
                { label: 'Leave' },
              ],
            },
            {
              id: 'blessed',
              text: 'May the lanterns guide you below.',
              choices: [{ label: 'Farewell', grantKeyId: 'vault-sigil' }],
            },
            {
              id: 'ward',
              text: 'Take this token. Bring me an Iron Blade for the key.',
              choices: [{ label: 'Back', nextNodeId: 'root' }],
            },
          ],
        },
      },
    ],
  };
  const beats: DocNode[] = [
    {
      id: 'beat-1',
      parentId: null,
      name: 'Beat 1',
      kind: 'scenario',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Speak to Aldric', text: 'Earn the crypt key.' }],
    },
    {
      id: 'beat-2',
      parentId: null,
      name: 'Beat 2',
      kind: 'scenario',
      t: [2, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'unlockGate', order: 2, title: 'Open Vault', text: 'Use the crypt key.', requiredKeyId: 'crypt-key' }],
    },
    {
      id: 'beat-3',
      parentId: null,
      name: 'Beat 3',
      kind: 'scenario',
      t: [4, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 3, title: 'Escape Shrine', text: 'Leave safely.' }],
    },
  ];
  store.transact('seed dialogue doc', (draft) => {
    for (const n of [npc, ...beats]) {
      draft.nodes[n.id] = n;
      draft.rootOrder.push(n.id);
      draft.children[n.id] = [];
    }
  });
  return store.activeDoc;
}

describe('P2.3 branching NPC dialogue trees and Quest Journal', () => {
  it('evaluates locked vs available choices, runs effects, advances nodes, and closes', () => {
    const doc = buildDialogueDoc();
    const sim = new SimulationEngine();

    expect(sim.interact(doc, 'npc-aldric')).toBe(true);
    expect(sim.activeDialogue?.nodeId).toBe('root');
    expect(sim.activeDialogue?.choices[0]?.available).toBe(false);
    expect(sim.activeDialogue?.choices[0]?.lockedReason).toContain('Iron Blade');
    expect(sim.activeDialogue?.choices[1]?.available).toBe(false);
    expect(sim.activeDialogue?.choices[2]?.available).toBe(true);

    // Locked option cannot be chosen.
    expect(sim.selectDialogueChoice(doc, 0)).toBe(false);
    expect(sim.activeDialogue?.nodeId).toBe('root');

    // Grant item and jump to 'ward', then back to 'root'.
    expect(sim.selectDialogueChoice(doc, 2)).toBe(true);
    expect(sim.inventory.some((i) => i.itemId === 'torch-token')).toBe(true);
    expect(sim.activeDialogue?.nodeId).toBe('ward');
    expect(sim.selectDialogueChoice(doc, 0)).toBe(true);
    expect(sim.activeDialogue?.nodeId).toBe('root');

    // Give the player the Iron Blade and re-open dialogue.
    sim.closeDialogue();
    sim.setInventory([{ uid: 'item-1', name: 'Iron Blade', itemId: 'iron-blade', itemGroup: 'Weapons', templateId: 120, material: 0, count: 1 }]);
    sim.interact(doc, 'npc-aldric');
    expect(sim.activeDialogue?.choices[0]?.available).toBe(true);

    expect(sim.selectDialogueChoice(doc, 0)).toBe(true);
    expect(sim.inventory.some((i) => i.itemId === 'iron-blade')).toBe(false);
    expect(sim.collectedKeys.has('crypt-key')).toBe(true);
    expect(sim.completedBeats.has('beat-1')).toBe(true);
    expect(sim.activeDialogue?.nodeId).toBe('blessed');

    // Farewell closes dialogue and grants final key.
    expect(sim.selectDialogueChoice(doc, 0)).toBe(true);
    expect(sim.activeDialogue).toBeNull();
    expect(sim.collectedKeys.has('vault-sigil')).toBe(true);
  });

  it('projects ordered scenario beats into active, completed, locked, and upcoming journal states', () => {
    const doc = buildDialogueDoc();
    const initial = buildQuestJournalState(doc, new Set(), new Set());
    expect(initial.totalCount).toBe(3);
    expect(initial.completedCount).toBe(0);
    expect(initial.activeObjective?.nodeId).toBe('beat-1');
    expect(initial.entries.map((e) => e.status)).toEqual(['active', 'locked', 'upcoming']);

    const afterKey = buildQuestJournalState(doc, new Set(['beat-1']), new Set(['crypt-key']));
    expect(afterKey.completedCount).toBe(1);
    expect(afterKey.activeObjective?.nodeId).toBe('beat-2');
    expect(afterKey.entries.map((e) => e.status)).toEqual(['completed', 'active', 'upcoming']);

    const sim = new SimulationEngine();
    const hud = sim.snapshotHud(doc, false, false);
    expect(hud.questJournal?.totalCount).toBe(3);
    expect(hud.activeDialogue).toBeNull();
  });
});
