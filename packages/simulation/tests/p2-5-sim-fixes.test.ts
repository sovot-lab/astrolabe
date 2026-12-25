import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import {
  applyDialogueChoice,
  buildActiveDialogueState,
  computeActionPreviewPose,
  computeActionTargetOffset,
  SimulationEngine,
  validatePlayability,
} from '../src/index.ts';

describe('P2.5 simulation pre-release regression checks', () => {
  it('aligns action target offset with preview pose, validates dialogue grantKeyId, and guards takeItem and locked portals', () => {
    const al = { kind: 'actionLink' as const, triggerFlag: 1, actionFlag: 0x01, axis: 3, duration: 20, magnitude: 96 };
    expect(computeActionTargetOffset(al)).toEqual(computeActionPreviewPose(al, 1).offset);

    const dlgDoc = createBlankDungeonDocument({ title: 'Dlg' });
    dlgDoc.nodes['npc'] = {
      id: 'npc', parentId: null, name: 'Sage', kind: 'flat', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{
        kind: 'flat', textureArchive: 184, textureRecord: 0,
        npcProfile: {
          name: 'Sage', lines: ['Hi'],
          dialogueNodes: [{
            id: 'n1', text: 'Pay?',
            choices: [{ label: 'Give', nextNodeId: '   ', takeItem: { matchMode: 'exact', itemId: 'gem', count: 1, consume: true }, grantKeyId: 'sage-key' }],
          }],
        },
      }],
    };
    dlgDoc.nodes['beat'] = {
      id: 'beat', parentId: null, name: 'Beat', kind: 'scenario', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Use key', text: 'Go.', requiredKeyId: 'sage-key' }],
    };
    dlgDoc.rootOrder.push('npc', 'beat');

    const report = validatePlayability(dlgDoc);
    expect(report.issues.some((m) => m.includes('sage-key'))).toBe(false);

    const npcFlat = dlgDoc.nodes.npc!.components[0]!;
    const activeDlg = npcFlat.kind === 'flat' ? buildActiveDialogueState('npc', npcFlat.npcProfile!, undefined, { collectedKeys: new Set(), completedBeats: new Set(), inventory: [] }) : null;
    expect(activeDlg?.choices[0]?.endsConversation).toBe(true);
    const ctx = { elapsedSec: 0, collectedKeys: new Set<string>(), beatsFor: () => new Set<string>(), completeBeat: () => {}, inventory: [], eventLog: [], messages: [], activeDialogue: activeDlg, setMessage: () => {} };
    expect(applyDialogueChoice(dlgDoc, ctx, 0)).toBe(false);
    expect(ctx.collectedKeys.size).toBe(0);

    const portalDoc = createBlankDungeonDocument({ title: 'Locked Portal' });
    portalDoc.nodes['p'] = {
      id: 'p', parentId: null, name: 'Gate', kind: 'portal', t: [5, 0, 5], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'portalLink', targetStageId: 'stage-2', portalKind: 'dungeon_door', lockKeyId: 'gate-k' }],
    };
    portalDoc.nodes['tr'] = {
      id: 'tr', parentId: null, name: 'Trip', kind: 'trigger', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'portal', targetNodeId: 'p' } }],
    };
    portalDoc.rootOrder.push('p', 'tr');
    const sim = new SimulationEngine();
    sim.evaluateProximity(portalDoc, [0, 1.65, 0]);
    expect(sim.consumePendingPortal()).toBeNull();
  });

  it('stops repeating traps at 0 HP and skips cooldown traps in simulateTrigger', () => {
    const doc = createBlankDungeonDocument({ title: 'Trap Test' });
    doc.nodes['trap'] = {
      id: 'trap', parentId: null, name: 'Spike', kind: 'trigger', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'trap', duration: 5, magnitude: 1000 } }],
    };
    doc.nodes['msg'] = {
      id: 'msg', parentId: null, name: 'Note', kind: 'trigger', t: [1, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'message', message: 'Hi' } }],
    };
    doc.rootOrder.push('trap', 'msg');

    const sim = new SimulationEngine();
    const first = sim.simulateTrigger(doc, 'trap');
    expect(first.ok).toBe(true);
    expect(sim.playerHp).toBe(0);
    const second = sim.simulateTrigger(doc, undefined, [0, 0, 0]);
    expect(second.nodeId).toBe('msg');
    sim.evaluateProximity(doc, [0, 1.65, 0]);
    expect(sim.eventLog.filter((e) => e.event === 'damage').length).toBe(1);
  });
});
