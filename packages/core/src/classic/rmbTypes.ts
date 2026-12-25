export interface RmbBlockPosition {
  unknown1: number; unknown2: number; xPos: number; zPos: number; yRotation: number;
}

export interface RmbBuildingData {
  nameSeed: number; serviceTimeLimit: number; unknown: number; unknown2: number;
  unknown3: number; unknown4: number; factionId: number; sector: number;
  locationId: number; buildingType: number; quality: number;
}

export interface RmbGroundTile {
  tileBitfield: number; textureRecord: number; isRotated: boolean; isFlipped: boolean;
}

export interface RmbGroundScenery {
  tileBitfield: number; unknown1: number; textureRecord: number;
}

export interface RmbGroundData {
  header: Uint8Array; groundTiles: RmbGroundTile[][]; groundScenery: RmbGroundScenery[][];
}

export interface RmbFldHeader {
  numBlockDataRecords: number; numMisc3dObjectRecords: number; numMiscFlatObjectRecords: number;
  blockPositions: RmbBlockPosition[]; buildingDataList: RmbBuildingData[];
  section2UnknownData: number[]; blockDataSizes: number[]; groundData: RmbGroundData;
  autoMapData: Uint8Array; name: string; nameRaw: Uint8Array; otherNames: string[]; otherNamesRaw: Uint8Array[];
}

export interface RmbModelRecord {
  objectId1: number; objectId2: number; modelIdNum: number; modelId: string; objectType: number;
  unknown1: number; unknown2: number; unknown3: number; rawNull1: Uint8Array;
  xPos1: number; yPos1: number; zPos1: number; xPos: number; yPos: number; zPos: number;
  nullValue2: number; yRotation: number; unknown4: number; rawNull3: Uint8Array; unknown5: number; rawNull4: Uint8Array;
  /** Only world-data JSON has these; a scale of 0 or none means 1. */
  xRotation?: number; zRotation?: number; xScale?: number; yScale?: number; zScale?: number;
}

export interface RmbFlatObjectRecord {
  position: number; xPos: number; yPos: number; zPos: number;
  textureBitfield: number; textureArchive: number; textureRecord: number; factionId: number; flags: number;
}

export interface RmbSection3Record {
  xPos: number; yPos: number; zPos: number; unknown1: number; unknown2: number; unknown3: number;
}

export interface RmbDoorRecord {
  position: number; xPos: number; yPos: number; zPos: number;
  yRotation: number; openRotation: number; doorModelIndex: number; unknown: number; nullValue1: number;
}

export interface RmbBlockSubRecordHeader {
  position: number; num3dObjectRecords: number; numFlatObjectRecords: number;
  numSection3Records: number; numPeopleRecords: number; numDoorRecords: number;
  unknown1: number; unknown2: number; unknown3: number; unknown4: number; unknown5: number; unknown6: number;
}

export interface RmbBlockSubRecordHalf {
  header: RmbBlockSubRecordHeader;
  block3dObjectRecords: RmbModelRecord[];
  blockFlatObjectRecords: RmbFlatObjectRecord[];
  blockSection3Records: RmbSection3Record[];
  blockPeopleRecords: RmbFlatObjectRecord[];
  blockDoorRecords: RmbDoorRecord[];
}

export interface RmbBuildingSubRecord {
  xPos: number; zPos: number; yRotation: number;
  exterior: RmbBlockSubRecordHalf; interior: RmbBlockSubRecordHalf; trailingPad: Uint8Array;
}

export interface RmbBlockData {
  blockName?: string; fldHeader: RmbFldHeader; subRecords: RmbBuildingSubRecord[];
  misc3dObjectRecords: RmbModelRecord[]; miscFlatObjectRecords: RmbFlatObjectRecord[];
}
