import { describe, expect, it } from 'vitest';
import type { AstrolabeDocument, Vec3 } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';
import { boxPrim, testDoc, testNode } from './support/fakeGl.ts';

const slide = (axis: number, magnitude: number) => ({ kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis, duration: 20, magnitude });
const floorAt = (id: string, x: number, y: number, extra: unknown[] = []) =>
  testNode(id, 'prim', [x, y - 0.3, 0], [boxPrim([6, 0.3, 6]), ...extra] as never[]);

// Walking forward is +X at yaw 0.
function walk(doc: AstrolabeDocument, start: Vec3) {
  const rt = new WalkPlaytestRuntime();
  const spatial = SpatialWorld.fromDocument(doc);
  const cam = { walkPos: [...start] as Vec3, walkYaw: 0, walkPitch: 0 } as CameraState;
  const run = (sec: number) => { for (let i = 0; i < Math.round(sec * 20); i++) rt.step(0.05, spatial, doc, cam); };
  run(0.2);
  return { rt, cam, run, foot: () => cam.walkPos[1] - 1.65 };
}

describe('moved floors', () => {
  it('carries the player up and down on a lift', () => {
    const doc = testDoc([floorAt('pit', 0, -8), floorAt('lift', 0, 0, [slide(4, 120)])]);
    const up = walk(doc, [0, 1.65, 0]);
    up.rt.sim.interact(doc, 'lift');
    up.run(3);
    expect(up.foot()).toBeCloseTo(3, 2);

    const down = testDoc([floorAt('pit', 0, -8), floorAt('lift', 0, 0, [slide(3, 120)])]);
    const w = walk(down, [0, 1.65, 0]);
    w.rt.sim.interact(down, 'lift');
    w.run(0.5);
    expect(w.rt.player.grounded).toBe(true);
    w.run(3);
    expect(w.foot()).toBeCloseTo(-3, 2);
  });

  it('carries a rider along a sliding slab, as the game does with moving platforms', () => {
    const doc = testDoc([floorAt('pit', 0, -8), floorAt('hatch', 0, 0, [slide(1, 320)])]);
    const w = walk(doc, [0, 1.65, 0]);
    w.rt.sim.interact(doc, 'hatch');
    w.run(3);
    expect(w.cam.walkPos[0]).toBeCloseTo(8, 1);
    expect(w.foot()).toBeCloseTo(0, 2);
  });

  it('leaves no floor where a hatch used to be', () => {
    const doc = testDoc([floorAt('ledge', -6, 0), floorAt('pit', 0, -8), floorAt('hatch', 0, 0, [slide(1, 320)])]);
    const w = walk(doc, [-4, 1.65, 0]);
    w.rt.sim.interact(doc, 'hatch');
    w.run(2);
    w.rt.heldKeys.add('KeyW');
    w.run(0.8);
    w.rt.heldKeys.clear();
    w.run(2);
    expect(w.foot()).toBeCloseTo(-8, 1);
  });

  it('carries a rider around a turning floor the way the renderer draws the turn', () => {
    const turn = { kind: 'actionLink', triggerFlag: 2, actionFlag: 8, axis: 4, duration: 20, magnitude: 512 };
    const doc = testDoc([floorAt('pit', 0, -8), floorAt('disc', 0, 0, [turn])]);
    const w = walk(doc, [2, 1.65, 0]);
    w.rt.sim.interact(doc, 'disc');
    w.run(3);
    expect(w.cam.walkPos[0]).toBeCloseTo(0, 2);
    expect(w.cam.walkPos[2]).toBeCloseTo(-2, 2);
    expect(w.foot()).toBeCloseTo(0, 2);
  });
});
