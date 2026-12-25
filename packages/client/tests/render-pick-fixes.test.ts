// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { IDENTITY_MAT3 } from '../src/studio/render/actionPreview.ts';
import { encodePoimBlob } from '@astrolabe/core';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const rotatingLink = { kind: 'actionLink', triggerFlag: 1, lockLevel: 0, actionFlag: 0x08, axis: 3, duration: 10, magnitude: 512, label: '' };

describe('blueprint ghost uniforms', () => {
  it('draws the ghost unrotated while a rotating door is selected', () => {
    const doc = testDoc([
      testNode('floor', 'prim', [0, -0.5, 0], [boxPrim([20, 1, 20])]),
      testNode('door', 'prim', [5, 0, 3], [boxPrim(), rotatingLink]),
    ]);
    const { vp, state } = makeGlViewport();
    vp.selectedNodeId = 'door';
    vp.selectedNodeIds = new Set(['door']);
    vp.blueprintGhost = { modelId: 67000, label: 'g', t: [12, 0, 0], rDeg: [0, 0, 0], valid: true, collides: false, worldBounds: { min: [10, 0, -2], max: [14, 3, 2] }, outgoingSockets: [] };
    vp.render(doc, null);
    const ghost = state.draws.filter((d) => d.uniforms.uAlpha === 0.44);
    expect(ghost.length).toBeGreaterThan(0);
    for (const d of ghost) {
      expect(d.uniforms.uNodeRot).toEqual(Array.from(IDENTITY_MAT3));
      expect(d.uniforms.uNodePivot).toEqual([0, 0, 0]);
    }
    vp.dispose();
  });
});

const sphereTrigger = testNode('sph', 'trigger', [0, 0, 0], [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 5, once: false }]);

describe('sphere trigger picking', () => {
  it('picks the drawn disc by its radius and not its box half extents', () => {
    const { vp } = makeGlViewport();
    vp.render(testDoc([sphereTrigger]), null);
    const at = (x: number, z: number, y = 5, dy = -1) =>
      vp.spatialWorld.raycast([x, y, z], [0, dy, 0], { includeShell: true, cullBackfaces: true })?.nodeId ?? null;
    for (const [x, z] of [[0, 0], [4.9, 0], [0, -4.9], [3, 3]] as const) {
      expect(at(x, z), `${x},${z}`).toBe('sph');
      expect(at(x, z, -5, 1), `${x},${z} from below`).toBe('sph');
    }
    for (const [x, z] of [[5.1, 0], [4, 4]] as const) expect(at(x, z), `${x},${z}`).toBeNull();
    vp.dispose();
  });

  it('labels the focused pill with the area of the disc', () => {
    const { vp, canvas } = makeGlViewport();
    const texts: string[] = [];
    const ctx = (canvas.parentElement!.children[1] as HTMLCanvasElement).getContext('2d')!;
    ctx.fillText = (t: string) => void texts.push(t);
    vp.selectedNodeId = 'sph';
    vp.camera.target = [0, 0, 0];
    vp.render(testDoc([sphereTrigger]), null);
    expect(texts.filter((t) => t.startsWith('Trigger '))).toEqual([expect.stringContaining('78.54 m2')]);
    vp.dispose();
  });
});

/** A shape 'none' imported mesh standing as a wall across the X axis. */
function ghostMeshDoc() {
  return testDoc([testNode('m', 'mesh', [0, 0, 0], [{ kind: 'poimMesh', assetHash: 'wall', physicsShape: 'none', doubleSided: true, materials: [], hiddenFaces: [] }])]);
}

describe('imported mesh with physics shape none', () => {
  const bytes = encodePoimBlob({
    name: 'wall',
    positions: new Float32Array([-2, 0, 0, 2, 0, 0, 2, 3, 0, -2, 3, 0]),
    normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1]),
    uvs: new Float32Array(8),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    groups: [{ name: 'g', materialIndex: 0, indexStart: 0, indexCount: 6 }],
  });

  it('can be hovered and picked but does not block Walk Mode', () => {
    const { vp } = makeGlViewport();
    vp.setBlobProvider(() => bytes);
    vp.render(ghostMeshDoc(), null);
    const world = vp.spatialWorld;
    expect(world.raycast([0, 1.5, -5], [0, 0, 1], { includeShell: false, includeBillboards: true })?.nodeId).toBe('m');
    expect(world.raycast([0, 1.5, -5], [0, 0, 1], { walkMode: true, includeShell: true })).toBeNull();
    expect(world.raycast([0, 1.5, -5], [0, 0, 1], { excludeEditorOnly: true, includeShell: true })).toBeNull();
    expect(world.testClearance(0, 0, 0).blocked).toBe(false);
    vp.dispose();
  });
});

describe('placement over a trigger', () => {
  it('lands on the floor and not on the trigger pick proxy', () => {
    const doc = testDoc([
      testNode('floor', 'prim', [0, -1, 0], [boxPrim([40, 1, 40])]),
      testNode('trg', 'trigger', [0, 0, 0], [{ kind: 'trigger', shape: 'box', halfExtents: [3, 1.2, 3], radius: 3, once: false }]),
    ]);
    const { vp } = makeGlViewport();
    vp.camera.target = [0, 0, 0];
    vp.camera.pitch = 1.2;
    vp.readability.sliceEnabled = false;
    vp.snapStepM = 0.05;
    vp.render(doc, null);
    expect(vp.raycastPlacementPoint(640, 360)?.[1]).toBe(0);
    vp.dispose();
  });
});
