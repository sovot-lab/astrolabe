import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '../src/index.ts';

function withRedo() {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  store.updateNode('room-b-guardian', { name: 'Renamed' });
  store.undo();
  return store;
}

describe('an edit that changes nothing', () => {
  const edits: Array<[string, (s: ProjectStore) => void]> = [
    ['a node patch', (s) => s.updateNode('room-b-guardian', { name: s.activeDoc.nodes['room-b-guardian']!.name })],
    ['a stage transaction', (s) => s.transactStage('Set environment', (d) => void (d.environment = structuredClone(d.environment)))],
    ['a document transaction', (s) => s.transact('Set title', (d) => void (d.title = `${d.title}`))],
  ];
  for (const [name, edit] of edits) {
    it(`adds no undo step and keeps redo: ${name}`, () => {
      const store = withRedo();
      edit(store);
      expect(store.canUndo()).toBe(false);
      expect(store.canRedo()).toBe(true);
    });
  }

  it('still records an edit that changes one stage field or one project field', () => {
    const store = withRedo();
    store.transactStage('Set time', (d) => void (d.environment.atmosphere.timeOfDayHours = 3));
    store.transact('Set title', (d) => void (d.title = 'New title'));
    expect(store.getHistoryEntries().map((e) => e.label)).toEqual(['Set time', 'Set title']);
  });
});
