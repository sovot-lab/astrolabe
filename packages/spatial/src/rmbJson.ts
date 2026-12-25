import {
  payloadSha256,
  type RmbBlockData,
  type RmbBlockSubRecordHalf,
  type RmbDoorRecord,
  type RmbFlatObjectRecord,
  type RmbModelRecord,
  type RmbSection3Record,
} from '@astrolabe/core';
import type { RmbBlockSource } from './rmbScene.ts';

const BLOCK_TILES = 16;

// Order of DFLocation.BuildingTypes, which world-data JSON writes by name.
const BUILDING_TYPES = [
  'Alchemist', 'HouseForSale', 'Armorer', 'Bank', 'Town4', 'Bookseller', 'ClothingStore', 'FurnitureStore', 'GemStore', 'GeneralStore', 'Library',
  'GuildHall', 'PawnShop', 'WeaponSmith', 'Temple', 'Tavern', 'Palace', 'House1', 'House2', 'House3', 'House4', 'House5', 'House6', 'Town23', 'Ship',
];

export function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function num(v: unknown, fallback = 0): number {
  // No classic field is wider than 32 bits, and huge angles turn into NaN rotations.
  return typeof v === 'number' && Math.abs(v) <= 0xffffffff ? v : fallback;
}

export function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Refuses a block list that is missing, or that holds a gap or a value that is not a record. */
export function requireRecordList(v: unknown, name: string): unknown[] {
  if (!Array.isArray(v) || !Array.from(v).every(asObj)) throw new Error(`Not a complete block file: ${name} must be a list of records.`);
  return v;
}

const HALF_LISTS = ['Block3dObjectRecords', 'BlockFlatObjectRecords', 'BlockSection3Records', 'BlockPeopleRecords', 'BlockDoorRecords'];

function requireRmbLists(raw: unknown): void {
  const block = asObj(asObj(raw)?.RmbBlock) ?? asObj(raw) ?? {};
  const subRecords = requireRecordList(block.SubRecords, 'SubRecords');
  requireRecordList(block.Misc3dObjectRecords, 'Misc3dObjectRecords');
  requireRecordList(block.MiscFlatObjectRecords, 'MiscFlatObjectRecords');
  for (const sub of subRecords) {
    for (const half of [asObj(sub)!.Exterior, asObj(sub)!.Interior]) {
      for (const key of HALF_LISTS) {
        const records = asObj(half)?.[key];
        if (records !== undefined && records !== null) requireRecordList(records, key);
      }
    }
  }
}

export function normalizeBlockName(rawName: string, kind: 'rdb' | 'rmb'): string {
  const cleaned = rawName.replace(/\.json$/i, '').trim().toUpperCase();
  const ext = kind === 'rdb' ? '.RDB' : '.RMB';
  if (!cleaned) return `IMPORT01${ext}`;
  return cleaned.endsWith(ext) ? cleaned : `${cleaned}${ext}`;
}

/** Ground lists are flat and row-major in the file, and column-first ([x][y]) in the block data. */
function tileGrid<T>(raw: unknown, read: (item: unknown) => T | null): T[][] {
  const flat = list(raw);
  if (flat.length === 0) return [];
  return Array.from({ length: BLOCK_TILES }, (_x, x) => Array.from({ length: BLOCK_TILES }, (_y, y) => read(flat[y * BLOCK_TILES + x]) as T));
}

function parseRmbModel(raw: unknown): RmbModelRecord {
  const m = asObj(raw) ?? {};
  const modelIdNum = Math.round(num(m.ModelIdNum, 0));
  const objectId1 = Math.round(num(m.ObjectId1, Math.floor(modelIdNum / 100)));
  const objectId2 = Math.round(num(m.ObjectId2, modelIdNum % 100));
  return {
    objectId1,
    objectId2,
    modelIdNum: modelIdNum || objectId1 * 100 + objectId2,
    modelId: str(m.ModelId, String(modelIdNum || objectId1 * 100 + objectId2)),
    objectType: Math.round(num(m.ObjectType, 0)),
    unknown1: 0,
    unknown2: 0,
    unknown3: 0,
    rawNull1: new Uint8Array(8),
    xPos1: num(m.XPos1, 0),
    yPos1: num(m.YPos1, 0),
    zPos1: num(m.ZPos1, 0),
    xPos: num(m.XPos, 0),
    yPos: num(m.YPos, 0),
    zPos: num(m.ZPos, 0),
    nullValue2: 0,
    yRotation: Math.round(num(m.YRotation, 0)),
    xRotation: num(m.XRotation, 0),
    zRotation: num(m.ZRotation, 0),
    xScale: num(m.XScale, 0),
    yScale: num(m.YScale, 0),
    zScale: num(m.ZScale, 0),
    unknown4: 0,
    rawNull3: new Uint8Array(2),
    unknown5: 0,
    rawNull4: new Uint8Array(8),
  };
}

