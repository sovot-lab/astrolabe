// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { GizmoAxis } from '../src/studio/render/gizmoOverlay.ts';
import { makeInputShell } from './support/viewportDriver.ts';

const NODE = 'room-b-pedestal';
const AXES: GizmoAxis[] = ['x', 'y', 'z'];
const IDX = { x: 0, y: 1, z: 2 } as const;
const VIEWS: Array<[string, number, number]> = [
  ['default', -0.78, 0.48],
  ['north', Math.PI / 2, 0.45],
  ['south', -Math.PI / 2, 0.45],
  ['east', 0.3, 0.45],
  ['west', Math.PI, 0.45],
  ['above', -0.78, 1.4],
  ['below', 2.1, -0.9],
];

/** Drags a handle `px` pixels along its own screen arrow and returns the node before and after. */
async function drag(tool: 'move' | 'scale', axis: GizmoAxis, yaw: number, pitch: number, px: number, snap = 0.2, dist = 14) {
  const rig = await makeInputShell();
  const { shell, vp, emit, gizmo } = rig;
  shell.selectNodes([NODE]);
  shell.setTool(tool);
  vp.snapStepM = snap;
  const start = shell.store.activeDoc.nodes[NODE]!;
  vp.camera.target = [start.t[0], start.t[1] + 0.7, start.t[2]];
  vp.camera.dist = dist;
  vp.camera.yaw = yaw;
  vp.camera.pitch = pitch;
  const h = gizmo(NODE, axis);
  const len = Math.hypot(h.x - h.originX, h.y - h.originY);
  const ux = len > 1e-3 ? (h.x - h.originX) / len : 0;
  const uy = len > 1e-3 ? (h.y - h.originY) / len : -1;
  emit('pointerdown', h.x, h.y);
  for (let i = 1; i <= 12; i++) emit('pointermove', h.x + (ux * px * i) / 12, h.y + (uy * px * i) / 12);
  emit('pointerup', h.x + ux * px, h.y + uy * px);
  const end = shell.store.activeDoc.nodes[NODE]!;
  return { ...rig, start, end, ux, uy, arrowPx: len };
}

describe('gizmo drags follow the handle on screen', () => {
  for (const [name, yaw, pitch] of VIEWS) {
    it(`moves each axis with the cursor in the ${name} view`, async () => {
      for (const axis of AXES) {
        const r = await drag('move', axis, yaw, pitch, 60);
        const delta = r.end.t[IDX[axis]] - r.start.t[IDX[axis]];
        expect(delta, `${axis} moved outward`).toBeGreaterThan(0);
        expect(Math.abs(delta / 0.2 - Math.round(delta / 0.2)), `${axis} snapped`).toBeLessThan(1e-6);
        const a = r.screenOf(r.start.t);
        const b = r.screenOf(r.end.t);
        const travel = (b[0] - a[0]) * r.ux + (b[1] - a[1]) * r.uy;
        // An arrow drawn at most half its face-on length is foreshortened past exact tracking.
        if (r.arrowPx > 36) expect(Math.abs(travel - 60), `${axis} travel`).toBeLessThan(25);
        for (const other of AXES.filter((o) => o !== axis)) expect(r.end.t[IDX[other]]).toBe(r.start.t[IDX[other]]);
      }
    });

    it(`grows and shrinks each scale axis with the cursor in the ${name} view`, async () => {
      for (const axis of AXES) {
        const out = await drag('scale', axis, yaw, pitch, 60);
        expect(out.end.s[IDX[axis]], `${axis} outward`).toBeGreaterThan(out.start.s[IDX[axis]]);
        const back = await drag('scale', axis, yaw, pitch, -40);
        expect(back.end.s[IDX[axis]], `${axis} inward`).toBeLessThan(back.start.s[IDX[axis]]);
      }
    });
  }

  it('stays bounded when the handle points nearly along the view', async () => {
    for (const [yaw, pitch] of [[0, 0], [0.002, 0.001], [-0.002, 0], [Math.PI, 0]] as const) {
      for (const snap of [0.2, 0]) {
        const r = await drag('move', 'x', yaw, pitch, 60, snap);
        const delta = r.end.t[0] - r.start.t[0];
        expect(Number.isFinite(delta)).toBe(true);
        // At 14 m the face-on scale is about 58 px/m, and the floor allows at most four times that speed.
        expect(Math.abs(delta)).toBeLessThan(4.5);
      }
    }
  });

  it('keeps small unsnapped moves at close range', async () => {
    const r = await drag('move', 'x', Math.PI / 2, 0.3, -6, 0, 3);
    expect(Math.abs(r.end.t[0] - r.start.t[0])).toBeGreaterThan(0.01);
  });
});
