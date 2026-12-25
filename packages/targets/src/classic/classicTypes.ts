/**
 * Exact JSON schemas for Bunnyfall world-data mods, patches, locations, and custom models.
 * Mirrors Bunnyfall-Dungeon-Editor's dfu_json.cpp, world_data_patch.cpp, mesh_json.cpp, and world_export.cpp.
 */

import type { NpcDialogueNode, Vec3Tuple } from '@astrolabe/core';

/** NPC name and dialogue lines carried on a flat, written as `BunnyfallPerson`. */
export interface BunnyfallPersonData {
  Name: string;
  Lines: string[];
  DialogueNodes?: NpcDialogueNode[];
}

/** The format Bunnyfall's loader takes (src/formats/worldDataPatch.js PATCH_FORMAT); any other is refused. */
export const BUNNYFALL_PATCH_FORMAT = 'dfe-worlddata-patch/1';
export const BUNNYFALL_MODEL_FORMAT = 'bunnyfall-dungeon-model/1';
export const BUNNYFALL_CUSTOM_MODEL_BASE_ID = 7_000_001;
export const BUNNYFALL_IDS_PER_RANGE = 10_000;

export const DUNGEON_TYPE_NAMES = [
  'Crypt',
  'OrcStronghold',
  'HumanStronghold',
  'Prison',
  'DesecratedTemple',
  'Mine',
  'NaturalCave',
  'Coven',
  'VampireHaunt',
  'Laboratory',
  'HarpyNest',
  'RuinedCastle',
  'SpiderNest',
  'GiantStronghold',
  'DragonsDen',
  'BarbarianStronghold',
  'VolcanicCaves',
  'ScorpionNest',
  'Cemetery',
] as const;

export type DungeonLocationType = 'Keep' | 'Ruin' | 'Graveyard' | 'Labyrinth';

export type PatchPathStep = string | number;
export type PatchPath = PatchPathStep[];

export interface PatchCopyRef {
  block: number;
  path: PatchPath;
}

export type PatchOp =
  | ['s', PatchPath, unknown]
  | ['d', PatchPath]
  | ['i', PatchPath, unknown]
  | ['r', PatchPath]
  | ['ci', PatchPath, PatchCopyRef]
  | ['cs', PatchPath, PatchCopyRef];

export interface BunnyfallBlockPatchJson {
  format: typeof BUNNYFALL_PATCH_FORMAT;
  rebuilds: string;
  base: {
    kind: 'block';
    block: string;
    index: number;
  };
  sha256: string;
  ops: PatchOp[];
}

export interface DfuActionResourceJson {
  Position: number;
  Axis: number;
  Duration: number;
  Magnitude: number;
  NextObjectOffset: number;
  PreviousObjectOffset: number;
  NextObjectIndex: number;
  Flags: number;
}

export interface DfuModelResourceJson {
  XRotation: number;
  YRotation: number;
  ZRotation: number;
  ModelIndex: number;
  TriggerFlag_StartingLock: number;
  SoundIndex: number;
  ActionResource: DfuActionResourceJson;
}

export interface DfuFlatResourceJson {
  Position: number;
  TextureArchive: number;
  TextureRecord: number;
  Flags: number;
  Magnitude: number;
  SoundIndex: number;
  FactionOrMobileId: number;
  NextObjectOffset: number;
  Action: number;
  BunnyfallPerson?: BunnyfallPersonData;
}

export interface DfuLightResourceJson {
  Unknown1: number;
  Unknown2: number;
  Radius: number;
}

export interface DfuRdbObjectJson {
  Position: number;
  Index: number;
  XPos: number;
  YPos: number;
  ZPos: number;
  Type: 'Model' | 'Flat' | 'Light';
  Resources: {
    ModelResource?: DfuModelResourceJson;
    FlatResource?: DfuFlatResourceJson;
    LightResource?: DfuLightResourceJson;
  };
}

/** One linked set as written into an exported block file. */
export interface AstrolabeLinkSetJson {
  Name: string;
  /** File Position of the root object (link 1). */
  Root: number;
  /** File Positions of the other parts, in link order (link 2, 3, ...). */
  Parts: number[];
}

export interface DfuRdbBlockJson {
  Position: number;
  Index: number;
  Name: string;
  Type: 'Rdb';
  RmbBlock: {
    FldHeader: {
      NumBlockDataRecords: number;
      NumMisc3dObjectRecords: number;
      NumMiscFlatObjectRecords: number;
      BlockPositions: null;
      BuildingDataList: null;
      BlockDataSizes: null;
      GroundData: Record<string, never>;
      AutoMapData: null;
      Name: null;
      OtherNames: null;
    };
    SubRecords: null;
    Misc3dObjectRecords: null;
    MiscFlatObjectRecords: null;
  };
  RdbBlock: {
    ModelReferenceList: Array<{
      ModelId: string;
      ModelIdNum: number;
      Description: string;
    }>;
    ObjectRootList: Array<{
      RdbObjects: DfuRdbObjectJson[] | null;
    }>;
  };
  RdiBlock: {
    Data: null;
  };
  /**
   * Astrolabe's linked sets in this block (the user's decision: linked sets are kept in exported
   * files). Root and Parts are the exported objects' file Positions. The game's block reader
   * (blockFromJson, rdbBlockFromJson) reads only the fields it knows, so it passes over this one.
   */
  AstrolabeLinkSets?: AstrolabeLinkSetJson[];
}

export interface BunnyfallCustomModelJson {
  format: typeof BUNNYFALL_MODEL_FORMAT;
  id: number;
  name: string;
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  subMeshes: Array<{
    textureArchive: number;
    textureRecord: number;
    startIndex: number;
    primitiveCount: number;
  }>;
}

/** Dungeon and custom mesh inputs read by the classic location and model writers. */
export interface DungeonParcelCell {
  x: number;
  z: number;
  blockName: string;
  isStartingBlock: boolean;
  waterLevel?: number;
  castleBlock?: boolean;
}

export interface ProjectDungeon {
  number: number;
  name: string;
  regionIndex: number;
  pixelX: number;
  pixelY: number;
  dungeonType: number;
  locationType: DungeonLocationType;
  discovered: boolean;
  entrance: string;
  cells: DungeonParcelCell[];
}

export interface CustomMeshFaceUv {
  scaleU: number;
  scaleV: number;
  offsetU: number;
  offsetV: number;
  angle: number;
}

export interface CustomMeshFace {
  points: number[];
  texture: [number, number];
  uv: CustomMeshFaceUv;
}

export interface CustomMeshData {
  points: Vec3Tuple[];
  faces: CustomMeshFace[];
}

export interface ProjectCustomModel {
  id: number;
  label: string;
  mesh: CustomMeshData;
}
