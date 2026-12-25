// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { ActionLinkComponent, Vec3 } from '@astrolabe/core';
import { computeActionTargetOffset } from '@astrolabe/simulation';
import { describeActionPreviewMotion } from '../src/studio/render/actionPreview.ts';
import { buildOverlayGizmoScene } from '../src/studio/render/overlayGeometry.ts';
import { testDoc, testNode } from './support/fakeGl.ts';

// The overlays must follow the simulation, whatever its axis signs and flag set are. This stand-in mirrors
// X and Z for translations, gives no motion to other flags, and rotates only on 0x08 and 0x12.
vi.mock('@astrolabe/simulation', async (importActual) => {
  const actual = await importActual<typeof import('@astrolabe/simulation')>();
  const offset = (al: ActionLinkComponent): Vec3 => {
    if (al.actionFlag < 0x01 || al.actionFlag > 0x07) return [0, 0, 0];
    const [x, y, z] = actual.computeSignedActionOffset(al);
    return [-x, y, -z];
  };
  return {
    ...actual,
    computeActionTargetOffset: offset,
    computeSignedActionOffset: offset,
    isRotateActionFlag: (flag: number) => flag === 0x08 || flag === 0x12,
  };
});

const link = (actionFlag: number, axis: number): ActionLinkComponent =>
  ({ kind: 'actionLink', triggerFlag: 1, lockLevel: 0, actionFlag, axis, duration: 10, magnitude: 64, label: '' }) as ActionLinkComponent;

function linesFor(al: ActionLinkComponent) {
  const doc = testDoc([testNode('door', 'prim', [0, 0, 0], [al])]);
  const scene = buildOverlayGizmoScene(doc, { walkMode: false, playabilityOverlay: false, selectedNodeId: 'door' } as never);
  const bare = buildOverlayGizmoScene(testDoc([testNode('door', 'prim', [0, 0, 0], [])]), { walkMode: false, playabilityOverlay: false, selectedNodeId: 'door' } as never);
  const known = new Set(bare.lines.map((l) => JSON.stringify(l)));
  return scene.lines.filter((l) => !known.has(JSON.stringify(l)));
}

describe('action link overlays', () => {
  for (const axis of [1, 2, 3, 4, 5, 6]) {
    it(`points the translation arrow and its barbs along the simulated offset on axis ${axis}`, () => {
      const al = link(0x01, axis);
      const off = computeActionTargetOffset(al);
      const len = Math.hypot(...off);
      const dir = off.map((v) => v / len);
      const lines = linesFor(al);
      const start = lines[0]!.a;
      const tip = lines[0]!.b;
      expect(tip.map((v, i) => v - start[i]!)).toEqual(off.map((v) => expect.closeTo(v, 5)));
      // Barbs start at the tip and lean back against the travel direction.
      const barbs = lines.filter((l) => l.a.every((v, i) => Math.abs(v - tip[i]!) < 1e-6));
      expect(barbs.length).toBeGreaterThanOrEqual(2);
      for (const b of barbs.slice(-2)) {
        const along = b.b.reduce((sum, v, i) => sum + (v - tip[i]!) * dir[i]!, 0);
        expect(along).toBeLessThan(-0.1);
      }
    });
  }

  it('draws no motion for a flag that only unlocks', () => {
    expect(linesFor(link(0x11, 3))).toHaveLength(0);
    expect(describeActionPreviewMotion(link(0x11, 3))).toBe('No motion');
  });

  it('still draws a rotation for a rotating flag', () => {
    expect(linesFor(link(0x08, 3)).length).toBeGreaterThan(0);
    expect(describeActionPreviewMotion(link(0x08, 3))).toMatch(/^Rotate/);
  });
});
