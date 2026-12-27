import { decodeTerrainBlob, RMB_BLOCK_METRES, type DocNode, type FlatComponent, type StageGround, type Vec3 } from '@astrolabe/core';
import { jsonFile } from '../sharedPasses.ts';
import type { CompiledOutputFile } from '../types.ts';

const RMB_DIM = 4096;
const UNITS_PER_M = 40;
const PROPS_OFFSET_Y = -4;
const TILE_SIZE_M = RMB_BLOCK_METRES / 16;
const MAX_GRID = 8;
const SPLAT_TO_GROUND_REC = [2, 1, 46, 0] as const;

interface RmbCellBucket {
  gx: number;
  gz: number;
  name: string;
  models: Array<Record<string, unknown>>;
  flats: Array<Record<string, unknown>>;
  groundTiles: Array<{ TileBitfield: number; TextureRecord: number; IsRotated: boolean; IsFlipped: boolean }>;
}

/**
 * Packs custom exterior Models/7xxxxxx.json placements and billboard flats into W x H
 * WorldData/*.RMB.json blocks so Bunnyfall renders a seamless open world with zero loading screens.
 */
export class ExteriorMeshRmbGrid {
  readonly width: number;
  readonly height: number;
  private readonly cells: RmbCellBucket[];

  constructor(
    prefix: string,
    ground: StageGround | undefined,
    getBlob?: (hash: string) => Uint8Array | undefined,
  ) {
    const cfg = ground?.mode === 'land' ? ground.config : undefined;
    const spanX = cfg ? (cfg.gridX - 1) * cfg.cellSize : RMB_BLOCK_METRES;
    const spanZ = cfg ? (cfg.gridZ - 1) * cfg.cellSize : RMB_BLOCK_METRES;
    this.width = Math.max(1, Math.min(MAX_GRID, Math.ceil(spanX / RMB_BLOCK_METRES)));
    this.height = Math.max(1, Math.min(MAX_GRID, Math.ceil(spanZ / RMB_BLOCK_METRES)));

    const rawBlob = ground?.mode === 'land' && ground.terrainBlobHash && getBlob
      ? getBlob(ground.terrainBlobHash)
      : undefined;
    const terrain = rawBlob ? decodeTerrainBlob(rawBlob) : null;
    const pfx = prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 4).padEnd(4, 'X');

