/** Test-only .RMB serializer and counters for the corpus round-trip. */
import {
  rmbHasInterior,
  RMB_AUTOMAP_BYTES,
  RMB_BUILDING_DATA_SIZE,
  RMB_DOOR_RECORD_SIZE,
  RMB_FLAT_RECORD_SIZE,
  RMB_HEADER_BYTES,
  RMB_MAX_BUILDINGS,
  RMB_MODEL_RECORD_SIZE,
  RMB_SECTION3_RECORD_SIZE,
  RMB_SUBRECORD_HEADER_SIZE,
  type RmbBlockData,
  type RmbBlockSubRecordHalf,
  type RmbFlatObjectRecord,
  type RmbModelRecord,
} from '@astrolabe/core';

const UTF8_ENCODER = new TextEncoder();
const decodeCString13 = (raw: Uint8Array) => new TextDecoder().decode(raw).replace(/\0+$/, '');

interface RmbBlockSummary {
  blockName: string; buildingCount: number; nonEmptyInteriors: number; emptyInteriors: number;
  exteriorModelCount: number; interiorModelCount: number; miscModelCount: number; miscFlatCount: number;
  interiorDoorCount: number; interiorPeopleCount: number; section3Count: number;
}

function encodeCString13(text: string, rawFallback?: Uint8Array): Uint8Array {
  if (rawFallback && rawFallback.length === 13 && decodeCString13(rawFallback) === text) {
    return rawFallback;
  }
  const out = new Uint8Array(13);
  const enc = UTF8_ENCODER.encode(text);
  out.set(enc.subarray(0, 12), 0);
  return out;
}

function halfByteSize(h: RmbBlockSubRecordHalf): number {
  return (
    RMB_SUBRECORD_HEADER_SIZE +
    h.block3dObjectRecords.length * RMB_MODEL_RECORD_SIZE +
    h.blockFlatObjectRecords.length * RMB_FLAT_RECORD_SIZE +
    h.blockSection3Records.length * RMB_SECTION3_RECORD_SIZE +
    h.blockPeopleRecords.length * RMB_FLAT_RECORD_SIZE +
    h.blockDoorRecords.length * RMB_DOOR_RECORD_SIZE
  );
}

function writeModelRecords(out: Uint8Array, view: DataView, pos: number, recs: readonly RmbModelRecord[]): number {
  for (const r of recs) {
    view.setInt16(pos, r.objectId1, true);
    out[pos + 2] = r.objectId2 & 0xff;
    out[pos + 3] = r.objectType & 0xff;
    view.setUint32(pos + 4, r.unknown1, true);
    view.setUint32(pos + 8, r.unknown2, true);
    view.setUint32(pos + 12, r.unknown3, true);
    if (r.rawNull1?.length === 8) out.set(r.rawNull1, pos + 16);
    view.setInt32(pos + 24, r.xPos1, true);
    view.setInt32(pos + 28, r.yPos1, true);
    view.setInt32(pos + 32, r.zPos1, true);
    view.setInt32(pos + 36, r.xPos, true);
    view.setInt32(pos + 40, r.yPos, true);
    view.setInt32(pos + 44, r.zPos, true);
    view.setUint32(pos + 48, r.nullValue2, true);
    view.setInt16(pos + 52, r.yRotation, true);
    view.setUint16(pos + 54, r.unknown4, true);
    if (r.rawNull3?.length === 4) out.set(r.rawNull3, pos + 56);
    view.setUint32(pos + 60, r.unknown5, true);
    if (r.rawNull4?.length === 2) out.set(r.rawNull4, pos + 64);
    pos += RMB_MODEL_RECORD_SIZE;
  }
  return pos;
}

