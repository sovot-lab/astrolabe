import {
  decodeTerrainBlob,
  listAllNodes,
  RMB_BLOCK_METRES,
  sampleTerrainHeight,
  type AstrolabeDocument,
  type RmbBlockData,
  type StageEnvironment,
} from '@astrolabe/core';
import {
  buildRoadSplineRibbonGeometry,
  climateGroundArchive,
  computeBounds,
  roadSurfaceTextureRecord,
  type SpatialMeshInstance,
} from '@astrolabe/spatial';
import type { StaticChunkData } from './chunkBatcher.ts';
import { buildLandTerrainChunks } from './terrainMeshBuilder.ts';

const GROUND_RECORD_LIMIT = 56;
const TILE_METRES = RMB_BLOCK_METRES / 16;

// Matches Bunnyfall arenaFloor.js LAY[(isRotated ? 1 : 0) + (isFlipped ? 2 : 0)].
const TILE_UV_LAY: ReadonlyArray<(s: number, t: number) => [number, number]> = [
  (s, t) => [s, t],
  (s, t) => [t, 1 - s],
  (s, t) => [1 - s, 1 - t],
  (s, t) => [1 - t, s],
];

const QUAD_CORNERS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/** Maps normalized tile coordinates to top-down RGBA UVs with half-texel inset matching live ground parity. */
export function mapGroundTileUv(
  s: number,
  t: number,
  isRotated: boolean,
  isFlipped: boolean,
  inset = 0.5 / 64,
): [number, number] {
  const layIdx = (isRotated ? 1 : 0) + (isFlipped ? 2 : 0);
  const [u, v] = TILE_UV_LAY[layIdx]!(s, t);
  const span = 1 - 2 * inset;
  return [inset + u * span, 1 - (inset + v * span)];
}

interface TileChunkAcc {
  record: number;
  pos: number[];
  norm: number[];
  uv: number[];
  blockIdx: number[];
  tint: number[];
  idx: number[];
}

