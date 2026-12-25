// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ProjectStore, type Arch3dMesh, type AstrolabeDocument } from '@astrolabe/core';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';
import { SceneGeometryCache } from '../src/studio/render/sceneGeometryCache.ts';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

type Rig = ReturnType<typeof makeGlViewport>;
interface SceneView {
  staticChunks: Array<{ data: object; buffers: unknown[] }>;
  dynamicBatches: Array<{ data: object; buffers: unknown[] }>;
  billboardGroups: Array<{ data: object; instanceVbo: unknown }>;
  spatialWorld: { items: Array<{ inst: Record<string, unknown> }> };
}

const sceneOf = (rig: Rig) => (rig.vp as unknown as { scene: SceneView }).scene;

/** Everything the GPU and the pick world hold, by value. */
function snapshot(rig: Rig) {
  const scene = sceneOf(rig);
  const buffer = (b: unknown) => Array.from(rig.state.data.get(b) ?? []);
  const mesh = (m: { data: object; buffers: unknown[] }) => ({ data: m.data, gpu: m.buffers.map(buffer) });
  return {
    statics: scene.staticChunks.map(mesh),
    dynamics: scene.dynamicBatches.map(mesh),
    billboards: scene.billboardGroups.map((g) => ({ data: g.data, gpu: buffer(g.instanceVbo) })),
    spatial: scene.spatialWorld.items.map((i) => i.inst),
    buffers: rig.state.liveBuffers.size,
    vaos: rig.state.liveVaos.size,
  };
}

function baseDoc(): AstrolabeDocument {
  const nodes = [];
  for (let i = 0; i < 12; i++) nodes.push(testNode(`box${i}`, 'prim', [i * 3, 0, 0], [boxPrim()]));
  for (let i = 0; i < 4; i++) nodes.push(testNode(`flat${i}`, 'flat', [i * 3, 0, 5], [{ kind: 'flat', textureArchive: 210, textureRecord: i % 2 }]));
  nodes.push(testNode('lamp', 'light', [2, 2, 2], [{ kind: 'light', radius: 8, color: '#ffffff', intensity: 1 }]));
  return testDoc(nodes);
}

describe('partial scene rebuild', () => {
  it('matches a full rebuild through selection, drag, hide, delete, and undo', () => {
    const store = new ProjectStore(baseDoc());
    const live = makeGlViewport();
    const select = (...ids: string[]) => {
      live.vp.selectedNodeId = ids[0] ?? null;
      live.vp.selectedNodeIds = new Set(ids);
    };
    const check = (step: string) => {
      const doc = store.activeDoc;
      live.vp.render(doc, null);
      const full = makeGlViewport();
      full.vp.selectedNodeId = live.vp.selectedNodeId;
      full.vp.selectedNodeIds = new Set(live.vp.selectedNodeIds);
      full.vp.render(doc, null);
      expect(snapshot(live), step).toEqual(snapshot(full));
      full.vp.dispose();
    };
    const move = (id: string, dx: number) => {
      const t = store.activeDoc.nodes[id]!.t;
      store.updateNode(id, { t: [t[0] + dx, t[1], t[2]] });
    };

    check('first build');
    select('box3');
    check('select a box');
    for (let i = 0; i < 3; i++) {
      move('box3', 0.2);
      check(`drag tick ${i}`);
    }
    select('flat1', 'box5');
    check('select a flat and a box');
    move('flat1', 0.4);
    check('drag a flat');
    store.updateNode('box7', { visible: false });
    check('hide');
    store.updateNode('box7', { visible: true });
    check('show');
    select();
    check('clear selection');
    move('box9', 1);
    check('move an unselected node');
    store.deleteNode('box3');
    check('delete a box');
    store.deleteNode('flat1');
    check('delete a flat');
    while (store.undo()) check('undo');
    check('all undone');
    live.vp.dispose();
    expect(live.state.liveBuffers.size).toBeLessThan(5);
  });

  it('uploads only the changed batches on a drag tick and a selection change', () => {
    const doc = baseDoc();
    const { vp, state } = makeGlViewport();
    const uploads = (next: AstrolabeDocument) => {
      const before = state.liveVaos;
      const held = new Set(before);
      vp.render(next, null);
      return [...state.liveVaos].filter((v) => !held.has(v)).length;
    };
    vp.render(doc, null);
    const total = state.liveVaos.size;
    vp.selectedNodeId = 'box3';
    vp.selectedNodeIds = new Set(['box3']);
    expect(uploads(doc)).toBeLessThan(total / 2);
    const node = doc.nodes['box3']!;
    const moved = { ...doc, nodes: { ...doc.nodes, box3: { ...node, t: [10, 0, 0] as [number, number, number] } } };
    expect(uploads(moved)).toBe(1);
    vp.dispose();
  });

  it('rebuilds a node when its model or its sprite size arrives', () => {
    const doc = testDoc([
      testNode('room', 'prim', [0, 0, 0], [{ kind: 'archRef', modelId: 7 }]),
      testNode('tree', 'flat', [4, 0, 0], [{ kind: 'flat', textureArchive: 504, textureRecord: 1 }]),
    ], 'arena2');
    const tri: Arch3dMesh = {
      positions: [0, 0, 0, 40, 0, 0, 0, 40, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 0, 1, 0, 0, 1],
      indices: [0, 1, 2],
      subMeshes: [{ textureArchive: 74, textureRecord: 0, startIndex: 0, primitiveCount: 1 }],
    } as unknown as Arch3dMesh;
    const cache = new SceneGeometryCache();
    collectSceneGeometry(doc, () => null, 'bunnyfall', { cache, spriteSizes: new Map() });
    const spriteSizes = new Map([['arena2:flat:504:1', { w: 3, h: 6 }]]);
    const partial = collectSceneGeometry(doc, () => tri, 'bunnyfall', { cache, spriteSizes });
    expect(partial).toEqual(collectSceneGeometry(doc, () => tri, 'bunnyfall', { spriteSizes }));
  });
});
