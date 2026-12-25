// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

describe('1px overlay fallback without the gizmo pass', () => {
  it('draws the same sphere trigger ring as the gizmo scene', () => {
    const { vp, state } = makeGlViewport();
    (vp as unknown as { res: { gizmoPass: unknown } }).res.gizmoPass = null;
    vp.readability.overlayFilters = { ...vp.readability.overlayFilters, grid: false };
    vp.render(testDoc([testNode('sph', 'trigger', [0, 0, 0], [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 5, once: false }])]), null);
    const radii = [...state.data.values()].flatMap((data) => {
      const out: number[] = [];
      for (let i = 0; i + 6 < data.length; i += 7) out.push(Math.hypot(data[i]!, data[i + 2]!));
      return out;
    });
    expect(radii.filter((r) => Math.abs(r - 5) < 1e-4).length).toBeGreaterThanOrEqual(64);
    vp.dispose();
  });
});
