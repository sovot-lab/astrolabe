import type {
  RmbBlockData,
  RmbBlockPosition,
  RmbBlockSubRecordHalf,
  RmbBlockSubRecordHeader,
  RmbBuildingData,
  RmbBuildingSubRecord,
  RmbDoorRecord,
  RmbFlatObjectRecord,
  RmbFldHeader,
  RmbGroundScenery,
  RmbGroundTile,
  RmbModelRecord,
  RmbSection3Record,
} from './rmbTypes.ts';

export const RMB_HEADER_BYTES = 6776;
export const RMB_MAX_BUILDINGS = 32;
export const RMB_BUILDING_DATA_SIZE = 26;
export const RMB_MODEL_RECORD_SIZE = 66;
export const RMB_FLAT_RECORD_SIZE = 17;
export const RMB_SECTION3_RECORD_SIZE = 16;
export const RMB_DOOR_RECORD_SIZE = 19;
export const RMB_SUBRECORD_HEADER_SIZE = 17;
export const RMB_AUTOMAP_SIDE = 64;
export const RMB_AUTOMAP_BYTES = RMB_AUTOMAP_SIDE * RMB_AUTOMAP_SIDE;

const UTF8_DECODER = new TextDecoder('utf-8');

function assertBounds(pos: number, len: number, limit: number, label: string): void {
  if (pos < 0 || len < 0 || pos + len > limit) {
    throw new Error(`RMB bounds overflow at ${pos}+${len} > ${limit} (${label})`);
  }
}

function decodeCString13(raw: Uint8Array): string {
  return UTF8_DECODER.decode(raw).replace(/\0+$/, '');
}

function readRmbModelRecords(
  bytes: Uint8Array,
  view: DataView,
  startPos: number,
  count: number,
  limit: number,
): { records: RmbModelRecord[]; nextPos: number } {
  assertBounds(startPos, count * RMB_MODEL_RECORD_SIZE, limit, 'modelRecords');
  const records: RmbModelRecord[] = new Array(count);
  let pos = startPos;
  for (let i = 0; i < count; i++) {
    const objectId1 = view.getInt16(pos, true);
    const objectId2 = bytes[pos + 2]!;
    const modelIdNum = objectId1 * 100 + objectId2;
    records[i] = {
      objectId1,
      objectId2,
      modelId: String(modelIdNum),
      modelIdNum,
      objectType: bytes[pos + 3]!,
      unknown1: view.getUint32(pos + 4, true),
      unknown2: view.getUint32(pos + 8, true),
      unknown3: view.getUint32(pos + 12, true),
      rawNull1: bytes.slice(pos + 16, pos + 24),
      xPos1: view.getInt32(pos + 24, true),
      yPos1: view.getInt32(pos + 28, true),
      zPos1: view.getInt32(pos + 32, true),
      xPos: view.getInt32(pos + 36, true),
      yPos: view.getInt32(pos + 40, true),
      zPos: view.getInt32(pos + 44, true),
      nullValue2: view.getUint32(pos + 48, true),
      yRotation: view.getInt16(pos + 52, true),
      unknown4: view.getUint16(pos + 54, true),
      rawNull3: bytes.slice(pos + 56, pos + 60),
      unknown5: view.getUint32(pos + 60, true),
      rawNull4: bytes.slice(pos + 64, pos + 66),
    };
    pos += RMB_MODEL_RECORD_SIZE;
  }
  return { records, nextPos: pos };
}

function readRmbFlatRecords(
  bytes: Uint8Array,
  view: DataView,
  startPos: number,
  count: number,
  limit: number,
  label: string,
): { records: RmbFlatObjectRecord[]; nextPos: number } {
  assertBounds(startPos, count * RMB_FLAT_RECORD_SIZE, limit, label);
  const records: RmbFlatObjectRecord[] = new Array(count);
  let pos = startPos;
  for (let i = 0; i < count; i++) {
    const textureBitfield = view.getUint16(pos + 12, true);
    records[i] = {
      position: pos,
      xPos: view.getInt32(pos, true),
      yPos: view.getInt32(pos + 4, true),
      zPos: view.getInt32(pos + 8, true),
      textureBitfield,
      textureArchive: textureBitfield >> 7,
      textureRecord: textureBitfield & 0x7f,
      factionId: view.getInt16(pos + 14, true),
      flags: bytes[pos + 16]!,
    };
    pos += RMB_FLAT_RECORD_SIZE;
  }
  return { records, nextPos: pos };
}

