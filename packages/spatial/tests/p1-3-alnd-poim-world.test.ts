import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  createFlatTerrainData,
  encodePoimBlob,
  encodeTerrainBlob,
  type AstrolabeDocument,
  type DocNode,
  type PoimMeshComponent,
  type StageGround,
} from '@astrolabe/core';
import { buildLandTerrainInstance, buildPoimColliderInstance, LAND_TERRAIN_INSTANCE_ID, SpatialWorld } from '@astrolabe/spatial';

const LAND_HASH = 'b'.repeat(64);
const POIM_HASH = 'c'.repeat(64);

function emptyDoc(nodes: DocNode[] = []): AstrolabeDocument {
  const doc = createBlankDungeonDocument();
  doc.nodes = Object.fromEntries(nodes.map((n) => [n.id, n]));
  doc.rootOrder = nodes.map((n) => n.id);
  doc.children = {};
  return doc;
}

/** 5x5 ALND grid, 2 m cells, baseY 1, rising 0.5 m per cell along +X. */
function landBlob(): Uint8Array {
  const data = createFlatTerrainData(5, 5, 2, 1);
  for (let z = 0; z < 5; z++) {
    for (let x = 0; x < 5; x++) data.heights[z * 5 + x] = 1 + x * 0.5;
  }
  return encodeTerrainBlob(data);
}

const LAND_GROUND: Extract<StageGround, { mode: 'land' }> = {
  mode: 'land',
  terrainBlobHash: LAND_HASH,
  config: { terrainFile: 'terrain.alnd', gridX: 5, gridZ: 5, origin: [0, 0], cellSize: 2, baseY: 1, splatPalette: [] },
};

/** Unit quad on y = 0 wound so its normal points up for floor queries. */
function quadBlob(): Uint8Array {
  return encodePoimBlob({
    name: 'Slab',
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint32Array([0, 3, 2, 0, 2, 1]),
    groups: [{ name: 'slab', materialIndex: 0, indexStart: 0, indexCount: 6 }],
  });
}

function poimNode(id: string, physicsShape: PoimMeshComponent['physicsShape']): DocNode {
  return {
    id,
    parentId: null,
    name: id,
    kind: 'poim',
    t: [10, 2, 10],
    r: [0, 0, 0],
    s: [4, 1, 4],
    components: [{ kind: 'poimMesh', assetHash: POIM_HASH, physicsShape }],
  };
}

const blobs = new Map<string, Uint8Array>([
  [LAND_HASH, landBlob()],
  [POIM_HASH, quadBlob()],
]);
const getBlob = (hash: string) => blobs.get(hash);

describe('P1.3 SpatialWorld decodes ALND terrain and POIM mesh blobs', () => {
  it('builds a land collider whose floors follow the heightmap', () => {
    const world = SpatialWorld.fromDocument(emptyDoc(), undefined, { ground: LAND_GROUND, getBlob });
    const floors = world.floorsAt(3, 3, { includeShell: true }).filter((f) => f.nodeId === LAND_TERRAIN_INSTANCE_ID);
    expect(floors).toHaveLength(1);
    expect(floors[0]!.y).toBeCloseTo(1.75, 4);
    expect(floors[0]!.normalY).toBeGreaterThan(0.65);

    const hit = world.raycast([5, 10, 5], [0, -1, 0], { includeShell: true });
    expect(hit?.nodeId).toBe(LAND_TERRAIN_INSTANCE_ID);
    expect(hit!.point[1]).toBeCloseTo(2.25, 4);
    expect(world.raycast([5, 10, 5], [0, -1, 0])).toBeNull();
    expect(world.floorsAt(20, 3, { includeShell: true }).some((f) => f.nodeId === LAND_TERRAIN_INSTANCE_ID)).toBe(false);
  });

  it('skips land terrain when the blob is missing, unreadable, or no getter is passed', () => {
    const noGetter = SpatialWorld.fromDocument(emptyDoc(), undefined, { ground: LAND_GROUND });
    expect(noGetter.floorsAt(3, 3)).toEqual([]);
    const missing = SpatialWorld.fromDocument(emptyDoc(), undefined, { ground: LAND_GROUND, getBlob: () => undefined });
    expect(missing.floorsAt(3, 3)).toEqual([]);
    expect(buildLandTerrainInstance(LAND_GROUND, new Uint8Array([1, 2, 3]))).toBeNull();
  });

  it('adds an exact triangle collider for a prim-shaped POIM mesh', () => {
    const world = SpatialWorld.fromDocument(emptyDoc([poimNode('slab', 'prim')]), undefined, { getBlob });
    const floors = world.floorsAt(12, 12);
    expect(floors.map((f) => f.nodeId)).toEqual(['slab']);
    expect(floors[0]!.y).toBeCloseTo(2, 5);
    expect(world.floorsAt(15, 12)).toEqual([]);
    const hit = world.raycast([13, 5, 11], [0, -1, 0]);
    expect(hit?.nodeId).toBe('slab');
    expect(hit?.instanceId).toBe('slab#poim');
  });

  it('uses a world AABB for box and convex shapes and adds nothing for none', () => {
    const box = buildPoimColliderInstance(poimNode('crate', 'box'), { kind: 'poimMesh', assetHash: POIM_HASH, physicsShape: 'box' }, quadBlob(), 'root');
    expect(box!.positions.length).toBe(8 * 3);
    expect(box!.bounds.min).toEqual([10, 2, 10]);
    expect(box!.bounds.max).toEqual([14, 2, 14]);
    const convex = buildPoimColliderInstance(poimNode('rock', 'convex'), { kind: 'poimMesh', assetHash: POIM_HASH, physicsShape: 'convex' }, quadBlob(), 'root');
    expect(convex!.indices.length).toBe(36);

    const world = SpatialWorld.fromDocument(emptyDoc([poimNode('crate', 'box'), poimNode('ghost', 'none')]), undefined, { getBlob });
    const ids = world.floorsAt(12, 12).map((f) => f.nodeId);
    expect(ids).toContain('crate');
    expect(ids).not.toContain('ghost');
    expect(SpatialWorld.fromDocument(emptyDoc([poimNode('slab', 'prim')])).floorsAt(12, 12)).toEqual([]);
  });

  it('stacks POIM floors above land terrain in one world', () => {
    const raised = { ...poimNode('slab', 'prim'), t: [10, 4, 10] as [number, number, number] };
    const world = SpatialWorld.fromDocument(emptyDoc([raised]), undefined, {
      ground: { ...LAND_GROUND, config: { ...LAND_GROUND.config, origin: [8, 8] } },
      getBlob,
    });
    const ys = world.floorsAt(12, 12, { includeShell: true }).map((f) => [f.nodeId, Number(f.y.toFixed(3))]);
    expect(ys).toContainEqual(['slab', 4]);
    expect(ys).toContainEqual([LAND_TERRAIN_INSTANCE_ID, 2]);
  });
});
