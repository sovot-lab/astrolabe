import { describe, expect, it } from 'vitest';
import { createFlatTerrainData, type StageRoadSpline } from '@astrolabe/core';
import { bakeRoadSplineIntoTerrain, roadSurfaceSplatIndex, sampleRoadSpline } from '@astrolabe/spatial';

const road = (points: StageRoadSpline['points'], widthM = 1): StageRoadSpline => ({ id: 'r', name: 'Lane', surface: 'stone', widthM, blendWidthM: 1, points });

describe('a road narrower than a terrain cell', () => {
  const lanes: Array<[string, StageRoadSpline['points']]> = [
    ['straight between grid lines', [[-20, 0, 1.1], [0, 0, 1.1], [20, 0, 1.1]]],
    ['diagonal', [[-20, 0, -17], [0, 0, 0.9], [20, 0, 19]]],
    ['curved', [[-20, 0, 5], [-4, 0, -9], [9, 0, 8], [20, 0, -3]]],
  ];
  for (const [name, points] of lanes) {
    it(`is painted without a gap (${name})`, () => {
      const cellSize = 2;
      const data = createFlatTerrainData(33, 33, cellSize, 0);
      const origin: [number, number] = [-32, -32];
      const baked = bakeRoadSplineIntoTerrain(data, origin, road(points)).data;
      const painted = roadSurfaceSplatIndex('stone');
      for (const s of sampleRoadSpline(points, 0.5)) {
        const [gx, gz] = [Math.round((s.x - origin[0]) / cellSize), Math.round((s.z - origin[1]) / cellSize)];
        expect(baked.splats[gz * 33 + gx], `${s.x.toFixed(1)}, ${s.z.toFixed(1)}`).toBe(painted);
      }
    });
  }

  it('does not widen a road that already covers its cells', () => {
    const data = createFlatTerrainData(33, 33, 2, 0);
    const baked = bakeRoadSplineIntoTerrain(data, [-32, -32], road([[-20, 0, 0], [0, 0, 0], [20, 0, 0]], 6)).data;
    const column = [...Array(33).keys()].filter((gz) => baked.splats[gz * 33 + 16] === roadSurfaceSplatIndex('stone'));
    expect(column).toEqual([15, 16, 17]);
  });
});