function readRmbSubRecordHalf(
  bytes: Uint8Array,
  view: DataView,
  startPos: number,
  limit: number,
): { half: RmbBlockSubRecordHalf; nextPos: number } {
  assertBounds(startPos, RMB_SUBRECORD_HEADER_SIZE, limit, 'subRecordHeader');
  const header: RmbBlockSubRecordHeader = {
    position: startPos,
    num3dObjectRecords: bytes[startPos]!,
    numFlatObjectRecords: bytes[startPos + 1]!,
    numSection3Records: bytes[startPos + 2]!,
    numPeopleRecords: bytes[startPos + 3]!,
    numDoorRecords: bytes[startPos + 4]!,
    unknown1: view.getInt16(startPos + 5, true),
    unknown2: view.getInt16(startPos + 7, true),
    unknown3: view.getInt16(startPos + 9, true),
    unknown4: view.getInt16(startPos + 11, true),
    unknown5: view.getInt16(startPos + 13, true),
    unknown6: view.getInt16(startPos + 15, true),
  };
  let pos = startPos + RMB_SUBRECORD_HEADER_SIZE;

  const models = readRmbModelRecords(bytes, view, pos, header.num3dObjectRecords, limit);
  pos = models.nextPos;
  const flats = readRmbFlatRecords(bytes, view, pos, header.numFlatObjectRecords, limit, 'flatRecords');
  pos = flats.nextPos;

  assertBounds(pos, header.numSection3Records * RMB_SECTION3_RECORD_SIZE, limit, 'section3Records');
  const blockSection3Records: RmbSection3Record[] = new Array(header.numSection3Records);
  for (let i = 0; i < header.numSection3Records; i++) {
    blockSection3Records[i] = {
      xPos: view.getInt32(pos, true),
      yPos: view.getInt32(pos + 4, true),
      zPos: view.getInt32(pos + 8, true),
      unknown1: bytes[pos + 12]!,
      unknown2: bytes[pos + 13]!,
      unknown3: view.getInt16(pos + 14, true),
    };
    pos += RMB_SECTION3_RECORD_SIZE;
  }

  const people = readRmbFlatRecords(bytes, view, pos, header.numPeopleRecords, limit, 'peopleRecords');
  pos = people.nextPos;

  assertBounds(pos, header.numDoorRecords * RMB_DOOR_RECORD_SIZE, limit, 'doorRecords');
  const blockDoorRecords: RmbDoorRecord[] = new Array(header.numDoorRecords);
  for (let i = 0; i < header.numDoorRecords; i++) {
    blockDoorRecords[i] = {
      position: pos,
      xPos: view.getInt32(pos, true),
      yPos: view.getInt32(pos + 4, true),
      zPos: view.getInt32(pos + 8, true),
      yRotation: view.getInt16(pos + 12, true),
      openRotation: view.getInt16(pos + 14, true),
      doorModelIndex: bytes[pos + 16]!,
      unknown: bytes[pos + 17]!,
      nullValue1: bytes[pos + 18]!,
    };
    pos += RMB_DOOR_RECORD_SIZE;
  }

  return {
    half: {
      header,
      block3dObjectRecords: models.records,
      blockFlatObjectRecords: flats.records,
      blockSection3Records,
      blockPeopleRecords: people.records,
      blockDoorRecords,
    },
    nextPos: pos,
  };
}

