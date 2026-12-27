import { describe, expect, it } from 'vitest';
import {
  AUTHORING_SCHEMA_VERSION,
  sanitizeDocument,
  type AstrolabeDocument,
} from '@astrolabe/core';
import { buildQuestJournalState, SimulationEngine } from '../src/index.ts';

function baseDoc(): AstrolabeDocument {
  return {
    schema: AUTHORING_SCHEMA_VERSION,
    id: 'quest-primitives-test',
    title: 'Quest Primitives Sandbox',
    author: 'Astrolabe',
    description: 'Reusable quest primitives test.',
    assetMode: 'fallback',
    stage: {
      name: 'Sandbox',
      regionIndex: 17,
      locationType: 3,
      dungeonType: 0,
      worldClimate: 231,
      pixelX: 100,
      pixelY: 100,
      discovered: true,
      entranceBlock: 'SAND0000.RMB',
      idRange: 0,
      dungeonNumber: 1,
    },
    nodes: {
      spawn: {
        id: 'spawn', parentId: null, name: 'Start', kind: 'spawn', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'spawn', tag: 'start', isStarting: true }],
      },
      guard: {
        id: 'guard', parentId: null, name: 'Cellar Guard', kind: 'encounter', t: [4, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'encounter', enemyId: 140, enemyName: 'Assassin', displayName: 'Guard', count: 1, levelTier: 1, hp: 20, dropsKeyId: 'cellar-pass' }],
      },
      'npc-guard': {
        id: 'npc-guard', parentId: null, name: 'Gatekeeper', kind: 'flat', t: [1, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{
          kind: 'flat', textureArchive: 182, textureRecord: 1,
          npcProfile: {
            name: 'Gatekeeper',
            lines: ['Pay or fight.'],
            dialogueNodes: [{
              id: 'root',
              text: 'State your business.',
              choices: [
                { label: 'Bribe 25g', unlessBeatId: 'beat-bribed', takeGold: 25, grantKeyId: 'cellar-pass', completeBeatId: 'beat-bribed' },
                { label: 'Challenge', unlessBeatId: 'beat-bribed', spawnNodeId: 'guard' },
                {
                  label: 'Turn in herbs',
                  whenItems: [
                    { matchMode: 'exact', itemId: 'herb-a', label: 'Herb A', count: 1, consume: true },
                    { matchMode: 'exact', itemId: 'herb-b', label: 'Herb B', count: 1, consume: true },
                  ],
                  takeItems: [
                    { matchMode: 'exact', itemId: 'herb-a', label: 'Herb A', count: 1, consume: true },
                    { matchMode: 'exact', itemId: 'herb-b', label: 'Herb B', count: 1, consume: true },
                  ],
                  grantGold: 50,
                  completeBeatId: 'beat-herbs',
                },
              ],
            }],
          },
        }],
      },
      'herb-pickup-a': {
        id: 'herb-pickup-a', parentId: null, name: 'Herb A', kind: 'loot', t: [2, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{
          kind: 'loot', containerName: 'Herb A', lootTable: 'artifact', grantsGold: 10,
          grantsItem: { matchMode: 'exact', itemId: 'herb-a', label: 'Herb A', count: 1, consume: true },
        }],
      },
      'herb-pickup-b': {
        id: 'herb-pickup-b', parentId: null, name: 'Herb B', kind: 'loot', t: [2, 0, 1], r: [0, 0, 0], s: [1, 1, 1],
        components: [{
          kind: 'loot', containerName: 'Herb B', lootTable: 'artifact',
          grantsItem: { matchMode: 'exact', itemId: 'herb-b', label: 'Herb B', count: 1, consume: true },
        }],
      },
      'secret-wall': {
        id: 'secret-wall', parentId: null, name: 'Sliding Wall', kind: 'prim', t: [6, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        meta: { door: true, switchOnly: true },
        components: [
          { kind: 'prim', shape: 'box', size: [1, 2.5, 0.2], textureArchive: 120, textureRecord: 0 },
          { kind: 'actionLink', triggerFlag: 6, actionFlag: 0x01, axis: 4, duration: 10, magnitude: 100 },
        ],
      },
      'wall-switch': {
        id: 'wall-switch', parentId: null, name: 'Loose Torch', kind: 'flat', t: [5, 1.5, 0], r: [0, 0, 0], s: [1, 1, 1],
        meta: { switchLabel: 'Pull Loose Torch' },
        components: [{ kind: 'flat', textureArchive: 210, textureRecord: 16 }],
      },
      'rule-switch': {
        id: 'rule-switch', parentId: null, name: 'Switch Rule', kind: 'script', t: [5, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{
          kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'wall-switch',
          actions: [{ type: 'activate', targetNodeId: 'secret-wall' }],
        }],
      },
      'trap-switch': {
        id: 'trap-switch', parentId: null, name: 'Trap Switch', kind: 'flat', t: [8, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'flat', textureArchive: 210, textureRecord: 19 }],
      },
      'rule-disarm': {
        id: 'rule-disarm', parentId: null, name: 'Disarm Rule', kind: 'script', t: [8, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'trap-switch', actions: [{ type: 'message', value: 'Disarmed.' }] }],
      },
      'trap-zone': {
        id: 'trap-zone', parentId: null, name: 'Dart Corridor', kind: 'trigger', t: [10, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{
          kind: 'trigger', shape: 'box', halfExtents: [1.5, 2, 1.5], radius: 2,
          action: { kind: 'trap', magnitude: 15, duration: 1.5, targetNodeId: 'trap-switch', message: 'Darts hit you!' },
        }],
      },
      'beat-1': {
        id: 'beat-bribed', parentId: null, name: 'Bribe Beat', kind: 'scenario', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Bribe the Gatekeeper', text: 'Pay 25g.', questId: 'q-gate', questTitle: 'Cellar Access' }],
      },
      'beat-2': {
        id: 'beat-herbs', parentId: null, name: 'Herbs Beat', kind: 'scenario', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 2, title: 'Bring Two Herbs', text: 'Find Herb A and B.', questId: 'q-herbs', questTitle: 'Herbal Remedy' }],
      },
    },
    rootOrder: ['spawn', 'guard', 'npc-guard', 'herb-pickup-a', 'herb-pickup-b', 'secret-wall', 'wall-switch', 'rule-switch', 'trap-switch', 'rule-disarm', 'trap-zone', 'beat-1', 'beat-2'],
    children: {},
    assets: {},
  };
}

