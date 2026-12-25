import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore, viewStage } from '../src/index.ts';

describe('stage lookups by inherited object names', () => {
  it('delete nothing and add no revision', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.createStage({ name: 'Yard', kind: 'outdoor_parcel' });
    const version = store.version;
    for (const name of ['constructor', 'toString', '__proto__']) expect(store.deleteStage(name), name).toBe(false);
    expect(store.version).toBe(version);
  });

  it('install a synced stage with such a name as a new stage', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const stage = { ...structuredClone(store.currentStage), id: 'constructor' };
    expect(store.applyStageSync(stage, 'Sync')).toBe(true);
    expect(store.snapshot.stageOrder).toContain('constructor');
  });

  it('fall back to the entry stage in viewStage', () => {
    const project = new ProjectStore(createTwoRoomCryptFixture()).snapshot;
    const entry = project.stages[project.entryStageId]!;
    for (const name of ['constructor', 'toString', '__proto__']) {
      expect(viewStage(project, name).nodes, name).toBe(entry.nodes);
    }
  });
});