function writeFlatRecords(out: Uint8Array, view: DataView, pos: number, recs: readonly RmbFlatObjectRecord[]): number {
  for (const r of recs) {
    view.setInt32(pos, r.xPos, true);
    view.setInt32(pos + 4, r.yPos, true);
    view.setInt32(pos + 8, r.zPos, true);
    const bitfield = ((r.textureArchive & 0x1ff) << 7) | (r.textureRecord & 0x7f);
    view.setUint16(pos + 12, bitfield, true);
    view.setInt16(pos + 14, r.factionId, true);
    out[pos + 16] = r.flags & 0xff;
    pos += RMB_FLAT_RECORD_SIZE;
  }
  return pos;
}

function writeSubRecordHalf(out: Uint8Array, view: DataView, pos: number, h: RmbBlockSubRecordHalf): number {
  out[pos] = h.block3dObjectRecords.length & 0xff;
  out[pos + 1] = h.blockFlatObjectRecords.length & 0xff;
  out[pos + 2] = h.blockSection3Records.length & 0xff;
  out[pos + 3] = h.blockPeopleRecords.length & 0xff;
  out[pos + 4] = h.blockDoorRecords.length & 0xff;
  view.setInt16(pos + 5, h.header.unknown1, true);
  view.setInt16(pos + 7, h.header.unknown2, true);
  view.setInt16(pos + 9, h.header.unknown3, true);
  view.setInt16(pos + 11, h.header.unknown4, true);
  view.setInt16(pos + 13, h.header.unknown5, true);
  view.setInt16(pos + 15, h.header.unknown6, true);
  pos += RMB_SUBRECORD_HEADER_SIZE;
  pos = writeModelRecords(out, view, pos, h.block3dObjectRecords);
  pos = writeFlatRecords(out, view, pos, h.blockFlatObjectRecords);
  for (const s3 of h.blockSection3Records) {
    view.setInt32(pos, s3.xPos, true);
    view.setInt32(pos + 4, s3.yPos, true);
    view.setInt32(pos + 8, s3.zPos, true);
    out[pos + 12] = s3.unknown1 & 0xff;
    out[pos + 13] = s3.unknown2 & 0xff;
    view.setInt16(pos + 14, s3.unknown3, true);
    pos += RMB_SECTION3_RECORD_SIZE;
  }
  pos = writeFlatRecords(out, view, pos, h.blockPeopleRecords);
  for (const d of h.blockDoorRecords) {
    view.setInt32(pos, d.xPos, true);
    view.setInt32(pos + 4, d.yPos, true);
    view.setInt32(pos + 8, d.zPos, true);
    view.setInt16(pos + 12, d.yRotation, true);
    view.setInt16(pos + 14, d.openRotation, true);
    out[pos + 16] = d.doorModelIndex & 0xff;
    out[pos + 17] = d.unknown & 0xff;
    out[pos + 18] = d.nullValue1 & 0xff;
    pos += RMB_DOOR_RECORD_SIZE;
  }
  return pos;
}

