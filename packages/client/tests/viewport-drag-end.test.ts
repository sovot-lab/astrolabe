// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { makeInputShell } from './support/viewportDriver.ts';

const NODE = 'room-b-pedestal';
const ENDINGS = ['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'no buttons'] as const;

async function gizmoRig() {
  const rig = await makeInputShell();
  const { shell, gizmo } = rig;
  shell.selectNodes([NODE]);
  shell.setTool('move');
  const h = gizmo(NODE, 'x');
  const len = Math.hypot(h.x - h.originX, h.y - h.originY);
  const along = (px: number): [number, number] => [h.x + ((h.x - h.originX) / len) * px, h.y + ((h.y - h.originY) / len) * px];
  const t = () => [...shell.store.activeDoc.nodes[NODE]!.t];
  const gestureOpen = () => (shell as unknown as { activeGesture: boolean }).activeGesture;
  const ends = vi.spyOn(shell, 'endGesture');
  return { ...rig, h, along, t, gestureOpen, ends };
}

function finish(rig: Awaited<ReturnType<typeof gizmoRig>>, how: (typeof ENDINGS)[number], at: [number, number]): void {
  if (how === 'blur') window.dispatchEvent(new Event('blur'));
  else if (how === 'no buttons') rig.emit('pointermove', at[0], at[1], { buttons: 0 });
  else rig.emit(how, at[0], at[1], { buttons: 0 });
}

describe('every way a drag ends closes it', () => {
  for (const how of ENDINGS) {
    it(`closes a gizmo drag on ${how}`, async () => {
      const rig = await gizmoRig();
      const { shell, vp, emit, h, along, t, gestureOpen, ends } = rig;
      const before = t();
      emit('pointerdown', h.x, h.y);
      emit('pointermove', ...along(40));
      const moved = t();
      expect(moved).not.toEqual(before);
      finish(rig, how, along(40));
      emit('lostpointercapture', ...along(40), { buttons: 0 });
      emit('pointermove', ...along(200), { buttons: 0 });
      expect(t()).toEqual(moved);
      expect(vp.dragging).toBeNull();
      expect(gestureOpen()).toBe(false);
      expect(ends).toHaveBeenCalledTimes(1);
      shell.store.undo();
      expect(t()).toEqual(before);
    });
  }

  it('closes a waypoint drag that loses its pointer', async () => {
    const rig = await makeInputShell();
    const { shell, vp, emit, screenOf } = rig;
    const node = Object.values(shell.store.activeDoc.nodes).find((n) => n.components.some((c) => c.kind === 'waypointPath'))!;
    const pts = () => {
      const c = shell.store.activeDoc.nodes[node.id]!.components.find((x) => x.kind === 'waypointPath');
      return c?.kind === 'waypointPath' ? c.points : [];
    };
    const [x, y] = screenOf(pts()[1]!);
    vp.waypointHits = [{ nodeId: node.id, pointIndex: 1, x, y }];
    const before = JSON.stringify(pts());
    emit('pointerdown', x, y);
    emit('pointermove', x + 60, y + 20);
    emit('pointercancel', x + 60, y + 20, { buttons: 0 });
    expect(vp.dragging).toBeNull();
    expect((shell as unknown as { activeGesture: boolean }).activeGesture).toBe(false);
    expect(JSON.stringify(pts())).not.toBe(before);
    shell.store.undo();
    expect(JSON.stringify(pts())).toBe(before);
  });

  it('closes a sculpt stroke when the window loses focus', async () => {
    const { vp, emit } = await makeInputShell();
    const onEnd = vi.spyOn(vp.cb, 'onGestureEnd');
    const sculpt = vi.spyOn(vp.cb, 'onTerrainSculpt');
    vp.sculptBrush = { active: true, mode: 'raise', radiusM: 4, strength: 1, targetHeight: 0 };
    emit('pointerdown', 640, 500);
    window.dispatchEvent(new Event('blur'));
    emit('pointerup', 640, 500);
    expect(vp.dragging).toBeNull();
    expect(onEnd).toHaveBeenCalledTimes(1);
    const finished = (sculpt as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter((c) => c[1] === true);
    expect(finished).toHaveLength(1);
  });

  it('does not treat a cancelled click as a selection', async () => {
    const { vp, emit } = await makeInputShell();
    const pick = vi.spyOn(vp, 'pickAt');
    emit('pointerdown', 640, 300);
    emit('pointercancel', 640, 300, { buttons: 0 });
    emit('pointerup', 640, 300, { buttons: 0 });
    expect(pick).not.toHaveBeenCalled();
  });

  it('stops the browser from taking touch drags on the canvas', async () => {
    const { vp } = await makeInputShell();
    expect(vp.canvas.style.touchAction).toBe('none');
  });
});
