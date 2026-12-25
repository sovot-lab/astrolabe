// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, type DocNode, type Vec3 } from '@astrolabe/core';
import { computeMarkerLod, drawEditorMarkerBadges } from '../src/studio/render/editorMarkers.ts';
import { lookAtLH, mulMat4, perspectiveLH } from '../src/studio/render/overlayHud.ts';
import { projectPoint } from '../src/studio/render/hudPrimitives.ts';
import {
  applyOrbitCameraArrowKey,
  applyOrbitCameraDragDelta,
  computeOrbitBasis,
  computePixelWorldScale,
  focusCameraOnPoint,
  MAX_ORBIT_PITCH_RAD,
  MIN_ORBIT_DIST_M,
  MIN_ORBIT_PITCH_RAD,
  normalizeWheelNotches,
  OrbitCameraRig,
  resolveAltCameraDragMode,
} from '../src/studio/viewport/orbitCameraRig.ts';
import { bindViewportInput, computeOrbitEye, type ViewportInputHost } from '../src/studio/viewport/inputController.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';

function makeCam(over?: Partial<CameraState>): CameraState {
  return {
    yaw: -0.78,
    pitch: 0.48,
    dist: 24,
    target: [10, 2, 12],
    walkPos: [0, 1.65, 0],
    walkYaw: 0,
    walkPitch: 0,
    ...over,
  };
}

function makeVp(eye: Vec3, target: Vec3): Float32Array {
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0]!, f[1]!, f[2]!) || 1;
  const forward: Vec3 = [f[0]! / fl, f[1]! / fl, f[2]! / fl];
  const rl = Math.hypot(forward[2], forward[0]) || 1;
  const right: Vec3 = [forward[2] / rl, 0, -forward[0] / rl];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return mulMat4(perspectiveLH((48 * Math.PI) / 180, 1280 / 720, 0.25, 640), lookAtLH(eye, right, up, forward));
}

