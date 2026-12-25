import { describe, expect, it } from 'vitest';
import type { AstrolabeDocument } from '@astrolabe/core';
import { SimulationEngine } from '../src/index.ts';
import { addNode, emptyDoc } from './support/simDoc.ts';

function stage(extraBeat?: string): AstrolabeDocument {
  const doc = emptyDoc();
  addNode(doc, 'mp-beat-1', [9, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'entryMessage', order: 1, title: 'One', text: '' }]);
  addNode(doc, 'mp-beat-2', [9, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 2, title: 'Two', text: '', targetNodeId: 'nowhere' }]);
  if (extraBeat) addNode(doc, extraBeat, [9, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 3, title: 'Three', text: '', targetNodeId: 'nowhere' }]);
  return doc;
}

const completed = (sim: SimulationEngine, doc: AstrolabeDocument) => sim.snapshotHud(doc, false, true).questJournal!.completedCount;

describe('beats on stages with equal node ids', () => {
  it('keeps a completed beat on its own stage', () => {
    const sim = new SimulationEngine();
    sim.enterStage('a');
    sim.step(0.1, stage());
    expect(completed(sim, stage())).toBe(1);
    sim.resetForStageSwitch('b');
    const untouched = stage();
    expect(completed(sim, untouched)).toBe(0);
    expect(sim.snapshotHud(untouched, false, true).completedBeats).toEqual([]);
    expect([...sim.completedBeats]).toEqual(['mp-beat-1']);
  });

  it('still shows a beat completed for a node id that only another stage has', () => {
    const rules = emptyDoc();
    addNode(rules, 'rule', [0, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onTimer', actions: [{ type: 'completeBeat', targetNodeId: 'far-beat' }] }]);
    const sim = new SimulationEngine();
    sim.enterStage('a');
    for (let i = 0; i < 30; i++) sim.step(0.1, rules);
    sim.resetForStageSwitch('b');
    expect(completed(sim, stage('far-beat'))).toBe(1);
  });
});
