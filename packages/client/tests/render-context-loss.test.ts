// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const doc = () => testDoc([
  testNode('floor', 'prim', [0, -1, 0], [boxPrim([20, 1, 20])]),
  testNode('npc', 'flat', [2, 0, 0], [{ kind: 'flat', textureArchive: 210, textureRecord: 1 }]),
  testNode('path', 'waypoint', [0, 0, 0], [{ kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: false, loopMode: 'once', waitSec: 0, speed: 2 }]),
]);

describe('lost graphics context', () => {
  it('asks for a restore, shows a notice, and rebuilds every GPU object', () => {
    const { vp, state, canvas } = makeGlViewport();
    const project = doc();
    const before = JSON.stringify(project);
    vp.render(project, null);
    const drawsPerFrame = state.draws.length;
    expect(drawsPerFrame).toBeGreaterThan(0);

    const lost = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lost);
    expect(lost.defaultPrevented).toBe(true);
    const notice = () => canvas.parentElement!.querySelector('.webgl-context-lost');
    expect(notice()?.textContent).toContain('Graphics context lost');
    expect(vp.overlayAnim.running).toBe(false);
    const oldId = state.lastId;
    state.draws.length = 0;
    vp.render(project, null);
    expect(state.draws).toHaveLength(0);
    expect(vp.captureViewPng(project, null).ok).toBe(false);
    expect(vp.spatialWorld.raycast([2, 5, 0], [0, -1, 0], { includeShell: true })).not.toBeNull();

    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(notice()).toBeNull();
    expect(state.draws).toHaveLength(drawsPerFrame);
    for (const d of state.draws) {
      expect(d.objects.length).toBeGreaterThan(0);
      for (const id of d.objects) expect(id).toBeGreaterThan(oldId);
    }
    expect(JSON.stringify(project)).toBe(before);
    vp.dispose();
  });

  it('keeps a notice when the rebuild fails', () => {
    const { vp, state, canvas } = makeGlViewport();
    vp.render(doc(), null);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    state.linkFails = true;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(canvas.parentElement!.querySelector('.webgl-context-lost')?.textContent).toContain('could not be restored');
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    vp.dispose();
  });
});