function recordingCtx() {
  const arcs: Array<{ x: number; y: number; r: number }> = [];
  const texts: string[] = [];
  let globalAlpha = 1;
  const ctx = {
    canvas: { width: 1280, height: 720 },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    get globalAlpha() { return globalAlpha; },
    set globalAlpha(v: number) { globalAlpha = v; },
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (t: string) => ({ width: t.length * 6 }),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn((x: number, y: number, r: number) => {
      arcs.push({ x, y, r });
    }),
    fill: vi.fn(),
    stroke: vi.fn(),
    strokeText: vi.fn(),
    fillText: vi.fn((t: string) => {
      texts.push(t);
    }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, arcs, texts };
}

describe('Orbit camera controls', () => {
  it('maps Alt, Ctrl+Alt, and Ctrl+Alt+Shift modifiers accurately', () => {
    expect(resolveAltCameraDragMode(true, false, false)).toBe('zoomSpin');
    expect(resolveAltCameraDragMode(true, true, false)).toBe('orbit');
    expect(resolveAltCameraDragMode(true, true, true)).toBe('pan');
    expect(resolveAltCameraDragMode(true, false, true)).toBe('zoomSpin');
  });

  it('re-pivots via focusCameraOnPoint without jumping the eye position', () => {
    const cases: Array<{ cam: Partial<CameraState>; hit: Vec3 }> = [
      { cam: { yaw: -0.78, pitch: 0.48, dist: 24, target: [10, 2, 12] }, hit: [28, -3, 30] },
      { cam: { yaw: 1.5, pitch: 0.9, dist: 40, target: [0, 0, 0] }, hit: [-12, 8, 5] },
      { cam: { yaw: 2.9, pitch: -0.3, dist: 15, target: [4, 5, -6] }, hit: [19, 1, -2] },
    ];
    for (const { cam: over, hit } of cases) {
      const cam = makeCam(over);
      const beforeEye = computeOrbitEye(cam, false).eye;
      const pose = focusCameraOnPoint(cam, hit, 320);
      const afterEye = computeOrbitEye({ ...cam, ...pose }, false).eye;
      expect(afterEye[0]).toBeCloseTo(beforeEye[0], 4);
      expect(afterEye[1]).toBeCloseTo(beforeEye[1], 4);
      expect(afterEye[2]).toBeCloseTo(beforeEye[2], 4);
      expect(pose.target).toEqual(hit);
    }
  });

  it('handles zoom+spin, full-range orbit, and true screen-plane pan (including top-down)', () => {
    const zoomState = { yaw: 0, pitch: 0.4, dist: 20, target: [0, 0, 0] as Vec3 };
    applyOrbitCameraDragDelta(zoomState, 'zoomSpin', 50, -60, 200);
    expect(zoomState.yaw).toBeLessThan(0);
    expect(zoomState.dist).toBeLessThan(20);
    applyOrbitCameraDragDelta(zoomState, 'zoomSpin', 0, 4000, 200);
    expect(zoomState.dist).toBe(200);
    applyOrbitCameraDragDelta(zoomState, 'zoomSpin', 0, -9000, 200);
    expect(zoomState.dist).toBe(MIN_ORBIT_DIST_M);

    const orbitState = { yaw: 0, pitch: 0, dist: 20, target: [0, 0, 0] as Vec3 };
    applyOrbitCameraDragDelta(orbitState, 'orbit', 40, -1000, 200);
    expect(orbitState.pitch).toBe(MIN_ORBIT_PITCH_RAD);
    applyOrbitCameraDragDelta(orbitState, 'orbit', 0, 2000, 200);
    expect(orbitState.pitch).toBe(MAX_ORBIT_PITCH_RAD);

    // At near top-down pitch, vertical pan drag must move along horizontal X/Z instead of only Y.
    const topState = { yaw: Math.PI * 0.5, pitch: 1.4, dist: 40, target: [0, 0, 0] as Vec3 };
    applyOrbitCameraDragDelta(topState, 'pan', 0, 100, 200);
    expect(Math.hypot(topState.target[0], topState.target[2])).toBeGreaterThan(2);
  });

  it('applies Alt+Arrow zoom, Ctrl+Alt+Arrow orbit, and Ctrl+Alt+Shift+Arrow pan', () => {
    const s = { yaw: 0, pitch: 0.4, dist: 20, target: [0, 0, 0] as Vec3 };
    expect(applyOrbitCameraArrowKey(s, 'ArrowUp', { altKey: false, ctrlKey: false, shiftKey: false }, 200)).toBe(false);

    expect(applyOrbitCameraArrowKey(s, 'ArrowUp', { altKey: true, ctrlKey: false, shiftKey: false }, 200)).toBe(true);
    expect(s.dist).toBeLessThan(20);

    const pitchBefore = s.pitch;
    expect(applyOrbitCameraArrowKey(s, 'ArrowUp', { altKey: true, ctrlKey: true, shiftKey: false }, 200)).toBe(true);
    expect(s.pitch).toBeLessThan(pitchBefore);

    const txBefore = s.target[0];
    const tzBefore = s.target[2];
    expect(applyOrbitCameraArrowKey(s, 'ArrowRight', { altKey: true, ctrlKey: true, shiftKey: true }, 200)).toBe(true);
    expect(Math.hypot(s.target[0] - txBefore, s.target[2] - tzBefore)).toBeGreaterThan(0.5);
  });

  it('supports default left-click focus+select, Alt+click focus-only, right-click select-only, and mid-drag modifier switching', () => {
    const listeners = new Map<string, Array<(ev: unknown) => void>>();
    const canvas = {
      clientWidth: 1280,
      clientHeight: 720,
      style: { cursor: '' },
      classList: { add: vi.fn(), remove: vi.fn() },
      setPointerCapture: vi.fn(),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
    } as unknown as HTMLCanvasElement;
    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) fn({ pointerId: 1, altKey: false, ctrlKey: false, shiftKey: false, button: 0, clientX: 400, clientY: 300, preventDefault: vi.fn(), ...ev });
    };

    const pickAt = vi.fn();
    let focusPt: Vec3 | null = [18, 2, 24];
    const cam = makeCam({ yaw: 0, pitch: 0.3, dist: 20, target: [0, 0, 0] });
    const host: ViewportInputHost = {
      canvas,
      cb: { onSelect: vi.fn(), onDragDelta: vi.fn() },
      camera: cam,
      walkMode: false,
      tool: 'select',
      subSelect: 'whole',
      selectedNodeId: null,
      selectedNodeIds: new Set(),
      hoveredAxis: null,
      hoveredWaypoint: null,
      snapStepM: 0,
      snapAngleDeg: 15,
      maxOrbitDistM: 200,
      ghostPreview: null,
      gizmoHits: [],
      waypointHits: [],
      socketHits: [],
      dragging: null,
      movedOnDrag: false,
      lastDoc: createBlankDungeonDocument({ title: 'Probe' }),
      lastCompile: null,
      reducedMotion: true,
      cameraRig: new OrbitCameraRig(),
      raycastCameraFocusPoint: () => focusPt,
      walkStep: vi.fn(),
      raycastPlacementPoint: () => null,
      pickAt,
      render: vi.fn(),
    };
    bindViewportInput(host);

    // 1. Plain left-click focuses the 3D point AND selects.
    emit('pointerdown', { button: 0, clientX: 400, clientY: 300 });
    emit('pointerup', { button: 0, clientX: 400, clientY: 300 });
    expect(cam.target).toEqual([18, 2, 24]);
    expect(pickAt).toHaveBeenCalledTimes(1);

    // 2. Right-click selects WITHOUT moving camera focus.
    focusPt = [-30, 5, -10];
    const targetBeforeRight = [...cam.target];
    emit('pointerdown', { button: 2, clientX: 500, clientY: 320 });
    emit('pointerup', { button: 2, clientX: 500, clientY: 320 });
    expect(cam.target).toEqual(targetBeforeRight);
    expect(pickAt).toHaveBeenCalledTimes(2);

    // 3. Alt+left-click focuses the 3D point WITHOUT selecting.
    emit('pointerdown', { button: 0, altKey: true, clientX: 420, clientY: 310 });
    emit('pointerup', { button: 0, altKey: true, clientX: 420, clientY: 310 });
    expect(cam.target).toEqual([-30, 5, -10]);
    expect(pickAt).toHaveBeenCalledTimes(2);

    // 4. Plain left-drag zooms/spins, then holding Ctrl orbits up over the top, then Ctrl+Shift pans mid-drag.
    focusPt = null;
    cam.yaw = 0;
    cam.pitch = 0.2;
    cam.dist = 30;
    cam.target = [0, 0, 0];
    emit('pointerdown', { button: 0, clientX: 400, clientY: 300 });
    emit('pointermove', { clientX: 440, clientY: 240 });
    expect(cam.dist).toBeLessThan(30);
    expect(cam.yaw).toBeLessThan(0);

    const pitchBeforeCtrl = cam.pitch;
    emit('pointermove', { ctrlKey: true, clientX: 440, clientY: 190 });
    expect(cam.pitch).toBeLessThan(pitchBeforeCtrl);

    const targetBeforePan = [...cam.target];
    emit('pointermove', { ctrlKey: true, shiftKey: true, clientX: 500, clientY: 160 });
    expect(Math.hypot(cam.target[0] - targetBeforePan[0], cam.target[1] - targetBeforePan[1], cam.target[2] - targetBeforePan[2])).toBeGreaterThan(0.5);
    emit('pointerup', { clientX: 500, clientY: 160 });
    expect(pickAt).toHaveBeenCalledTimes(2);

    // 5. Small jitter within the 4px click slop stays a clean click-to-focus, not a drag.
    focusPt = [5, 1, 9];
    emit('pointerdown', { button: 0, clientX: 400, clientY: 300 });
    emit('pointermove', { clientX: 402, clientY: 301 });
    emit('pointerup', { clientX: 402, clientY: 301 });
    expect(cam.target).toEqual([5, 1, 9]);
    expect(pickAt).toHaveBeenCalledTimes(3);
  });

  it('keeps eye locked during anchored-eye focus glide and keeps dist invariant during spherical orbit damping', () => {
    const cam = makeCam({ yaw: 0.2, pitch: 0.4, dist: 28, target: [0, 0, 0] });
    const startEye = computeOrbitBasis(cam).eye;
    const rig = new OrbitCameraRig();
    const prevRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (() => 1) as typeof requestAnimationFrame;
    try {
      rig.glideFocusTo([20, 4, -14], cam, 300, false, () => {});
      for (let i = 0; i < 6; i++) {
        expect(rig.stepForTest(0.016, cam)).toBe(true);
        const curEye = computeOrbitBasis(cam).eye;
        expect(Math.hypot(curEye[0] - startEye[0], curEye[1] - startEye[1], curEye[2] - startEye[2])).toBeLessThan(1e-4);
      }
      expect(cam.target[0]).toBeGreaterThan(5);
      expect(cam.target[0]).toBeLessThan(20);

      // 90-degree damped spherical orbit keeps radius exact with zero chord shrinkage.
      cam.yaw = 0;
      cam.pitch = 0.3;
      cam.dist = 25;
      cam.target = [0, 0, 0];
      rig.setGoal({ yaw: Math.PI * 0.5, pitch: 0.3, dist: 25, target: [0, 0, 0] }, cam, false, () => {});
      for (let i = 0; i < 8; i++) {
        rig.stepForTest(0.016, cam);
        expect(Math.abs(cam.dist - 25)).toBeLessThan(1e-4);
      }
      expect(cam.yaw).toBeGreaterThan(0.5);
      expect(cam.yaw).toBeLessThan(Math.PI * 0.5);

      // Log-space zoom damping steps smoothly across decades.
      cam.dist = 100;
      rig.setGoal({ yaw: cam.yaw, pitch: cam.pitch, dist: 1, target: [0, 0, 0] }, cam, false, () => {});
      rig.stepForTest(0.024, cam);
      expect(cam.dist).toBeGreaterThan(1);
      expect(cam.dist).toBeLessThan(100);
    } finally {
      rig.dispose();
      globalThis.requestAnimationFrame = prevRaf;
    }
  });

  it('normalizes wheel deltas and computes exact 1:1 pixel-to-world pan scale', () => {
    expect(normalizeWheelNotches(100, 0)).toBeCloseTo(1, 5);
    expect(normalizeWheelNotches(3, 1)).toBeCloseTo(1, 5);
    expect(normalizeWheelNotches(1, 2)).toBeCloseTo(3, 5);
    expect(normalizeWheelNotches(-9000, 0)).toBe(-3);

    const scale = computePixelWorldScale(20, 720, 48);
    expect(scale).toBeCloseTo((2 * 20 * Math.tan((24 * Math.PI) / 180)) / 720, 6);
  });
});

