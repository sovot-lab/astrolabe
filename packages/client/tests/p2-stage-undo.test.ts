// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { ClassicBsa, DocNode, ProjectStore } from '@astrolabe/core';
import { harness, hasClassicBlocks, loadBlocksBsa } from './support/classicStageHarness.ts';

const building = (store: ProjectStore, index = 1): DocNode => Object.values(store.currentStage.nodes).find((n) => n.meta?.buildingIndex === index)!;

describe.skipIf(!hasClassicBlocks)('undo after opening a classic stage', () => {
  const bsa = loadBlocksBsa;
  const openBlock = (blocks: ClassicBsa) => {
    const h = harness(blocks);
    h.controller.loadClassicRmbBlock('GRVEAM11.RMB');
    return { ...h, ext: h.store.currentStageId };
  };

  it('leaves a new interior intact after one undo and redo', () => {
    const { store, controller, ext } = openBlock(bsa());
    const b = building(store);
    controller.openOrCreateBuildingInterior(b.id);
    const interior = store.currentStageId;
    const full = Object.keys(store.currentStage.nodes).length;
    store.undo();
    expect(Object.keys(store.currentStage.nodes)).toHaveLength(full);
    store.redo();
    expect(Object.keys(store.currentStage.nodes)).toHaveLength(full);
    controller.switchStage(ext);
    controller.openOrCreateBuildingInterior(b.id);
    expect(store.currentStageId).toBe(interior);
    expect(Object.keys(store.currentStage.nodes)).toHaveLength(full);
  });

  it('leaves a new slotted exterior intact after one undo and redo', () => {
    const { store, controller } = harness(bsa());
    store.updateStageMetadata({ entranceBlock: 'GRVEAM11.RMB' });
    expect(controller.openSlottedExteriorStage()).toBe(true);
    const full = Object.keys(store.currentStage.nodes).length;
    expect(Object.values(store.currentStage.nodes).some((n) => n.components.some((c) => c.kind === 'portalLink'))).toBe(true);
    store.undo();
    expect(Object.keys(store.currentStage.nodes)).toHaveLength(full);
    store.redo();
    expect(Object.keys(store.currentStage.nodes)).toHaveLength(full);
  });
});
