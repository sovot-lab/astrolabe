// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { makeInputShell } from './support/viewportDriver.ts';

async function waypointRig() {
  const rig = await makeInputShell();
  const { shell, vp, screenOf } = rig;
  const node = Object.values(shell.store.activeDoc.nodes).find((n) => n.components.some((c) => c.kind === 'waypointPath'))!;
  const pts = () => {
    const c = shell.store.activeDoc.nodes[node.id]!.components.find((x) => x.kind === 'waypointPath');
    return c?.kind === 'waypointPath' ? c.points : [];
  };
  const [x, y] = screenOf(pts()[1]!);
  vp.waypointHits = [{ nodeId: node.id, pointIndex: 1, x, y }];
  return { ...rig, pts, x, y };
}

describe('waypoint handles', () => {
  it('does not move a point or add an undo step on a click off its centre', async () => {
    const { shell, emit, pts, x, y } = await waypointRig();
    const before = JSON.stringify(pts());
    const undo = shell.store.undoLabel;
    emit('pointerdown', x + 5, y - 5);
    emit('pointerup', x + 5, y - 5);
    expect(JSON.stringify(pts())).toBe(before);
    expect(shell.store.undoLabel).toBe(undo);
  });

  it('ignores jitter inside the click slop', async () => {
    const { shell, emit, pts, x, y } = await waypointRig();
    const before = JSON.stringify(pts());
    const undo = shell.store.undoLabel;
    emit('pointerdown', x + 5, y - 5);
    emit('pointermove', x + 7, y - 4);
    emit('pointerup', x + 7, y - 4);
    expect(JSON.stringify(pts())).toBe(before);
    expect(shell.store.undoLabel).toBe(undo);
  });

  it('keeps the grab offset, so a slow drag does not jump the point to the cursor', async () => {
    const { shell, vp, emit, screenOf, pts, x, y } = await waypointRig();
    vp.snapStepM = 0;
    const start = [...pts()[1]!] as [number, number, number];
    emit('pointerdown', x + 8, y);
    // One pixel per event never crosses a per-event threshold.
    for (let i = 1; i <= 6; i++) emit('pointermove', x + 8 + i, y);
    emit('pointerup', x + 14, y);
    const [ex, ey] = screenOf(pts()[1]!);
    expect(ex).toBeCloseTo(x + 6, 0);
    expect(ey).toBeCloseTo(y, 0);
    expect(pts()[1]).not.toEqual(start);
    expect((shell as unknown as { activeGesture: boolean }).activeGesture).toBe(false);
    shell.store.undo();
    expect(pts()[1]).toEqual(start);
  });
});