function appendRmbBlockTiles(
  byRecord: Map<number, TileChunkAcc>,
  rmb: RmbBlockData,
  originX: number,
  originZ: number,
  bIdx: number,
): void {
  const tiles = rmb.fldHeader.groundData.groundTiles;
  for (let ty = 0; ty < 16; ty++) {
    for (let tx = 0; tx < 16; tx++) {
      const tile = tiles[tx]?.[15 - ty];
      if (!tile) continue;
      const rec = tile.textureRecord >= GROUND_RECORD_LIMIT ? 2 : tile.textureRecord;
      let acc = byRecord.get(rec);
      if (!acc) {
        acc = { record: rec, pos: [], norm: [], uv: [], blockIdx: [], tint: [], idx: [] };
        byRecord.set(rec, acc);
      }
      const base = acc.pos.length / 3;
      for (const [s, t] of QUAD_CORNERS) {
        const [u, v] = mapGroundTileUv(s, t, tile.isRotated, tile.isFlipped);
        acc.pos.push(originX + (tx + s) * TILE_METRES, 0, originZ + (ty + t) * TILE_METRES);
        acc.norm.push(0, 1, 0);
        acc.uv.push(u, v);
        acc.blockIdx.push(bIdx);
        acc.tint.push(1, 1, 1);
      }
      // Outward +Y winding: front-facing under left-handed projection + gl.frontFace(gl.CW).
      acc.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
}

function createBlockFloorSpatial(
  id: string,
  nodeId: string,
  parentBlockId: string,
  cx: number,
  y: number,
  cz: number,
  halfW: number,
  halfD: number,
): SpatialMeshInstance {
  const positions = new Float32Array([
    cx - halfW, y, cz - halfD,
    cx - halfW, y, cz + halfD,
    cx + halfW, y, cz + halfD,
    cx + halfW, y, cz - halfD,
  ]);
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
  return {
    id,
    nodeId,
    parentBlockId,
    positions,
    indices,
    bounds: computeBounds(positions),
    isShellOrCeiling: true,
  };
}

/** Synthesizes batched outward-wound ground geometry and walkable floor colliders for exterior stages. */
export function buildStageGroundChunks(
  doc: AstrolabeDocument,
  env: StageEnvironment | null,
  getRmbBlock: (blockName: string, snapshotKey?: string) => RmbBlockData | null,
  getBlob?: (hash: string) => Uint8Array | undefined,
): { chunks: StaticChunkData[]; spatial: SpatialMeshInstance[] } {
  const chunks: StaticChunkData[] = [];
  const spatial: SpatialMeshInstance[] = [];
  const archive = climateGroundArchive(env?.atmosphere.skybox);
  const mode = doc.assetMode;
  const fallbackParent = doc.rootOrder[0] ?? '__stage_ground__';

  const rmbNodes: Array<{ id: string; blockName: string; gridX: number; gridZ: number; snapshotKey?: string }> = [];
  for (const n of listAllNodes(doc)) {
    if (n.visible === false) continue;
    const ref = n.components.find((c) => c.kind === 'rmbBlockRef');
    if (ref && ref.kind === 'rmbBlockRef') {
      rmbNodes.push({ id: n.id, blockName: ref.blockName, gridX: ref.gridX, gridZ: ref.gridZ, snapshotKey: ref.snapshotKey });
    }
  }

  const appendRoadRibbons = (outChunks: StaticChunkData[], sampleY: (x: number, z: number) => number) => {
    const roads = env?.roads;
    if (!roads || roads.length === 0) return;
    for (const road of roads) {
      if (!road.points || road.points.length < 2) continue;
      const geom = buildRoadSplineRibbonGeometry(road, sampleY, { liftM: 0.06, tileMeters: 4.0 });
      if (geom.indices.length === 0) continue;
      const rec = roadSurfaceTextureRecord(road.surface);
      const textureKey = `${mode}:${archive}:${rec}`;
      const vCount = geom.positions.length / 3;
      const tints = new Float32Array(vCount * 3);
      for (let i = 0; i < vCount; i++) {
        tints[i * 3] = 1;
        tints[i * 3 + 1] = 1;
        tints[i * 3 + 2] = 1;
      }
      outChunks.push({
        key: `road-spline:${road.id}:${textureKey}`,
        textureKey,
        archive,
        record: rec,
        texelUv: false,
        alpha: 1,
        emissive: 0,
        isShellOrCeiling: false,
        editorOnly: false,
        walkOnly: false,
        positions: geom.positions,
        normals: geom.normals,
        uvs: geom.uvs,
        blockIndices: new Float32Array(vCount),
        tints,
        indices: geom.indices,
      });
    }
  };

  if (env?.ground.mode === 'rmbTiles' || rmbNodes.length > 0) {
    const byRecord = new Map<number, TileChunkAcc>();
    let blockIdx = 0;
    for (const rn of rmbNodes) {
      const bIdx = doc.rootOrder.indexOf(rn.id);
      const useIdx = bIdx >= 0 ? bIdx : blockIdx++;
      const ox = rn.gridX * RMB_BLOCK_METRES;
      const oz = rn.gridZ * RMB_BLOCK_METRES;
      const rmb = getRmbBlock(rn.blockName, rn.snapshotKey);
      if (rmb) {
        appendRmbBlockTiles(byRecord, rmb, ox, oz, useIdx);
      } else {
        // Fallback textured 16x16 grass patch if ARENA2 is disconnected.
        const acc = byRecord.get(2) ?? { record: 2, pos: [], norm: [], uv: [], blockIdx: [], tint: [], idx: [] };
        byRecord.set(2, acc);
        const base = acc.pos.length / 3;
        const pts: Array<[number, number, number, number]> = [
          [ox, oz, 0, 0],
          [ox + RMB_BLOCK_METRES, oz, 16, 0],
          [ox + RMB_BLOCK_METRES, oz + RMB_BLOCK_METRES, 16, 16],
          [ox, oz + RMB_BLOCK_METRES, 0, 16],
        ];
        for (const [px, pz, u, v] of pts) {
          acc.pos.push(px, 0, pz);
          acc.norm.push(0, 1, 0);
          acc.uv.push(u, v);
          acc.blockIdx.push(useIdx);
          acc.tint.push(1, 1, 1);
        }
        acc.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
      spatial.push(
        createBlockFloorSpatial(
          `__rmb_ground__:${rn.id}`,
          rn.id,
          rn.id,
          ox + RMB_BLOCK_METRES * 0.5,
          0,
          oz + RMB_BLOCK_METRES * 0.5,
          RMB_BLOCK_METRES * 0.5,
          RMB_BLOCK_METRES * 0.5,
        ),
      );
    }

    for (const acc of byRecord.values()) {
      const textureKey = `${mode}:${archive}:${acc.record}`;
      chunks.push({
        key: `rmb-ground:${textureKey}`,
        textureKey,
        archive,
        record: acc.record,
        texelUv: false,
        alpha: 1,
        emissive: 0,
        isShellOrCeiling: true,
        editorOnly: false,
        walkOnly: false,
        positions: new Float32Array(acc.pos),
        normals: new Float32Array(acc.norm),
        uvs: new Float32Array(acc.uv),
        blockIndices: new Float32Array(acc.blockIdx),
        tints: new Float32Array(acc.tint),
        indices: new Uint32Array(acc.idx),
      });
    }
    appendRoadRibbons(chunks, () => 0);
    return { chunks, spatial };
  }

  if (env?.ground.mode === 'land') {
    const landBlob = getBlob?.(env.ground.terrainBlobHash);
    const built = buildLandTerrainChunks(env.ground, landBlob, {
      assetMode: mode,
      archive,
      record: 2,
      parentBlockId: fallbackParent,
    });
    if (env.roads?.length && landBlob) {
      try {
        const landData = decodeTerrainBlob(landBlob);
        const orig = env.ground.config.origin;
        appendRoadRibbons(built.chunks, (x, z) => sampleTerrainHeight(landData, x, z, orig) ?? landData.baseY);
      } catch {
        appendRoadRibbons(built.chunks, () => env.ground.mode === 'land' ? env.ground.config.baseY : 0);
      }
    }
    return built;
  }

  if (env?.ground.mode === 'groundSnap') {
    const half = Math.max(4, env.ground.padHalfExtentM);
    const padY = env.ground.padY;
    const uvSpan = (half * 2) / TILE_METRES;
    const rec = 2;
    const textureKey = `${mode}:${archive}:${rec}`;
    const positions = new Float32Array([
      -half, padY, -half,
       half, padY, -half,
       half, padY,  half,
      -half, padY,  half,
    ]);
    const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const uvs = new Float32Array([0, 0, uvSpan, 0, uvSpan, uvSpan, 0, uvSpan]);
    const blockIndices = new Float32Array([0, 0, 0, 0]);
    const tints = new Float32Array([0.92, 0.94, 0.90, 0.92, 0.94, 0.90, 0.92, 0.94, 0.90, 0.92, 0.94, 0.90]);
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
    chunks.push({
      key: `ground-snap:${textureKey}`,
      textureKey,
      archive,
      record: rec,
      texelUv: false,
      alpha: 1,
      emissive: 0,
      isShellOrCeiling: true,
      editorOnly: false,
      walkOnly: false,
      positions,
      normals,
      uvs,
      blockIndices,
      tints,
      indices,
    });
    spatial.push(createBlockFloorSpatial('__stage_ground__', '__stage_ground__', fallbackParent, 0, padY, 0, half, half));
    appendRoadRibbons(chunks, () => padY);
  }

  return { chunks, spatial };
}
