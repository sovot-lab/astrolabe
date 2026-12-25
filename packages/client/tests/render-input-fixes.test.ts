// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrbitCameraRig } from '../src/studio/viewport/orbitCameraRig.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';
import { makeInputShell } from './support/viewportDriver.ts';

afterEach(() => vi.unstubAllGlobals());

const holdFrames = () => vi.stubGlobal('requestAnimationFrame', () => 1);
const camera = (): CameraState => ({ yaw: 0, pitch: 0.4, dist: 30, target: [0, 0, 0], walkPos: [0, 1.65, 0], walkYaw: 0, walkPitch: 0 });
const key = (type: string, name: string, extra: KeyboardEventInit = {}) =>
  window.dispatchEvent(new KeyboardEvent(type, { key: name, code: name, cancelable: true, ...extra }));

describe('waypoint drag of a deleted path', () => {
  it('closes the shell gesture on release', async () => {
    const { shell } = await makeInputShell();
    const inner = shell as unknown as { activeGesture: boolean; applyWaypointMove(id: string, i: number, p: [number, number, number], done: boolean): void };
    inner.applyWaypointMove('room-b-patrol', 1, [1, 0, 1], false);
    expect(inner.activeGesture).toBe(true);
    shell.store.deleteNodes(['room-b-patrol']);
    inner.applyWaypointMove('room-b-patrol', 1, [2, 0, 2], true);
    expect(inner.activeGesture).toBe(false);
  });
});

describe('held Alt+Arrow camera keys', () => {
  it('follow a modifier pressed while the arrow is held', async () => {
    const { vp } = await makeInputShell();
    holdFrames();
    vp.cameraRig.syncFromCamera(vp.camera);
    key('keydown', 'ArrowUp', { altKey: true });
    vp.cameraRig.stepForTest(0.05, vp.camera);
    key('keydown', 'Control', { altKey: true, ctrlKey: true });
    const { dist, pitch } = vp.cameraRig.goal;
    vp.cameraRig.stepForTest(0.05, vp.camera);
    expect(vp.cameraRig.goal.dist).toBe(dist);
    expect(vp.cameraRig.goal.pitch).toBeLessThan(pitch);
    key('keyup', 'Alt');
  });

  it('step on every repeat with reduced motion', async () => {
    const { vp } = await makeInputShell();
    vp.readability.reducedMotion = true;
    const start = vp.camera.yaw;
    key('keydown', 'ArrowLeft', { altKey: true });
    const one = vp.camera.yaw - start;
    key('keydown', 'ArrowLeft', { altKey: true, repeat: true });
    expect(vp.camera.yaw - start).toBeCloseTo(one * 2, 6);
    key('keyup', 'ArrowLeft', { altKey: true });
  });
});

describe('camera goal during a focus glide', () => {
  it('is the end of the glide, so a wheel step does not stop it short', () => {
    holdFrames();
    const rig = new OrbitCameraRig();
    const cam = camera();
    rig.glideFocusTo([8, 0, 3], cam, 300, false, () => {});
    rig.stepForTest(0.05, cam);
    expect(rig.getGoalClone(cam).target).toEqual([8, 0, 3]);
    rig.dispose();
  });
});

describe('walk mode mouse buttons', () => {
  it('leave the orbit camera alone on a right or middle drag', async () => {
    const { vp, emit } = await makeInputShell();
    vp.walkMode = true;
    const before = [...vp.camera.target];
    for (const button of [1, 2]) {
      emit('pointerdown', 600, 300, { button });
      emit('pointermove', 800, 400, { button });
      emit('pointerup', 800, 400, { button });
    }
    expect(vp.camera.target).toEqual(before);
  });
});

describe('compass needle', () => {
  it('follows the camera on a viewport frame', async () => {
    const { shell, vp } = await makeInputShell();
    const needle = () => document.querySelector<SVGGElement>('.compass-needle-group')!.style.transform;
    vp.camera.yaw = Math.PI * 0.5;
    vp.render(shell.store.activeDoc, null);
    expect(needle()).toBe('rotate(0deg)');
    vp.camera.yaw = Math.PI;
    vp.render(shell.store.activeDoc, null);
    expect(needle()).toBe('rotate(90deg)');
  });
});