/** Parses a classic binary .RMB record with bounds checks, preserving raw gap and padding bytes. */
export function parseRmbBlock(bytes: Uint8Array, blockName?: string): RmbBlockData {
  assertBounds(0, RMB_HEADER_BYTES, bytes.length, 'fldHeader');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 3;
  const numBlockDataRecords = bytes[0]!;
  const numMisc3dObjectRecords = bytes[1]!;
  const numMiscFlatObjectRecords = bytes[2]!;
  if (numBlockDataRecords > RMB_MAX_BUILDINGS) {
    throw new Error(`RMB numBlockDataRecords=${numBlockDataRecords} exceeds ${RMB_MAX_BUILDINGS}`);
  }

  const blockPositions: RmbBlockPosition[] = new Array(RMB_MAX_BUILDINGS);
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    blockPositions[i] = {
      unknown1: view.getUint32(pos, true),
      unknown2: view.getUint32(pos + 4, true),
      xPos: view.getInt32(pos + 8, true),
      zPos: view.getInt32(pos + 12, true),
      yRotation: view.getInt32(pos + 16, true),
    };
    pos += 20;
  }

  const buildingDataList: RmbBuildingData[] = new Array(RMB_MAX_BUILDINGS);
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    buildingDataList[i] = {
      nameSeed: view.getUint16(pos, true),
      serviceTimeLimit: view.getUint32(pos + 2, true),
      unknown: view.getUint16(pos + 6, true),
      unknown2: view.getUint16(pos + 8, true),
      unknown3: view.getUint32(pos + 10, true),
      unknown4: view.getUint32(pos + 14, true),
      factionId: view.getUint16(pos + 18, true),
      sector: view.getInt16(pos + 20, true),
      locationId: view.getUint16(pos + 22, true),
      buildingType: bytes[pos + 24]!,
      quality: bytes[pos + 25]!,
    };
    pos += RMB_BUILDING_DATA_SIZE;
  }

  const section2UnknownData: number[] = new Array(RMB_MAX_BUILDINGS);
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    section2UnknownData[i] = view.getUint32(pos, true);
    pos += 4;
  }
  const blockDataSizes: number[] = new Array(RMB_MAX_BUILDINGS);
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    blockDataSizes[i] = view.getInt32(pos, true);
    pos += 4;
  }

  const groundHeader = bytes.slice(pos, pos + 8);
  pos += 8;
  const groundTiles: RmbGroundTile[][] = Array.from({ length: 16 }, () => new Array(16));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const bitfield = bytes[pos++]!;
      groundTiles[x]![y] = {
        tileBitfield: bitfield,
        textureRecord: bitfield & 0x3f,
        isRotated: (bitfield & 0x40) === 0x40,
        isFlipped: (bitfield & 0x80) === 0x80,
      };
    }
  }
  const groundScenery: RmbGroundScenery[][] = Array.from({ length: 16 }, () => new Array(16));
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const bitfield = bytes[pos++]!;
      groundScenery[x]![y] = bitfield < 255
        ? { tileBitfield: bitfield, unknown1: bitfield & 0x03, textureRecord: Math.floor(bitfield / 0x04) - 1 }
        : { tileBitfield: bitfield, unknown1: 0, textureRecord: -1 };
    }
  }

  const autoMapData = bytes.slice(pos, pos + RMB_AUTOMAP_BYTES);
  pos += RMB_AUTOMAP_BYTES;

  const nameRaw = bytes.slice(pos, pos + 13);
  const name = decodeCString13(nameRaw);
  pos += 13;
  const otherNames: string[] = new Array(RMB_MAX_BUILDINGS);
  const otherNamesRaw: Uint8Array[] = new Array(RMB_MAX_BUILDINGS);
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    const raw = bytes.slice(pos, pos + 13);
    otherNamesRaw[i] = raw;
    otherNames[i] = decodeCString13(raw);
    pos += 13;
  }

  const subRecords: RmbBuildingSubRecord[] = new Array(numBlockDataRecords);
  for (let i = 0; i < numBlockDataRecords; i++) {
    const declaredSize = blockDataSizes[i]!;
    assertBounds(pos, declaredSize, bytes.length, `subRecord[${i}]`);
    const subEnd = pos + declaredSize;
    const ext = readRmbSubRecordHalf(bytes, view, pos, subEnd);
    const intr = readRmbSubRecordHalf(bytes, view, ext.nextPos, subEnd);
    const trailingPad = bytes.slice(intr.nextPos, subEnd);
    const bp = blockPositions[i]!;
    subRecords[i] = {
      xPos: bp.xPos,
      zPos: bp.zPos,
      yRotation: bp.yRotation,
      exterior: ext.half,
      interior: intr.half,
      trailingPad,
    };
    pos = subEnd;
  }

  const misc3d = readRmbModelRecords(bytes, view, pos, numMisc3dObjectRecords, bytes.length);
  pos = misc3d.nextPos;
  const miscFlat = readRmbFlatRecords(bytes, view, pos, numMiscFlatObjectRecords, bytes.length, 'miscFlats');

  return {
    blockName: blockName ?? (name || undefined),
    fldHeader: {
      numBlockDataRecords,
      numMisc3dObjectRecords,
      numMiscFlatObjectRecords,
      blockPositions,
      buildingDataList,
      section2UnknownData,
      blockDataSizes,
      groundData: { header: groundHeader, groundTiles, groundScenery },
      autoMapData,
      name,
      nameRaw,
      otherNames,
      otherNamesRaw,
    },
    subRecords,
    misc3dObjectRecords: misc3d.records,
    miscFlatObjectRecords: miscFlat.records,
  };
}

export function rmbHasInterior(sub: RmbBuildingSubRecord): boolean {
  return sub.interior.header.num3dObjectRecords > 0;
}