/** Serializes an RmbBlockData back to binary .RMB format, preserving original gaps and padding. */
export function writeRmbBlock(block: RmbBlockData): Uint8Array {
  const h = block.fldHeader;
  const subSizes = block.subRecords.map(
    (s) => halfByteSize(s.exterior) + halfByteSize(s.interior) + s.trailingPad.length,
  );
  const subsTotal = subSizes.reduce((a, b) => a + b, 0);
  const totalBytes =
    RMB_HEADER_BYTES +
    subsTotal +
    block.misc3dObjectRecords.length * RMB_MODEL_RECORD_SIZE +
    block.miscFlatObjectRecords.length * RMB_FLAT_RECORD_SIZE;

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  out[0] = block.subRecords.length & 0xff;
  out[1] = block.misc3dObjectRecords.length & 0xff;
  out[2] = block.miscFlatObjectRecords.length & 0xff;
  let pos = 3;

  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    const bp = h.blockPositions[i]!;
    view.setUint32(pos, bp.unknown1, true);
    view.setUint32(pos + 4, bp.unknown2, true);
    view.setInt32(pos + 8, bp.xPos, true);
    view.setInt32(pos + 12, bp.zPos, true);
    view.setInt32(pos + 16, bp.yRotation, true);
    pos += 20;
  }
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    const bd = h.buildingDataList[i]!;
    view.setUint16(pos, bd.nameSeed, true);
    view.setUint32(pos + 2, bd.serviceTimeLimit, true);
    view.setUint16(pos + 6, bd.unknown, true);
    view.setUint16(pos + 8, bd.unknown2, true);
    view.setUint32(pos + 10, bd.unknown3, true);
    view.setUint32(pos + 14, bd.unknown4, true);
    view.setUint16(pos + 18, bd.factionId, true);
    view.setInt16(pos + 20, bd.sector, true);
    view.setUint16(pos + 22, bd.locationId, true);
    out[pos + 24] = bd.buildingType & 0xff;
    out[pos + 25] = bd.quality & 0xff;
    pos += RMB_BUILDING_DATA_SIZE;
  }
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    view.setUint32(pos, h.section2UnknownData[i] ?? 0, true);
    pos += 4;
  }
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    view.setInt32(pos, i < subSizes.length ? subSizes[i]! : (h.blockDataSizes[i] ?? 0), true);
    pos += 4;
  }

  out.set(h.groundData.header.subarray(0, 8), pos);
  pos += 8;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const tile = h.groundData.groundTiles[x]![y]!;
      out[pos++] = (tile.textureRecord & 0x3f) | (tile.isRotated ? 0x40 : 0) | (tile.isFlipped ? 0x80 : 0);
    }
  }
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const sc = h.groundData.groundScenery[x]![y]!;
      out[pos++] = sc.textureRecord >= 0 ? (((sc.textureRecord + 1) * 4) | (sc.unknown1 & 0x03)) & 0xff : sc.tileBitfield & 0xff;
    }
  }
  out.set(h.autoMapData.subarray(0, RMB_AUTOMAP_BYTES), pos);
  pos += RMB_AUTOMAP_BYTES;
  out.set(encodeCString13(h.name, h.nameRaw), pos);
  pos += 13;
  for (let i = 0; i < RMB_MAX_BUILDINGS; i++) {
    out.set(encodeCString13(h.otherNames[i] ?? '', h.otherNamesRaw[i]), pos);
    pos += 13;
  }

  for (const sub of block.subRecords) {
    pos = writeSubRecordHalf(out, view, pos, sub.exterior);
    pos = writeSubRecordHalf(out, view, pos, sub.interior);
    if (sub.trailingPad.length > 0) {
      out.set(sub.trailingPad, pos);
      pos += sub.trailingPad.length;
    }
  }
  pos = writeModelRecords(out, view, pos, block.misc3dObjectRecords);
  writeFlatRecords(out, view, pos, block.miscFlatObjectRecords);
  return out;
}

export function summarizeRmbBlock(block: RmbBlockData): RmbBlockSummary {
  let nonEmptyInteriors = 0;
  let emptyInteriors = 0;
  let exteriorModelCount = 0;
  let interiorModelCount = 0;
  let interiorDoorCount = 0;
  let interiorPeopleCount = 0;
  let section3Count = 0;
  for (const sub of block.subRecords) {
    if (rmbHasInterior(sub)) nonEmptyInteriors++;
    else emptyInteriors++;
    exteriorModelCount += sub.exterior.block3dObjectRecords.length;
    interiorModelCount += sub.interior.block3dObjectRecords.length;
    interiorDoorCount += sub.interior.blockDoorRecords.length;
    interiorPeopleCount += sub.interior.blockPeopleRecords.length;
    section3Count += sub.exterior.blockSection3Records.length + sub.interior.blockSection3Records.length;
  }
  return {
    blockName: block.blockName ?? block.fldHeader.name,
    buildingCount: block.subRecords.length,
    nonEmptyInteriors,
    emptyInteriors,
    exteriorModelCount,
    interiorModelCount,
    miscModelCount: block.misc3dObjectRecords.length,
    miscFlatCount: block.miscFlatObjectRecords.length,
    interiorDoorCount,
    interiorPeopleCount,
    section3Count,
  };
}
