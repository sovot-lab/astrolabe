import {
  createFlatTerrainData,
  encodeTerrainBlob,
  type BlobStore,
  type StageGround,
  type TerrainBlobData,
} from '@astrolabe/core';
import { DEFAULT_SPLAT_PALETTE } from '@astrolabe/spatial';
import { sha256HexSync } from './sha256.ts';

/** Stores a flat 33x33 heightmap and returns the land ground that points at it. */
export function createSculptableGround(blobs: BlobStore): { ground: StageGround; hash: string; data: TerrainBlobData } {
  const data = createFlatTerrainData(33, 33, 2, 0);
  const bytes = encodeTerrainBlob(data);
  const hash = sha256HexSync(bytes);
  blobs.putSyncHash(hash, bytes);
  const ground: StageGround = {
    mode: 'land',
    config: {
      terrainFile: 'terrain.alnd',
      gridX: data.gridX,
      gridZ: data.gridZ,
      origin: [-32, -32],
      cellSize: data.cellSize,
      baseY: data.baseY,
      splatPalette: DEFAULT_SPLAT_PALETTE.map((entry) => ({
        name: entry.name,
        dfTexture: [entry.dfTexture[0], entry.dfTexture[1]] as [number, number],
        tileMeters: entry.tileMeters,
      })),
    },
    terrainBlobHash: hash,
  };
  return { ground, hash, data };
}
