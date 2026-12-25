// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '@astrolabe/core';
import { MESH_FLOATS, packGizmoMesh } from '../src/studio/render/gizmoPass.ts';
import { buildOverlayGizmoScene } from '../src/studio/render/overlayGeometry.ts';
import { testDoc, testNode } from './support/fakeGl.ts';

describe('near-vertical patrol legs', () => {
  it('keeps every packed chevron inside the vertex buffer', () => {
    for (const [rise, run] of [[12, 0.1], [6, 0.05], [6, 0.02], [30, 0.001]] as const) {
      for (const loopMode of ['loop', 'pingpong'] as const) {
        const points: Vec3[] = [[0, 0, 0], [5, 0, 0], [5, rise, run], [0, rise, 1]];
        const doc = testDoc([testNode('p', 'waypoint', [0, 0, 0], [{ kind: 'waypointPath', points, loop: loopMode === 'loop', loopMode, waitSec: 0, speed: 2 }])]);
        const scene = buildOverlayGizmoScene(doc, { target: [0, 0, 0], playabilityOverlay: true, subSelect: 'whole', pickedFaceTri: null, tool: 'select', ghostPreview: null, walkMode: false, selectedNodeId: null });
        for (const t of [0, 0.4, 1.1]) {
          const mesh = packGizmoMesh(scene.tris, scene.ribbons, t);
          expect(mesh.count * MESH_FLOATS, `${rise}/${run} ${loopMode} t=${t}`).toBeLessThanOrEqual(mesh.data.length);
          expect(mesh.arrows).toBeGreaterThan(0);
        }
      }
    }
  });
});