function parseRmbFlat(raw: unknown): RmbFlatObjectRecord {
  const f = asObj(raw) ?? {};
  const textureArchive = Math.round(num(f.TextureArchive, 0));
  const textureRecord = Math.round(num(f.TextureRecord, 0));
  return {
    position: Math.round(num(f.Position, 0)),
    xPos: num(f.XPos, 0),
    yPos: num(f.YPos, 0),
    zPos: num(f.ZPos, 0),
    textureBitfield: Math.round(num(f.TextureBitfield, (textureArchive << 7) | (textureRecord & 0x7f))),
    textureArchive,
    textureRecord,
    factionId: Math.round(num(f.FactionID ?? f.FactionId, 0)),
    flags: Math.round(num(f.Flags, 0)),
  };
}

function parseRmbHalf(raw: unknown): RmbBlockSubRecordHalf {
  const h = asObj(raw) ?? {};
  const models = list(h.Block3dObjectRecords).map(parseRmbModel);
  const flats = list(h.BlockFlatObjectRecords).map(parseRmbFlat);
  const sec3: RmbSection3Record[] = list(h.BlockSection3Records).map((s) => {
    const o = asObj(s) ?? {};
    return { xPos: num(o.XPos, 0), yPos: num(o.YPos, 0), zPos: num(o.ZPos, 0), unknown1: 0, unknown2: 0, unknown3: 0 };
  });
  const people = list(h.BlockPeopleRecords).map(parseRmbFlat);
  const doors: RmbDoorRecord[] = list(h.BlockDoorRecords).map((d) => {
    const o = asObj(d) ?? {};
    return {
      position: Math.round(num(o.Position, 0)),
      xPos: num(o.XPos, 0),
      yPos: num(o.YPos, 0),
      zPos: num(o.ZPos, 0),
      yRotation: Math.round(num(o.YRotation, 0)),
      openRotation: Math.round(num(o.OpenRotation, 0)),
      doorModelIndex: Math.round(num(o.DoorModelIndex, 0)),
      unknown: 0,
      nullValue1: 0,
    };
  });
  return {
    header: {
      position: 0,
      num3dObjectRecords: models.length,
      numFlatObjectRecords: flats.length,
      numSection3Records: sec3.length,
      numPeopleRecords: people.length,
      numDoorRecords: doors.length,
      unknown1: 0, unknown2: 0, unknown3: 0, unknown4: 0, unknown5: 0, unknown6: 0,
    },
    block3dObjectRecords: models,
    blockFlatObjectRecords: flats,
    blockSection3Records: sec3,
    blockPeopleRecords: people,
    blockDoorRecords: doors,
  };
}

