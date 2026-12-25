// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { ClassicBsa, DocNode, ProjectStore } from '@astrolabe/core';
import { appendClassicRmbBlockToStage } from '@astrolabe/spatial';
import { harness, hasClassicBlocks, loadBlocksBsa } from './support/classicStageHarness.ts';

const nodesOf = (store: ProjectStore, stageId: string): DocNode[] => Object.values(store.snapshot.stages[stageId]!.nodes);
const building = (store: ProjectStore, index = 1): DocNode => Object.values(store.currentStage.nodes).find((n) => n.meta?.buildingIndex === index)!;
const doorTargets = (store: ProjectStore, stageId: string, buildingId: string): string[] =>
  nodesOf(store, stageId)
    .filter((n) => n.parentId === buildingId)
    .flatMap((n) => n.components.flatMap((c) => (c.kind === 'portalLink' ? [c.targetStageId] : [])));

describe.skipIf(!hasClassicBlocks)('interiors of repeated blocks', () => {
  const bsa = loadBlocksBsa;
  const openBlock = (blocks: ClassicBsa) => {
    const h = harness(blocks);
    h.controller.loadClassicRmbBlock('GRVEAM11.RMB');
    return { ...h, ext: h.store.currentStageId };
  };

  it('opens a separate interior for each copy of a repeated block', () => {
    const blocks = bsa();
    const { store, controller, ext } = openBlock(blocks);
    store.transactStage('append', (draft) => {
      appendClassicRmbBlockToStage(draft, blocks, 'GRVEAM11.RMB', 1, 0, (p) => store.allocId(p));
    });
    const [a, b] = Object.values(store.currentStage.nodes).filter((n) => n.meta?.buildingIndex === 1);
    controller.openOrCreateBuildingInterior(a!.id);
    const intA = store.currentStageId;
    controller.switchStage(ext);
    controller.openOrCreateBuildingInterior(b!.id);
    const intB = store.currentStageId;
    expect(intB).not.toBe(intA);
    expect(doorTargets(store, ext, b!.id)).toEqual([intB]);
    controller.switchStage(ext);
    controller.openOrCreateBuildingInterior(a!.id);
    expect(store.currentStageId).toBe(intA);
  });

  it('keeps using an interior saved with the earlier exit tag', () => {
    const { store, controller, ext } = openBlock(bsa());
    const b = building(store);
    controller.openOrCreateBuildingInterior(b.id);
    const interior = store.currentStageId;
    const old = 'building-exit-grveam11-1';
    for (const stageId of [ext, interior]) {
      store.transactStage('old tags', (draft) => {
        for (const n of Object.values(draft.nodes)) {
          for (const c of n.components) {
            if (c.kind === 'spawn' && c.tag.startsWith('building-exit-')) c.tag = old;
            if (c.kind === 'portalLink' && c.targetSpawnTag?.startsWith('building-exit-')) c.targetSpawnTag = old;
          }
        }
      }, { stageId });
    }
    const count = store.snapshot.stageOrder.length;
    controller.switchStage(ext);
    controller.openOrCreateBuildingInterior(b.id);
    expect(store.currentStageId).toBe(interior);
    expect(store.snapshot.stageOrder).toHaveLength(count);
  });
});
