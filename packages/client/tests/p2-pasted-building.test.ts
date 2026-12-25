// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { cloneClipboardIntoStage, serializeClipboardSubtrees, type ClassicBsa, type DocNode, type ProjectStore } from '@astrolabe/core';
import { harness, hasClassicBlocks, loadBlocksBsa } from './support/classicStageHarness.ts';

const nodesOf = (store: ProjectStore, stageId: string): DocNode[] => Object.values(store.snapshot.stages[stageId]!.nodes);
const building = (store: ProjectStore, index = 1): DocNode => Object.values(store.currentStage.nodes).find((n) => n.meta?.buildingIndex === index)!;
const doorTargets = (store: ProjectStore, stageId: string, buildingId: string): string[] =>
  nodesOf(store, stageId)
    .filter((n) => n.parentId === buildingId)
    .flatMap((n) => n.components.flatMap((c) => (c.kind === 'portalLink' ? [c.targetStageId] : [])));

describe.skipIf(!hasClassicBlocks)('interiors of pasted buildings', () => {
  const bsa = loadBlocksBsa;
  const openBlock = (blocks: ClassicBsa) => {
    const h = harness(blocks);
    h.controller.loadClassicRmbBlock('GRVEAM11.RMB');
    return { ...h, ext: h.store.currentStageId };
  };

  it('gives a pasted building its own interior and door', () => {
    const { store, controller, ext } = openBlock(bsa());
    const first = building(store);
    controller.openOrCreateBuildingInterior(first.id);
    const int1 = store.currentStageId;
    controller.switchStage(ext);
    const clip = serializeClipboardSubtrees(store.activeDoc, [first.id], ext);
    const town = controller.createNewStage('outdoor_parcel', 'Town 2').id;
    const [pasted] = cloneClipboardIntoStage(store, clip, { targetStageId: town, offset: [0, 0, 0] });
    expect(controller.openOrCreateBuildingInterior(pasted!)).toBe(true);
    const int2 = store.currentStageId;
    expect(int2).not.toBe(int1);
    expect(doorTargets(store, town, pasted!)).toEqual([int2]);
    expect(store.snapshot.stages[int2]!.interior?.parentStageId).toBe(town);
  });
});
