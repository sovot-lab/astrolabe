// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import * as gpu from '../src/studio/render/gpuResources.ts';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const encounter = { kind: 'encounter', enemyId: 7, enemyName: 'Orc', count: 1, levelTier: 1, patrolPathId: 'route' };
const spawnRule = (targetNodeId: string) => ({ kind: 'scriptRule', triggerEvent: 'onEnter', actions: [{ type: 'spawn', targetNodeId }] });

describe('walk mode encounters waiting for a spawn action', () => {
  it('hides the encounter and stops its patrol until it spawns, and never hides other targets', () => {
    const doc = testDoc([
      testNode('floor', 'prim', [0, -0.5, 0], [boxPrim([20, 1, 20])]),
      testNode('orc', 'encounter', [0, 0, 3], [encounter]),
      testNode('statue', 'flat', [2, 0, 3], [{ kind: 'flat', archive: 97, record: 0 }]),
      testNode('route', 'waypoint', [0, 0, 0], [{ kind: 'waypointPath', points: [[0, 0, 3], [4, 0, 3]], loop: true, speed: 1 }]),
      testNode('rule', 'script', [50, 0, 50], [spawnRule('orc')]),
      testNode('rule2', 'script', [50, 0, 52], [spawnRule('statue')]),
    ]);
    const { vp } = makeGlViewport();
    vp.render(doc, null);
    vp.enterWalkMode(doc, null);
    const sim = vp.walkRuntime.sim;
    sim.spawnedNodeIds.clear();
    const pack = vi.spyOn(gpu, 'packBillboardInstances');
    const hidden = () => {
      pack.mockClear();
      vp.render(doc, null);
      return pack.mock.calls.at(-1)?.[2]?.hiddenIds ?? new Set<string>();
    };
    expect(hidden().has('orc')).toBe(true);
    expect(hidden().has('statue')).toBe(false);
    vp.walkRuntime.step(1 / 60, vp.spatialWorld, doc, vp.camera);
    expect(sim.nodeAnimOffsets.has('orc')).toBe(false);
    sim.spawnedNodeIds.add('orc');
    expect(hidden().has('orc')).toBe(false);
    vp.walkRuntime.step(1 / 60, vp.spatialWorld, doc, vp.camera);
    expect(sim.nodeAnimOffsets.has('orc')).toBe(true);
    pack.mockRestore();
    vp.exitWalkMode();
    vp.dispose();
  });
});
