// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { defaultStageAtmosphere, METRES_PER_UNIT, type Arch3dMesh, type StageEnvironment } from '@astrolabe/core';
import { AssetSource } from '../src/studio/assetSource.ts';
import { buildOverworldSurroundings } from '../src/studio/render/overworldTerrain.ts';
import { testDoc } from './support/fakeGl.ts';

const mesh = {
  modelId: 43800,
  positions: new Float32Array([0, 0, 0, 40, 0, 0, 0, 80, 0]),
  normals: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]),
  uvs: new Float32Array([0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
  subMeshes: [{ textureArchive: 321, textureRecord: 5, startIndex: 0, primitiveCount: 1 }],
} as unknown as Arch3dMesh;

describe('surroundings ARCH3D models', () => {
  it('places the entrance model with its vertices, texture, block, and tint', () => {
    const assets = new AssetSource();
    assets.getArch3dMesh = () => mesh;
    const stageEnv = { ground: { mode: 'grid' }, liquids: [], ambientZones: [], roads: [], atmosphere: defaultStageAtmosphere('dungeon') } as unknown as StageEnvironment;
    const data = buildOverworldSurroundings({ doc: testDoc([]), stageKind: 'dungeon', stageEnv, enabled: true, assets, targetId: 'bunnyfall', forkGround: assets.forkGround, arena2FolderId: null });
    const chunk = data.chunks.find((c) => c.textureKey === 'fallback:321:5')!;
    expect(chunk.positions).toHaveLength(9);
    expect(chunk.positions[3]! - chunk.positions[0]!).toBeCloseTo(40 * METRES_PER_UNIT, 3);
    expect(chunk.positions[7]! - chunk.positions[1]!).toBeCloseTo(80 * METRES_PER_UNIT, 3);
    expect([...chunk.normals.slice(0, 3)]).toEqual([0, 0, -1]);
    expect([...chunk.uvs]).toEqual([0, 0, 1, 0, 0, 1]);
    expect([...chunk.blockIndices]).toEqual([0, 0, 0]);
    expect([...chunk.tints]).toEqual(Array(9).fill(1));
    expect([...chunk.indices]).toEqual([0, 1, 2]);
  });
});
