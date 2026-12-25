import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  unpackAstrolabeProjectV4,
  viewStage,
  type AstrolabeDocument,
} from '@astrolabe/core';
import {
  computeBounds,
  extractBlockPortals,
  findBlockStitchCandidates,
  SpatialWorld,
  TriangleBvh,
  type SpatialMeshInstance,
} from '../src/index.ts';

function makeQuadInstance(
  id: string,
  nodeId: string,
  y: number,
  size = 10,
  faceIdx = 0,
): SpatialMeshInstance {
  const h = size * 0.5;
  const positions = new Float32Array([
    -h, y, -h,
     h, y, -h,
     h, y,  h,
    -h, y,  h,
  ]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
  return {
    id,
    nodeId,
    parentBlockId: 'root-room',
    positions,
    indices,
    bounds: computeBounds(positions),
    faceIndexByTri: [faceIdx, faceIdx],
  };
}

function makeWallInstance(
  id: string,
  nodeId: string,
  centerX: number,
  thicknessX: number,
  height = 3.5,
  depthZ = 12,
): SpatialMeshInstance {
  const x0 = centerX - thicknessX * 0.5;
  const x1 = centerX + thicknessX * 0.5;
  const z0 = -depthZ * 0.5;
  const z1 = depthZ * 0.5;
  const positions = new Float32Array([
    x0, 0, z0, x0, 0, z1, x0, height, z1, x0, height, z0,
    x1, 0, z0, x1, 0, z1, x1, height, z1, x1, height, z0,
  ]);
  const indices = new Uint32Array([
    0, 1, 2, 0, 2, 3,
    4, 6, 5, 4, 7, 6,
  ]);
  return {
    id,
    nodeId,
    parentBlockId: 'root-room',
    positions,
    indices,
    bounds: computeBounds(positions),
  };
}

describe('@astrolabe/spatial BVH, multi-floor clearance, and classic portals', () => {
  it('excludes sliced roof geometry in TriangleBvh and SpatialWorld raycast', () => {
    const roof = makeQuadInstance('roof', 'roof-node', 10, 10, 1);
    const floor = makeQuadInstance('floor', 'floor-node', 0, 10, 0);
    const roofBvh = new TriangleBvh(roof.positions, roof.indices);

    expect(roofBvh.raycast([0, 20, 0], [0, -1, 0])?.point[1]).toBeCloseTo(10, 3);
    expect(roofBvh.raycast([0, 20, 0], [0, -1, 0], { maxY: 6 })).toBeNull();

    const spatial = new SpatialWorld([roof, floor]);
    const unsliced = spatial.raycast([0, 20, 0], [0, -1, 0], { sliceEnabled: false, sliceY: 6 });
    expect(unsliced?.nodeId).toBe('roof-node');

    const sliced = spatial.raycast([0, 20, 0], [0, -1, 0], { sliceEnabled: true, sliceY: 6 });
    expect(sliced?.nodeId).toBe('floor-node');
    expect(sliced?.point[1]).toBeCloseTo(0, 3);
  });

  it('separates multi-story floors and picks an interior walk spawn below the exterior roof', () => {
    const spatial = new SpatialWorld([
      makeQuadInstance('f0', 'floor-0', 0, 16),
      makeQuadInstance('f1', 'floor-1', 6.4, 16),
      makeQuadInstance('f2', 'floor-2', 12.8, 16),
    ]);
    const floors = spatial.floorsAt(0, 0);
    expect(floors.map((f) => Number(f.y.toFixed(1)))).toEqual([12.8, 6.4, 0]);

    const doc: AstrolabeDocument = createTwoRoomCryptFixture();
    // From high orbit above roof (y = 12.8), walk spawn drops inside beneath the roof (6.4 or 0), not roof top!
    const spawnRes = spatial.findWalkSpawn(doc, [0, 30, 0], [0, 6.4, 0]);
    expect(spawnRes.grounded).toBe(true);
    expect(spawnRes.pos[1]).toBeLessThan(12.8);
    expect(spawnRes.source).toBe('interior-floor');

    // When target/eye sit outside geometry, falls back cleanly to spawn marker.
    const fallbackSpawn = spatial.findWalkSpawn(doc, [200, 30, 200], [200, 5, 200]);
    expect(fallbackSpawn.source).toBe('spawn');
  });

  it('substeps 0.9m wheel movement against a thin 0.25m wall without tunneling', () => {
    const floor = makeQuadInstance('floor', 'floor-node', 0, 20);
    const thinWall = makeWallInstance('wall', 'wall-node', 2.0, 0.25, 3.5, 16);
    const spatial = new SpatialWorld([floor, thinWall]);

    const swept = spatial.sweepHorizontalStep([1.45, 1.65, 0], 0.9, 0, {
      eyeHeight: 1.65,
      radius: 0.34,
      maxSubstep: 0.28,
    });
    expect(swept.blocked).toBe(true);
    // Player X must stay strictly on the starting side of the wall center (never tunneling past x = 2.0)
    expect(swept.pos[0]).toBeLessThan(1.8);
  });

  it('computes named multi-level floor bookmarks and extracts classic portals on Woodcroft Reliquary', async () => {
    const wrPath = path.resolve(__dirname, '../../../exports/woodcroft-reliquary-classic/woodcroft-reliquary.astrolabe');
    const bytes = new Uint8Array(fs.readFileSync(wrPath));
    const doc = viewStage((await unpackAstrolabeProjectV4(bytes)).project);

    const spatial = SpatialWorld.fromDocument(doc);
    const bookmarks = spatial.computeFloorBookmarks(doc);
    expect(bookmarks.length).toBeGreaterThanOrEqual(2);
    expect(bookmarks[0]!.label).toMatch(/^Level 1 /);
    expect(bookmarks[0]!.sliceY).toBeCloseTo(bookmarks[0]!.floorY + 2.8, 1);

    const wing1Portals = extractBlockPortals(doc, 'cell-0-n0000004', spatial);
    expect(wing1Portals.length).toBeGreaterThan(0);

    const occupiedWest = findBlockStitchCandidates(
      doc,
      'cell-2-w0000011',
      'W',
      ['N0000001.RDB', 'B0000007.RDB', 'W0000005.RDB'],
    );
    expect(occupiedWest).toEqual([]);

    const openEast = findBlockStitchCandidates(
      doc,
      'cell-9-b0000004',
      'E',
      ['N0000001.RDB', 'B0000007.RDB', 'W0000005.RDB'],
    );
    expect(openEast.length).toBeGreaterThan(0);
    expect(openEast[0]!.gridX).toBe(3);
    expect(openEast[0]!.gridZ).toBe(1);
  });

  it('finds stitch candidates onto an unoccupied neighbor cell', () => {
    const doc = createTwoRoomCryptFixture();
    // Add room-a-entry East stitch when East is already occupied? Wait: two-room-crypt has room-a at (0,0) and room-b at (1,0). North (0,-1) is open!
    const northCands = findBlockStitchCandidates(doc, 'room-a-entry', 'N', ['N0000001.RDB', 'B0000006.RDB']);
    expect(northCands.length).toBe(2);
    expect(northCands[0]!.blockName).toBe('N0000001.RDB');
    expect(northCands[0]!.gridX).toBe(0);
    expect(northCands[0]!.gridZ).toBe(-1);

    // East cell (1,0) already occupied -> returns []
    const eastCands = findBlockStitchCandidates(doc, 'room-a-entry', 'E', ['N0000001.RDB']);
    expect(eastCands).toEqual([]);
  });
});