describe('reusable quest primitives', () => {
  it('supports takeGold, unlessBeatId, whenItems/takeItems, loot grantsItem/grantsGold, and grouped journal', () => {
    const doc = sanitizeDocument(baseDoc());
    const sim = new SimulationEngine();
    sim.addGold(30);
    sim.interact(doc, 'npc-guard');
    expect(sim.activeDialogue?.choices[0]?.available).toBe(true);
    expect(sim.activeDialogue?.choices[2]?.available).toBe(false);

    expect(sim.selectDialogueChoice(doc, 0)).toBe(true);
    expect(sim.playerGold).toBe(5);
    expect(sim.collectedKeys.has('cellar-pass')).toBe(true);

    sim.interact(doc, 'npc-guard');
    expect(sim.activeDialogue?.choices[0]?.available).toBe(false);
    expect(sim.activeDialogue?.choices[0]?.lockedReason).toBe('Already completed');

    expect(sim.interact(doc, 'herb-pickup-a')).toBe(true);
    expect(sim.playerGold).toBe(15);
    expect(sim.interact(doc, 'herb-pickup-b')).toBe(true);
    sim.interact(doc, 'npc-guard');
    expect(sim.activeDialogue?.choices[2]?.available).toBe(true);
    expect(sim.selectDialogueChoice(doc, 2)).toBe(true);
    expect(sim.playerGold).toBe(65);
    expect(sim.inventory).toHaveLength(0);

    const journal = buildQuestJournalState(doc, sim.beatsFor(doc), sim.collectedKeys);
    expect(journal.quests).toHaveLength(2);
    expect(journal.completedCount).toBe(2);
    expect(journal.quests.every((q) => q.status === 'completed')).toBe(true);
  });

  it('supports dialogue spawnNodeId, switch-activated sliding walls, and disarmable repeating traps', () => {
    const doc = sanitizeDocument(baseDoc());
    const sim = new SimulationEngine();
    sim.interact(doc, 'npc-guard');
    expect(sim.selectDialogueChoice(doc, 1)).toBe(true);
    expect(sim.spawnedNodeIds.has('guard')).toBe(true);

    sim.evaluateProximity(doc, [6, 1.65, 0], false);
    expect(sim.nearestInteractable?.nodeId).not.toBe('secret-wall');
    expect(sim.interact(doc, 'secret-wall')).toBe(false);
    expect(sim.activatedNodeIds.has('secret-wall')).toBe(false);

    sim.evaluateProximity(doc, [5, 1.65, 0], false);
    expect(sim.nearestInteractable?.prompt).toBe('Pull Loose Torch');
    expect(sim.interact(doc)).toBe(true);
    expect(sim.activatedNodeIds.has('secret-wall')).toBe(true);

    sim.step(0.1, doc, [10, 1.65, 0], false);
    const hpAfterTrap = sim.playerHp;
    expect(hpAfterTrap).toBeLessThan(100);

    expect(sim.interact(doc, 'trap-switch')).toBe(true);
    sim.step(2.0, doc, [10, 1.65, 0], false);
    expect(sim.playerHp).toBe(hpAfterTrap);
  });
});