describe('Zoomed-out dungeon marker LOD decluttering', () => {
  it('switches dense secondary markers from full to compact to dot while keeping landmarks and focus legible', () => {
    expect(computeMarkerLod('light', false, 14, 60).tier).toBe('full');
    expect(computeMarkerLod('light', false, 30, 60).tier).toBe('compact');
    expect(computeMarkerLod('light', false, 30, 60).showLabel).toBe(false);
    expect(computeMarkerLod('light', false, 30, 60).allowSpiralOffset).toBe(false);
    expect(computeMarkerLod('light', false, 90, 60).tier).toBe('dot');

    expect(computeMarkerLod('light', true, 120, 60).tier).toBe('full');
    expect(computeMarkerLod('light', true, 120, 60).showLabel).toBe(true);
    expect(computeMarkerLod('spawn', false, 90, 60).tier).toBe('full');
    expect(computeMarkerLod('spawn', false, 90, 60).showLabel).toBe(true);
  });

  it('collapses 60 zoomed-out lights and mobs to anchored dots without drifting outside the dungeon footprint', () => {
    const doc = createBlankDungeonDocument({ title: 'Dense Dungeon' });
    const addNode = (n: DocNode) => {
      doc.nodes[n.id] = n;
      doc.rootOrder.push(n.id);
      doc.children[n.id] = [];
    };
    addNode({
      id: 'spawn-1',
      parentId: null,
      name: 'Entry',
      kind: 'spawn',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', isStarting: true, tag: 'entry' }],
    });
    for (let i = 0; i < 60; i++) {
      const x = ((i % 10) - 4.5) * 4;
      const z = (Math.floor(i / 10) - 2.5) * 4;
      const isLight = i % 2 === 0;
      addNode({
        id: `n-${i}`,
        parentId: null,
        name: isLight ? `Light ${i}` : `Mob ${i}`,
        kind: isLight ? 'light' : 'flat',
        t: [x, 1, z],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: isLight
          ? [{ kind: 'light', radius: 6 }]
          : [{ kind: 'flat', textureArchive: 199, textureRecord: 16 }],
      });
    }
    const eye: Vec3 = [0, 75, -62];
    const target: Vec3 = [0, 0, 0];
    const vp = makeVp(eye, target);
    const out = recordingCtx();
    drawEditorMarkerBadges(out.ctx, doc, vp, 1280, 720, {
      walkMode: false,
      playabilityOverlay: true,
      classic199: false,
      occlusion: 'xray',
      occludedRects: [],
      softAvoidRects: [],
      selectedNodeId: 'n-0',
      cameraEye: eye,
    });

    // Spawn landmark and selected light remain full readable badges with labels.
    expect(out.texts).toContain('Spawn');
    expect(out.texts).toContain('Light 6m');

    // Remaining lights and mobs render as compact 3.4px anchored dots, never pushed past dungeon bounds.
    const dotArcs = out.arcs.filter((a) => Math.abs(a.r - 3.4) < 0.01);
    expect(dotArcs.length).toBeGreaterThan(20);
    const xs = [-18, 18].flatMap((x) => [-10, 10].map((z) => projectPoint([x, 1, z], vp, 1280, 720)![0]));
    const minDungeonX = Math.min(...xs) - 2;
    const maxDungeonX = Math.max(...xs) + 2;
    for (const d of dotArcs) {
      expect(d.x).toBeGreaterThanOrEqual(minDungeonX);
      expect(d.x).toBeLessThanOrEqual(maxDungeonX);
    }
  });
});
