import { describe, expect, it } from 'vitest';
import type { AstrolabeDocument, DocComponent, Vec3 } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';
import { boxPrim, testDoc, testNode } from './support/fakeGl.ts';

const loot = { kind: 'loot', containerName: 'Altar', lootTable: 'key' };
const mechanism = { kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis: 4, duration: 10, magnitude: 40 };

function scene(extra: unknown[], target: unknown[] = []): AstrolabeDocument {
  return testDoc([
    testNode('floor', 'prim', [0, -0.3, 0], [boxPrim([60, 0.3, 60])]),
    testNode('pillar', 'prim', [4, 0, 0], [boxPrim([1, 3, 6]), ...(extra as DocComponent[])]),
    testNode('gate', 'prim', [30, 0, 0], [boxPrim([1, 3, 6]), ...(target as DocComponent[])]),
  ]);
}

function walkAfterUse(doc: AstrolabeDocument, settleSec = 2): number {
  const rt = new WalkPlaytestRuntime();
  const spatial = SpatialWorld.fromDocument(doc);
  const cam = { walkPos: [2, 1.65, 0] as Vec3, walkYaw: 0, walkPitch: 0 } as CameraState;
  const run = (sec: number) => { for (let i = 0; i < sec * 20; i++) rt.step(0.05, spatial, doc, cam); };
  run(0.5);
  expect(rt.interact(doc)).toBe(true);
  run(settleSec);
  rt.heldKeys.add('KeyW');
  run(1);
  return cam.walkPos[0];
}

describe('walk collision after using a node', () => {
  it('keeps a searched container solid', () => {
    expect(walkAfterUse(scene([loot]))).toBeLessThan(3.5);
  });

  it('keeps a pulled mechanism solid while it dips', () => {
    expect(walkAfterUse(scene([{ ...mechanism, targetNodeId: 'gate' }]))).toBeLessThan(3.5);
  });

  it('lets the player through a mechanism that moved itself away', () => {
    expect(walkAfterUse(scene([{ ...mechanism, magnitude: 160 }]))).toBeGreaterThan(5);
  });
});