    this.cells = [];
    for (let gz = 0; gz < this.height; gz++) {
      for (let gx = 0; gx < this.width; gx++) {
        const name = `${pfx}${String(gz).padStart(2, '0')}${String(gx).padStart(2, '0')}.RMB`;
        const groundTiles: RmbCellBucket['groundTiles'] = [];
        for (let ty = 0; ty < 16; ty++) {
          for (let tx = 0; tx < 16; tx++) {
            let rec = 2;
            if (terrain && cfg) {
              const wx = gx * RMB_BLOCK_METRES + (tx + 0.5) * TILE_SIZE_M;
              const wz = gz * RMB_BLOCK_METRES + (ty + 0.5) * TILE_SIZE_M;
              const sx = Math.max(0, Math.min(terrain.gridX - 1, Math.round((wx - cfg.origin[0]) / cfg.cellSize)));
              const sz = Math.max(0, Math.min(terrain.gridZ - 1, Math.round((wz - cfg.origin[1]) / cfg.cellSize)));
              const splat = terrain.splats[sz * terrain.gridX + sx] ?? 0;
              rec = SPLAT_TO_GROUND_REC[splat] ?? 2;
            }
            groundTiles.push({ TileBitfield: rec, TextureRecord: rec, IsRotated: false, IsFlipped: false });
          }
        }
        this.cells.push({ gx, gz, name, models: [], flats: [], groundTiles });
      }
    }
  }

  private bucketAt(pos: Vec3): RmbCellBucket {
    const gx = Math.max(0, Math.min(this.width - 1, Math.floor(pos[0] / RMB_BLOCK_METRES)));
    const gz = Math.max(0, Math.min(this.height - 1, Math.floor(pos[2] / RMB_BLOCK_METRES)));
    return this.cells[gz * this.width + gx]!;
  }

  addModel(modelId: number, pos: Vec3, rot?: readonly [number, number, number]): string {
    const b = this.bucketAt(pos);
    const lx = pos[0] - b.gx * RMB_BLOCK_METRES;
    const lz = pos[2] - b.gz * RMB_BLOCK_METRES;
    b.models.push({
      ObjectId1: modelId,
      ObjectId2: modelId,
      ModelId: String(modelId),
      ModelIdNum: modelId,
      ObjectType: 0,
      XPos1: 0,
      YPos1: 0,
      ZPos1: 0,
      XPos: Math.round(lx * UNITS_PER_M),
      YPos: Math.round(-pos[1] * UNITS_PER_M),
      ZPos: Math.round(lz * UNITS_PER_M),
      XRotation: rot ? Math.round(-rot[0] * (512 / 90)) : 0,
      YRotation: rot ? Math.round(-rot[1] * (512 / 90)) : 0,
      ZRotation: rot ? Math.round(-rot[2] * (512 / 90)) : 0,
    });
    return `WorldData/${b.name}.json`;
  }

  addFlat(node: DocNode, flat: FlatComponent): string {
    const b = this.bucketAt(node.t);
    const lx = node.t[0] - b.gx * RMB_BLOCK_METRES;
    const lz = node.t[2] - b.gz * RMB_BLOCK_METRES;
    b.flats.push({
      Position: b.flats.length,
      XPos: Math.round(lx * UNITS_PER_M),
      YPos: Math.round(-node.t[1] * UNITS_PER_M + PROPS_OFFSET_Y),
      ZPos: Math.round(lz * UNITS_PER_M - RMB_DIM),
      TextureBitfield: ((flat.textureArchive << 7) | (flat.textureRecord & 0x7f)) & 0xffff,
      TextureArchive: flat.textureArchive,
      TextureRecord: flat.textureRecord,
      FactionID: 0,
      Flags: 0,
    });
    return `WorldData/${b.name}.json`;
  }

  exteriorBlocks(): { width: number; height: number; blockNames: string[] } {
    return {
      width: this.width,
      height: this.height,
      blockNames: this.cells.map((c) => c.name),
    };
  }

  files(): CompiledOutputFile[] {
    const emptyHalf = {
      Header: { Num3dObjectRecords: 0, NumFlatObjectRecords: 0, NumSection3Records: 0, NumPeopleRecords: 0, NumDoorRecords: 0 },
      Block3dObjectRecords: [],
      BlockFlatObjectRecords: [],
      BlockSection3Records: [],
      BlockPeopleRecords: [],
      BlockDoorRecords: [],
    };
    const emptyScenery = Array.from({ length: 256 }, () => ({ TextureRecord: -1 }));
    return this.cells.map((b, idx) => jsonFile(`WorldData/${b.name}.json`, {
      Position: idx,
      Index: 9000 + idx,
      Name: b.name,
      Type: 'Rmb',
      RmbBlock: {
        FldHeader: {
          Name: b.name,
          BuildingDataList: [],
          GroundData: {
            Header: [0, 0, 0, 0],
            GroundTiles: b.groundTiles,
            GroundScenery: emptyScenery,
          },
          AutoMapData: new Array(4096).fill(0),
        },
        SubRecords: [{
          XPos: 0,
          ZPos: RMB_DIM,
          YRotation: 0,
          Exterior: {
            Header: { Num3dObjectRecords: b.models.length, NumFlatObjectRecords: 0, NumSection3Records: 0, NumPeopleRecords: 0, NumDoorRecords: 0 },
            Block3dObjectRecords: b.models,
            BlockFlatObjectRecords: [],
            BlockSection3Records: [],
            BlockPeopleRecords: [],
            BlockDoorRecords: [],
          },
          Interior: emptyHalf,
        }],
        Misc3dObjectRecords: [],
        MiscFlatObjectRecords: b.flats,
      },
    }));
  }
}
