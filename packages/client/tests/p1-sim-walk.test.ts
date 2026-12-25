// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, ProjectStore, type DocComponent, type DocNode, type Vec3 } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import { bindShellKeyboard } from '../src/studio/app/keyboardController.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import { click, makeShell } from './support/shellHarness.ts';

function node(id: string, t: Vec3, components: DocComponent[], kind: DocNode['kind'] = 'prim'): DocNode {
  return { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
}

describe('Walk Mode portals', () => {
  it('changes stage as soon as the player walks into a portal trigger', () => {
    const d = createBlankDungeonDocument({ title: 'T' });
    const nodes = [
      node('floor', [0, -0.3, 0], [{ kind: 'prim', shape: 'box', size: [60, 0.3, 60], textureArchive: 74, textureRecord: 2 }]),
      node('gate', [20, 0, 0], [{ kind: 'portalLink', targetStageId: 'stage-b', portalKind: 'gate' }], 'exit'),
      node('plate', [3, 0, 0], [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'portal', targetNodeId: 'gate' } }], 'trigger'),
    ];
    d.nodes = Object.fromEntries(nodes.map((n) => [n.id, n]));
    d.rootOrder = nodes.map((n) => n.id);
    d.children = Object.fromEntries(nodes.map((n) => [n.id, []]));
    const store = new ProjectStore(d);
    const walk = new WalkPlaytestRuntime();
    const camera = { walkPos: [0, 1.65, 0] as Vec3, walkYaw: 0, walkPitch: 0 };
    const spatial = SpatialWorld.fromDocument(store.activeDoc);
    const onPortalTraverse = vi.fn(() => true);
    bindShellKeyboard({
      store, renderer: { walkMode: true, walkRuntime: walk, camera, spatialWorld: spatial, render: vi.fn() }, onPortalTraverse, renderWalkHud: vi.fn(),
    } as never);
    walk.heldKeys.add('KeyW');
    for (let i = 0; i < 20; i++) walk.step(0.05, spatial, store.activeDoc, camera as never);
    expect(onPortalTraverse).toHaveBeenCalledTimes(1);
    expect(onPortalTraverse.mock.calls[0]).toMatchObject([{ sourceNodeId: 'plate', targetStageId: 'stage-b' }]);
  });
});

describe('Walk Mode shell actions', () => {
  it('keeps the chosen stage when a stage is switched or created while walking', async () => {
    const shell = await makeShell();
    const first = shell.store.currentStageId;
    const second = shell.createNewStage('outdoor_parcel').id;
    shell.switchStage(first);
    shell.toggleWalkMode();
    shell.switchStage(second);
    expect(shell.renderer.walkMode).toBe(false);
    expect(shell.store.currentStageId).toBe(second);
    shell.toggleWalkMode();
    const third = shell.createNewStage('dungeon').id;
    expect(shell.renderer.walkMode).toBe(false);
    expect(shell.store.currentStageId).toBe(third);
    shell.toggleWalkMode();
    shell.deleteStage(third);
    expect(shell.renderer.walkMode).toBe(false);
  });

  it('resets the simulation from a HUD that a shortcut redrew', async () => {
    const shell = await makeShell();
    shell.toggleWalkMode();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyN', key: 'n' }));
    const errors: unknown[] = [];
    window.addEventListener('error', (e) => errors.push(e.error));
    const reset = vi.spyOn(shell, 'resetWalkSimulation');
    click('walk-sim-reset-btn');
    expect(errors).toEqual([]);
    expect(reset).toHaveBeenCalled();
  });
});
