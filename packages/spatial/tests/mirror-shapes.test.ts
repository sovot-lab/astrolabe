import { describe, expect, it } from 'vitest';
import { buildPrimMesh, fileRotToMat3, type DocNode, type PrimComponent, type Vec3 } from '@astrolabe/core';
import { mirrorNodesAcrossAxis, type BatchMirrorAxis } from '@astrolabe/spatial';

const base: Omit<PrimComponent, 'shape'> = { kind: 'prim', size: [4, 2, 3], textureArchive: 119, textureRecord: 0 };

function primNode(prim: PrimComponent, yaw: number, id = 'p'): DocNode {
  return { id, parentId: null, name: id, kind: 'prim', t: [3, 0, -2], r: [0, yaw, 0], s: [1, 1, 1], components: [prim] };
}

/** World-space faces as sorted corner lists, each with the face's texture record. */
function faces(node: DocNode, reflect?: { axis: BatchMirrorAxis }): string[] {
  const mesh = buildPrimMesh(node.components[0] as PrimComponent);
  const m = fileRotToMat3(node.r);
  const world = mesh.points.map((p): Vec3 => {
    const v = [0, 1, 2].map((k) => (m[k * 3]! * p[0] + m[k * 3 + 1]! * p[1] + m[k * 3 + 2]! * p[2]) / 40 + node.t[k]!) as Vec3;
    // A single node mirrors across its own position.
    if (reflect) v[reflect.axis === 'x' ? 0 : 2] = 2 * node.t[reflect.axis === 'x' ? 0 : 2] - v[reflect.axis === 'x' ? 0 : 2];
    return v;
  });
  return mesh.faces
    .map((f) => `${f.texture![1]}:${f.points.map((i) => world[i]!.map((x) => (Math.round(x * 20) / 20 + 0).toFixed(2)).join(',')).sort().join(' ')}`)
    .sort();
}

const shapes: Array<[string, PrimComponent]> = [
  ['wedge', { ...base, shape: 'wedge' }],
  ['twisted sheared wedge', { ...base, shape: 'wedge', twist: 30, shear: [0.5, 0.25] }],
  ['sheared box with a face texture', { ...base, shape: 'box', shear: [0.5, 0], faceTextures: { 3: [119, 7] } }],
  ['twisted tapered box', { ...base, shape: 'box', twist: 45, taper: [0.5, 0] }],
  ['sliced cylinder', { ...base, shape: 'cylinder', slice: [0, 90] }],
  ['sheared prism', { ...base, shape: 'prism', shear: [0.3, 0.6] }],
  ['archway', { ...base, shape: 'archway', shear: [0.4, 0] }],
];

describe('mirroring prim shapes', () => {
  for (const [label, prim] of shapes) {
    for (const axis of ['x', 'z'] as const) {
      it(`reflects a ${label} across ${axis.toUpperCase()}`, () => {
        const node = primNode(prim, 256);
        const m = mirrorNodesAcrossAxis([node], axis)[node.id]!;
        expect(faces({ ...node, t: m.t, r: m.r, components: m.components ?? node.components })).toEqual(faces(node, { axis }));
        expect(m.rotatedOnly).toBeUndefined();
      });
    }
  }
});
