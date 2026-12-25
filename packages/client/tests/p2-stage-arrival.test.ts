// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, ProjectStore, viewStage, type DocComponent, type DocNode, type Vec3 } from '@astrolabe/core';
import { SimulationEngine } from '@astrolabe/simulation';
import { SpatialWorld } from '@astrolabe/spatial';
import { StageController } from '../src/studio/app/stageController.ts';
import { makeShell } from './support/shellHarness.ts';

const node = (id: string, kind: DocNode['kind'], t: Vec3, components: DocComponent[]): DocNode =>
  ({ id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components });

function twoStages(...inB: DocNode[]) {
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'Stages' }));
  const entry = store.currentStageId;
  const b = store.createStage({ name: 'B', kind: 'dungeon', switchTo: false });
  store.transactStage('seed', (draft) => {
    for (const n of inB) {
      draft.nodes[n.id] = n;
      draft.rootOrder.push(n.id);
      draft.children[n.id] = [];
    }
  }, { stageId: b.id });
  return { store, entry, b };
}

describe('arriving through a portal with an unmatched spawn tag', () => {
  it('uses the starting spawn, not the first one listed', () => {
    const { store, b } = twoStages(
      node('side', 'spawn', [5, 0, 0], [{ kind: 'spawn', tag: 'side', isStarting: false }]),
      node('main', 'spawn', [40, 0, 0], [{ kind: 'spawn', tag: 'main', isStarting: true }]),
    );
    const camera = { walkPos: [0, 0, 0] as Vec3 };
    const spatialWorld = SpatialWorld.fromDocument(viewStage(store.snapshot, b.id));
    const host = { store, showToast: vi.fn(), syncUi: vi.fn(), renderer: { camera, spatialWorld, render: vi.fn(), walkRuntime: { sim: new SimulationEngine(), setMessage: vi.fn() } } };
    const controller = Object.assign(Object.create(StageController.prototype), { host, commitActiveStageView: vi.fn() }) as StageController;
    controller.traversePortalInWalkMode({ sourceNodeId: 'p', targetStageId: b.id, targetSpawnTag: 'entry', portalKind: 'gate' });
    expect(camera.walkPos[0]).toBe(40);
  });
});

describe('agent panel audit', () => {
  it('counts keys that another stage grants', async () => {
    const shell = await makeShell();
    const store = shell.store;
    const entry = store.currentStageId;
    const b = store.createStage({ name: 'B', kind: 'dungeon', switchTo: true });
    store.addNode(node('key', 'loot', [0, 0, 0], [{ kind: 'loot', containerName: 'K', lootTable: 'key', grantsKeyId: 'from-b' }]));
    expect(b.id).not.toBe(entry);
    store.switchStage(entry);
    store.addNode(node('chest', 'loot', [0, 0, 0], [{ kind: 'loot', containerName: 'C', lootTable: 'key', keyId: 'from-b' }]));
    expect(shell.runInlineAudit()).not.toContain('from-b');
  });
});
