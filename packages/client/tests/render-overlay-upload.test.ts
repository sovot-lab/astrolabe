// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@astrolabe/core';
import { makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const points: Vec3[] = [[0, 0, 0], [12, 0, 0], [12, 0, 12], [0, 0, 12]];
const doc = testDoc([testNode('p', 'waypoint', [0, 0, 0], [{ kind: 'waypointPath', points, loop: true, loopMode: 'loop', waitSec: 0, speed: 2 }])]);

function rigAt(timeSec: number) {
  const rig = makeGlViewport();
  // The 1px world grid has its own buffer and is not part of the overlay pass.
  rig.vp.readability.overlayFilters = { ...rig.vp.readability.overlayFilters, grid: false };
  rig.vp.overlayAnim.setTimeSecOverride(timeSec);
  rig.vp.render(doc, null);
  return rig;
}

describe('overlay buffer uploads', () => {
  it('uploads only the moving part on an idle frame and matches a fresh upload', () => {
    const live = rigAt(1);
    const full = live.state.uploadedBytes;
    live.state.uploadedBytes = 0;
    live.vp.render(doc, null);
    expect(live.state.uploadedBytes).toBe(0);
    live.vp.overlayAnim.setTimeSecOverride(1.1);
    expect(live.state.uploadedBytes).toBeGreaterThan(0);
    expect(live.state.uploadedBytes).toBeLessThan(full / 2);

    const fresh = rigAt(1.1);
    const liveBuffers = [...live.state.data.values()];
    const freshBuffers = [...fresh.state.data.values()];
    expect(liveBuffers).toHaveLength(freshBuffers.length);
    freshBuffers.forEach((want, i) => {
      // Past the drawn vertices the live buffer may keep stale values.
      let end = want.length;
      while (end > 0 && want[end - 1] === 0) end--;
      expect(Array.from(liveBuffers[i]!).slice(0, end), `buffer ${i}`).toEqual(Array.from(want).slice(0, end));
    });
    live.vp.dispose();
    fresh.vp.dispose();
  });
});
