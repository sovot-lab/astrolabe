// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpatialWorld } from '@astrolabe/spatial';
import { createOcclusionTester, drawEditorMarkerBadges } from '../src/studio/render/editorMarkers.ts';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';
import { lookAtLH, mulMat4, perspectiveLH } from '../src/studio/render/overlayHud.ts';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const light = (id: string, t: [number, number, number]) => testNode(id, 'light', t, [{ kind: 'light', radius: 8, color: '#ffffff', intensity: 1 }]);
const ctx = () => new Proxy({ measureText: () => ({ width: 10 }) } as Record<string | symbol, unknown>, {
  get: (t, k) => (k in t ? t[k] : () => undefined),
  set: () => true,
}) as unknown as CanvasRenderingContext2D;
const vpMat = mulMat4(perspectiveLH((48 * Math.PI) / 180, 1280 / 720, 0.25, 640), lookAtLH([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]));
const worldOf = (doc: ReturnType<typeof testDoc>) => new SpatialWorld(collectSceneGeometry(doc, () => null, 'bunnyfall').spatialInstances);

afterEach(() => vi.restoreAllMocks());

describe('marker occlusion cost', () => {
  it('casts no ray for markers that are off screen or folded into a neighbouring dot', () => {
    const doc = testDoc([
      // Far enough to draw as dots, and packed inside one dot spacing.
      ...Array.from({ length: 20 }, (_, i) => light(`near${i}`, [i * 0.01, 0, 200])),
      ...Array.from({ length: 20 }, (_, i) => light(`off${i}`, [500 + i, 0, 200])),
    ]);
    const isOccluded = vi.fn(() => false);
    drawEditorMarkerBadges(ctx(), doc, vpMat, 1280, 720, {
      walkMode: false, playabilityOverlay: true, classic199: false, occlusion: 'xray', isOccluded,
      occludedRects: [], softAvoidRects: [], selectedNodeId: null, cameraEye: [0, 0, 0],
    });
    expect(isOccluded.mock.calls.length).toBe(1);
  });

  it('reuses a ray until the view, the clip, or the scene changes', () => {
    const open = testDoc([testNode('floor', 'prim', [0, -3, 0], [boxPrim([4, 1, 4])])]);
    const walled = testDoc([testNode('wall', 'prim', [0, -5, 5], [boxPrim([10, 10, 1])])]);
    const worlds = { open: worldOf(open), walled: worldOf(walled) };
    const cast = vi.spyOn(SpatialWorld.prototype, 'raycast');
    const ask = (world: SpatialWorld, eye: [number, number, number], opts = {}) => createOcclusionTester(eye, world, opts)([0, 0, 10]);
    expect(ask(worlds.walled, [0, 0, 0])).toBe(true);
    expect(ask(worlds.walled, [0, 0, 0])).toBe(true);
    expect(cast).toHaveBeenCalledTimes(1);
    expect(ask(worlds.walled, [0, 30, 0])).toBe(false);
    expect(ask(worlds.walled, [0, 0, 0], { sliceEnabled: true, sliceY: -20 })).toBe(false);
    expect(ask(worlds.walled, [0, 0, 0], { hiddenParentBlockIds: new Set(['wall']) })).toBe(false);
    expect(ask(worlds.open, [0, 0, 0])).toBe(false);
    expect(ask(worlds.walled, [0, 0, 0])).toBe(true);
  });

  it('casts no ray on an idle frame and casts again once a wall moves', () => {
    const doc = testDoc([
      testNode('wall', 'prim', [30, 0, 0], [boxPrim([60, 30, 1])]),
      light('lamp', [0, 1, 0]),
    ]);
    const { vp } = makeGlViewport();
    vp.camera.target = [0, 1, 0];
    vp.camera.yaw = Math.PI / 2;
    vp.camera.pitch = 0.1;
    vp.camera.dist = 20;
    const cast = vi.spyOn(SpatialWorld.prototype, 'raycast');
    vp.render(doc, null);
    expect(cast.mock.calls.length).toBeGreaterThan(0);
    cast.mockClear();
    vp.render(doc, null);
    expect(cast).not.toHaveBeenCalled();
    const wall = doc.nodes['wall']!;
    vp.render({ ...doc, nodes: { ...doc.nodes, wall: { ...wall, t: [0, 0, -5] } } }, null);
    expect(cast.mock.calls.length).toBeGreaterThan(0);
    expect(cast.mock.results.some((r) => r.value !== null)).toBe(true);
    vp.dispose();
  });
});