export function parseWorldDataRmbJson(
  raw: unknown,
  fallbackName = 'IMPORT01.RMB',
): { blockName: string; rmb: RmbBlockData } {
  const root = asObj(raw);
  if (!root) throw new Error('RMB JSON must be a JSON object.');
  const rmbJson = asObj(root.RmbBlock) ?? root;
  const fld = asObj(rmbJson.FldHeader) ?? {};
  const subRecords = list(rmbJson.SubRecords).map((s) => {
    const o = asObj(s) ?? {};
    return {
      xPos: num(o.XPos, 0),
      zPos: num(o.ZPos, 0),
      yRotation: Math.round(num(o.YRotation, 0)),
      exterior: parseRmbHalf(o.Exterior),
      interior: parseRmbHalf(o.Interior),
      trailingPad: new Uint8Array(0),
    };
  });
  const miscModels = list(rmbJson.Misc3dObjectRecords).map(parseRmbModel);
  const miscFlats = list(rmbJson.MiscFlatObjectRecords).map(parseRmbFlat);
  const blockName = normalizeBlockName(str(root.Name, str(fld.Name, fallbackName)), 'rmb');
  const ground = asObj(fld.GroundData) ?? {};
  const groundTiles = tileGrid(ground.GroundTiles, (t) => {
    const o = asObj(t);
    if (!o) return null;
    const bf = Math.round(num(o.TileBitfield, 0));
    return { tileBitfield: bf, textureRecord: Math.round(num(o.TextureRecord, bf & 0x3f)), isRotated: Boolean(o.IsRotated), isFlipped: Boolean(o.IsFlipped) };
  });
  const groundScenery = tileGrid(ground.GroundScenery, (t) => {
    const o = asObj(t);
    return o ? { tileBitfield: 0, unknown1: 0, textureRecord: Math.round(num(o.TextureRecord, -1)) } : null;
  });

  const rmb: RmbBlockData = {
    blockName,
    fldHeader: {
      numBlockDataRecords: subRecords.length,
      numMisc3dObjectRecords: miscModels.length,
      numMiscFlatObjectRecords: miscFlats.length,
      blockPositions: subRecords.map((s) => ({ unknown1: 0, unknown2: 0, xPos: s.xPos, zPos: s.zPos, yRotation: s.yRotation })),
      buildingDataList: list(fld.BuildingDataList).map((d) => {
        const o = asObj(d) ?? {};
        const type = o.BuildingType;
        return {
          nameSeed: num(o.NameSeed), serviceTimeLimit: num(o.ServiceTimeLimit), unknown: 0, unknown2: 0, unknown3: 0, unknown4: 0,
          factionId: num(o.FactionId), sector: num(o.Sector), locationId: num(o.LocationId),
          buildingType: typeof type === 'string' ? Math.max(0, BUILDING_TYPES.indexOf(type)) : num(type), quality: num(o.Quality),
        };
      }),
      section2UnknownData: [],
      blockDataSizes: [],
      groundData: { header: new Uint8Array(0), groundTiles, groundScenery },
      autoMapData: new Uint8Array(0),
      name: blockName,
      nameRaw: new Uint8Array(13),
      otherNames: [],
      otherNamesRaw: [],
    },
    subRecords,
    misc3dObjectRecords: miscModels,
    miscFlatObjectRecords: miscFlats,
  };
  return { blockName, rmb };
}

/** An imported block: the JSON bytes the project keeps, their hash, and the parsed block. */
export interface RmbJsonAsset {
  hash: string;
  bytes: Uint8Array;
  source: RmbBlockSource;
}

/** Puts the block under RmbBlock with flat ground lists, which is the only layout the games read. */
function normalizeRmbJson(raw: unknown, blockName: string): Record<string, unknown> {
  const root = asObj(raw) ?? {};
  const wrapped = asObj(root.RmbBlock) ? { ...root, Name: blockName } : { Name: blockName, Type: 'Rmb', RmbBlock: root };
  const block = asObj(wrapped.RmbBlock)!;
  const fld = asObj(block.FldHeader);
  const ground = asObj(fld?.GroundData);
  if (!fld || !ground) return wrapped;
  const flatten = (v: unknown): unknown => {
    const columns = list(v);
    if (!columns.some(Array.isArray)) return v;
    return Array.from({ length: BLOCK_TILES * BLOCK_TILES }, (_v, i) => list(columns[i % BLOCK_TILES])[Math.floor(i / BLOCK_TILES)] ?? { TextureRecord: -1 });
  };
  const GroundData = { ...ground, GroundTiles: flatten(ground.GroundTiles), GroundScenery: flatten(ground.GroundScenery) };
  return { ...wrapped, RmbBlock: { ...block, FldHeader: { ...fld, GroundData } } };
}

export function readRmbJson(raw: unknown, filename: string): RmbJsonAsset {
  requireRmbLists(raw);
  const { blockName } = parseWorldDataRmbJson(raw, filename);
  const json = normalizeRmbJson(raw, blockName);
  const bytes = new TextEncoder().encode(JSON.stringify(json));
  const hash = payloadSha256(bytes);
  return { hash, bytes, source: { bsaIndex: -1, blockName, rmb: parseWorldDataRmbJson(json, blockName).rmb, snapshotKey: hash } };
}

/** The block a project asset holds, or null when the asset is missing or is not a block. */
export function rmbSourceFromAsset(hash: string | undefined, getBlob: (hash: string) => Uint8Array | undefined): RmbBlockSource | null {
  const bytes = hash ? getBlob(hash) : undefined;
  if (!hash || !bytes) return null;
  try {
    const { blockName, rmb } = parseWorldDataRmbJson(JSON.parse(new TextDecoder().decode(bytes)));
    return { bsaIndex: -1, blockName, rmb, snapshotKey: hash };
  } catch {
    return null;
  }
}

export function rmbImportNotice(blockName: string, replacesClassic: boolean): string {
  return `Imported ${blockName} (RMB JSON) with its interiors, people, and ground.${replacesClassic ? ` The games have a block with this name, so the exported file replaces it everywhere it is used.` : ''}`;
}
