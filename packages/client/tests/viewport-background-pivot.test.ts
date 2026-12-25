// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { computeOrbitBasis, OrbitCameraRig, poseFromEyeAndFocus } from '../src/studio/viewport/orbitCameraRig.ts';
import { makeInputShell } from './support/viewportDriver.ts';

const dist3 = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);

describe('clicks on empty background', () => {
  it('leaves the pivot and the eye alone on a click or a drag start', async () => {
    const { vp, emit } = await makeInputShell();
    vp.readability.reducedMotion = true;
    const home = { ...vp.camera, target: [...vp.camera.target] as [number, number, number] };
    for (const pitch of [0.2, 0.3, 0.48]) {
      for (let y = 4; y < 720; y += 24) {
        Object.assign(vp.camera, home, { pitch, target: [...home.target] });
        const before = [...vp.camera.target];
        const eye = computeOrbitBasis(vp.camera).eye;
        // There is no GL scene here, so every click is a background click.
        emit('pointerdown', 640, y);
        emit('pointerup', 640, y);
        expect(vp.camera.target, `click ${y} at pitch ${pitch}`).toEqual(before);
        expect(dist3(computeOrbitBasis(vp.camera).eye, eye)).toBeLessThan(1e-6);
        emit('pointerdown', 640, y);
        emit('pointermove', 660, y);
        emit('pointerup', 660, y);
        expect(vp.camera.target, `drag ${y} at pitch ${pitch}`).toEqual(before);
      }
    }
  });
});

describe('a focus point past the orbit limit or the pitch limit', () => {
  const eye = [10, 40, 10] as const;
  const cases: Array<[string, [number, number, number]]> = [
    ['far away', [900, 0, -700]],
    ['straight below', [10.5, -30, 10]],
    ['closer than the minimum', [10.05, 39.99, 10]],
  ];
  for (const [name, focus] of cases) {
    it(`keeps the eye fixed for a point ${name}`, () => {
      const pose = poseFromEyeAndFocus([...eye], focus, 220);
      expect(dist3(computeOrbitBasis(pose).eye, eye)).toBeLessThan(1e-6);
      expect(pose.dist).toBeLessThanOrEqual(220);
    });
  }

  it('finishes a glide toward a far point without moving the eye', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    const camera = { yaw: 0.4, pitch: 0.3, dist: 30, target: [0, 0, 0] as [number, number, number], walkPos: [0, 0, 0] as [number, number, number], walkYaw: 0, walkPitch: 0 };
    const start = computeOrbitBasis(camera).eye;
    const rig = new OrbitCameraRig();
    rig.glideFocusTo([800, -5, 300], camera, 220, false, () => {});
    let moving = true;
    for (let i = 0; i < 600 && moving; i++) {
      moving = rig.stepForTest(0.016, camera);
      expect(dist3(computeOrbitBasis(camera).eye, start)).toBeLessThan(1e-4);
    }
    expect(moving).toBe(false);
    vi.unstubAllGlobals();
  });
});
