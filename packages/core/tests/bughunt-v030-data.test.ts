import { describe, expect, it } from 'vitest';
import {
  BlobStore,
  createFlatTerrainData,
  createTwoRoomCryptFixture,
  encodeTerrainBlob,
  migrateDocumentToV4,
  packAstrolabeProjectV4,
  sha256Hex,
  unpackAstrolabeProjectV4,
  type AstrolabeProjectV4,
  type StageLandConfig,
} from '@astrolabe/core';

async function authoredProject(): Promise<{ project: AstrolabeProjectV4; blobs: BlobStore; terrain: string; mesh: string }> {
  const project = migrateDocumentToV4(createTwoRoomCryptFixture());
  const blobs = new BlobStore();
  const terrain = await blobs.put(encodeTerrainBlob(createFlatTerrainData(5, 5, 2, 1)));
  const mesh = await blobs.put(new Uint8Array([9, 8, 7, 6, 5]));
  const stage = project.stages[project.entryStageId]!;
  const config = { gridX: 5, gridZ: 5, cellSize: 2, origin: [0, 0], splatPalette: [] } as unknown as StageLandConfig;
  stage.environment.ground = { mode: 'land', config, terrainBlobHash: terrain };
  const nodeId = Object.keys(stage.nodes)[0]!;
  stage.nodes[nodeId]!.components.push({ kind: 'poimMesh', assetHash: mesh, physicsShape: 'none' });
  return { project, blobs, terrain, mesh };
}

describe('C-P0-01 pack closure derives from stage references', () => {
  it('round-trips authored terrain and custom mesh blobs without project.assets entries', async () => {
    const { project, blobs, terrain, mesh } = await authoredProject();
    expect(Object.keys(project.assets)).toEqual([]);
    const bytes = await packAstrolabeProjectV4(project, blobs);
    const reopened = await unpackAstrolabeProjectV4(bytes);
    expect(reopened.blobs.keys()).toEqual([terrain, mesh].sort());
    expect(reopened.project.assets[terrain]).toMatchObject({ kind: 'land' });
    expect(reopened.project.assets[mesh]).toMatchObject({ kind: 'poim', byteLength: 5 });
    expect(await sha256Hex(reopened.blobs.get(mesh)!)).toBe(mesh);
    const again = await unpackAstrolabeProjectV4(await packAstrolabeProjectV4(reopened.project, reopened.blobs));
    expect(again.blobs.keys()).toEqual(reopened.blobs.keys());
  });

  it('fails loudly when a referenced blob is missing from the source', async () => {
    const { project, blobs, mesh } = await authoredProject();
    blobs.delete(mesh);
    await expect(packAstrolabeProjectV4(project, blobs)).rejects.toThrow(/Missing required asset blob/);
  });
});
