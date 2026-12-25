// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { Arch3dMesh } from '@astrolabe/core';
import { projectArch3dIsometric } from '../src/studio/render/archThumbRenderer.ts';
import { lookAtLH, mulMat4, perspectiveLH } from '../src/studio/render/overlayHud.ts';
import { projectPoint } from '../src/studio/render/hudPrimitives.ts';
import { computeOrbitEye } from '../src/studio/viewport/inputController.ts';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

interface LiquidScene {
  blockIndexById: Map<string, number>;
  staticChunks: Array<{ data: { key: string; blockIdx?: number; blockIndices: Float32Array } }>;
}

describe('flooded classic block water', () => {
  it('belongs to its block, so Solo Block and border hiding treat it like the block', () => {
    const cell = (x: number, waterLevel?: number) => ({ kind: 'gridCell', x, z: 0, blockName: `N000000${x}.RDB`, waterLevel });
    const doc = testDoc([
      testNode('dry', 'block', [0, 0, 0], [cell(0), boxPrim()]),
      testNode('wet', 'block', [51.2, 0, 0], [cell(1, 0), boxPrim()]),
    ]);
    const { vp } = makeGlViewport();
    vp.render(doc, null);
    const scene = (vp as unknown as { scene: LiquidScene }).scene;
    const wet = scene.blockIndexById.get('wet')!;
    expect(wet).toBeGreaterThan(0);
    const water = scene.staticChunks.filter((c) => c.data.key.startsWith('liquid:'));
    expect(water).toHaveLength(1);
    expect(water[0]!.data.blockIdx).toBe(wet);
    expect([...new Set(water[0]!.data.blockIndices)]).toEqual([wet]);
    vp.dispose();
  });
});

type P2 = readonly [number, number];
const signedArea = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);

/** The orbit camera that looks along the thumbnail's view direction (yaw 0.62, pitch 0.50). */
function thumbnailView() {
  const forward = [-Math.sin(0.62) * Math.cos(0.5), -Math.sin(0.5), -Math.cos(0.62) * Math.cos(0.5)] as const;
  const camera = { yaw: Math.atan2(forward[2], forward[0]), pitch: 0.5, dist: 400, target: [0, 0, 0] as [number, number, number], walkPos: [0, 0, 0] as [number, number, number], walkYaw: 0, walkPitch: 0 };
  const cam = computeOrbitEye(camera, false);
  return mulMat4(perspectiveLH(0.2, 1, 0.25, 1000), lookAtLH(cam.eye, cam.right, cam.up, cam.forward));
}

describe('ARCH3D thumbnail handedness', () => {
  // Two separate floor triangles, so winding, left and right, and depth order are all observable.
  const verts = [10, 0, 0, 30, 0, 0, 10, 0, 20, -10, 6, -25, -30, 6, -25, -10, 6, -35];
  const mesh = { modelId: 1, positions: new Float32Array(verts), normals: new Float32Array(0), uvs: new Float32Array(12), indices: new Uint32Array([0, 2, 1, 3, 5, 4]), subMeshes: [] } as unknown as Arch3dMesh;
  const vp = thumbnailView();
  const view = [[0, 2, 1], [3, 5, 4]].map((tri) => tri.map((i) => projectPoint(verts.slice(i * 3, i * 3 + 3) as [number, number, number], vp, 72, 72)!));
  const viewDepth = view.map((tri) => tri.reduce((sum, p) => sum + p[2], 0) / 3);

  it('draws each triangle with the winding, side, and depth order the viewport shows', () => {
    const { triangles } = projectArch3dIsometric(mesh);
    expect(triangles).toHaveLength(2);
    // Painter order: the triangle the viewport shows farther away is drawn first.
    const farFirst = viewDepth[0]! > viewDepth[1]! ? [0, 1] : [1, 0];
    triangles.forEach((thumb, i) => {
      const v = view[farFirst[i]!]!.map((p): P2 => [p[0], p[1]]);
      const t: P2[] = [[thumb.x0, thumb.y0], [thumb.x1, thumb.y1], [thumb.x2, thumb.y2]];
      expect(Math.sign(signedArea(t[0]!, t[1]!, t[2]!))).toBe(Math.sign(signedArea(v[0]!, v[1]!, v[2]!)));
      for (const k of [1, 2]) expect(Math.sign(t[k]![0] - t[0]![0])).toBe(Math.sign(v[k]![0] - v[0]![0]));
    });
  });
});
