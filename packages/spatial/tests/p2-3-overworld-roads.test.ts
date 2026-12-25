import { describe, expect, it } from 'vitest';
import { createFlatTerrainData, sampleTerrainHeight, type StageRoadSpline } from '@astrolabe/core';
import {
  applyFoundationBlendSkirt,
  bakeRoadSplineIntoTerrain,
  buildRoadSplineRibbonGeometry,
  roadSurfaceSplatIndex,
  roadSurfaceTextureRecord,
  sampleRoadSpline,
} from '../src/index.ts';

describe('P2.3 overworld road splines and smooth foundation blend skirts', () => {
  it('samples smooth Catmull-Rom curves and builds terrain-hugging ribbon geometry', () => {
    expect(roadSurfaceTextureRecord('road')).toBe(46);
    expect(roadSurfaceTextureRecord('track')).toBe(11);
    expect(roadSurfaceTextureRecord('stone')).toBe(55);
    expect(roadSurfaceSplatIndex('road')).toBe(2);
    expect(roadSurfaceSplatIndex('track')).toBe(1);
    expect(roadSurfaceSplatIndex('stone')).toBe(3);

    const road: StageRoadSpline = {
      id: 'road-main',
      name: 'King Road',
      surface: 'road',
      widthM: 4,
      blendWidthM: 3,
      points: [
        [-12, 0, -10],
        [0, 0, 0],
        [12, 0, 8],
      ],
    };
    const samples = sampleRoadSpline(road.points, 2);
    expect(samples.length).toBeGreaterThan(8);
    expect(samples[samples.length - 1]!.distM).toBeGreaterThan(25);

    const slope = (x: number, z: number) => 0.1 * x + 0.05 * z;
    const geom = buildRoadSplineRibbonGeometry(road, slope, { liftM: 0.06, tileMeters: 4, stepM: 2 });
    expect(geom.positions.length).toBe(samples.length * 5 * 3);
    expect(geom.indices.length).toBe((samples.length - 1) * 4 * 6);
    // Center crown station (column 2) hugs the sloped terrain + liftM + 0.015.
    const cx = geom.positions[2 * 3]!;
    const cy = geom.positions[2 * 3 + 1]!;
    const cz = geom.positions[2 * 3 + 2]!;
    expect(cy).toBeCloseTo(slope(cx, cz) + 0.075, 4);
    // Outward +Y winding under left-handed projection + gl.frontFace(gl.CW).
    const i0 = geom.indices[0]!;
    const i1 = geom.indices[1]!;
    const i2 = geom.indices[2]!;
    const v1x = geom.positions[i1 * 3]! - geom.positions[i0 * 3]!;
    const v1y = geom.positions[i1 * 3 + 1]! - geom.positions[i0 * 3 + 1]!;
    const v1z = geom.positions[i1 * 3 + 2]! - geom.positions[i0 * 3 + 2]!;
    const v2x = geom.positions[i2 * 3]! - geom.positions[i0 * 3]!;
    const v2y = geom.positions[i2 * 3 + 1]! - geom.positions[i0 * 3 + 1]!;
    const v2z = geom.positions[i2 * 3 + 2]! - geom.positions[i0 * 3 + 2]!;
    const crossY = v1z * v2x - v1x * v2z;
    expect(crossY).toBeGreaterThan(0);
    expect(Number.isFinite(v1y) && Number.isFinite(v2y)).toBe(true);
  });

  it('bakes road splats and applies monotonic foundation blend skirts without mutating inputs', () => {
    const base = createFlatTerrainData(33, 33, 2, 0);
    for (let z = 0; z < base.gridZ; z++) {
      for (let x = 0; x < base.gridX; x++) {
        base.heights[z * base.gridX + x] = x * 0.25;
      }
    }
    const origin: [number, number] = [-32, -32];
    const road: StageRoadSpline = {
      id: 'road-1',
      name: 'Track',
      surface: 'road',
      widthM: 4,
      blendWidthM: 4,
      points: [
        [-16, 0, 0],
        [16, 0, 0],
      ],
    };

    const baked = bakeRoadSplineIntoTerrain(base, origin, road);
    expect(baked.modifiedCells).toBeGreaterThan(0);
    expect(base.splats[16 * 33 + 16]).toBe(0);
    expect(baked.data.splats[16 * 33 + 16]).toBe(2);

    const skirted = applyFoundationBlendSkirt(
      base,
      origin,
      { minX: -4, maxX: 4, minZ: -4, maxZ: 4, targetY: 8.0 },
      6.0,
    );
    expect(skirted.modifiedCells).toBeGreaterThan(0);
    expect(sampleTerrainHeight(skirted.data, 0, 0, origin)).toBeCloseTo(8.0, 4);
    expect(sampleTerrainHeight(skirted.data, 4, 0, origin)).toBeCloseTo(8.0, 4);
    // Original terrain remains untouched (4.0 at worldX=0, x=16).
    expect(sampleTerrainHeight(base, 0, 0, origin)).not.toBeCloseTo(8.0, 1);
    const farBefore = sampleTerrainHeight(base, 20, 0, origin)!;
    const farAfter = sampleTerrainHeight(skirted.data, 20, 0, origin)!;
    expect(farAfter).toBeCloseTo(farBefore, 4);
  });
});
