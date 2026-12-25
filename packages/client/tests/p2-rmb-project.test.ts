// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { harness, hasClassicBlocks, loadBlocksBsa } from './support/classicStageHarness.ts';

describe.skipIf(!hasClassicBlocks)('opening a classic RMB block', () => {
  const bsa = loadBlocksBsa;

  it('starts a classic RMB project without the previous project details', () => {
    const { store, controller } = harness(bsa());
    store.setProjectMeta({ author: 'Earlier Author', description: 'Earlier description', authoringMode: 'dungeonOnly' });
    controller.loadClassicRmbBlock('GRVEAM11.RMB');
    expect(store.snapshot.author).not.toBe('Earlier Author');
    expect(store.snapshot.description).toBe('');
    expect(store.snapshot.authoringMode).toBe('dungeonAndScenario');
  });
});
