// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const link = (actionFlag: number) => ({ kind: 'actionLink', triggerFlag: 1, lockLevel: 0, actionFlag, axis: 3, duration: 10, magnitude: 512, label: 'x' });

describe('walk mode action motion', () => {
  for (const [name, flag] of [['rotating', 0x08], ['sliding', 0x01]] as const) {
    it(`draws a ${name} door where the simulation has moved it`, () => {
      const doc = testDoc([
        testNode('floor', 'prim', [0, -0.5, 0], [boxPrim([20, 1, 20])]),
        testNode('door', 'prim', [0, 0, 3], [boxPrim(), link(flag)]),
      ]);
      const { vp, state } = makeGlViewport();
      vp.render(doc, null);
      vp.enterWalkMode(doc, null);
      vp.camera.walkPos = [0, 1.65, 1.6];
      vp.walkRuntime.evaluateTriggersAndInteractables(doc, vp.camera.walkPos);
      expect(vp.walkRuntime.interact(doc)).toBe(true);
      for (let i = 0; i < 90; i++) vp.walkRuntime.step(1 / 60, vp.spatialWorld, doc, vp.camera);
      state.draws.length = 0;
      vp.render(doc, null);
      const moved = state.draws.filter((d) => {
        const rot = d.uniforms['uNodeRot'] as number[] | undefined;
        const off = d.uniforms['uNodeOffset'] as number[] | undefined;
        if (d.kind !== 'elements' || !rot || !off) return false;
        return rot.some((v, i) => Math.abs(v - IDENTITY[i]!) > 0.1) || off.some((v) => Math.abs(v) > 0.1);
      });
      expect(moved.length).toBeGreaterThan(0);
      vp.exitWalkMode();
      vp.dispose();
    });
  }
});
