/**
 * Daggerfall ARENA2 CLIMATE.PAK, POLITIC.PAK, and MAPS.BSA Reader.
 * Ports climate.cpp and maps.cpp.
 */

import { ByteReader, type ClassicBsa } from './bsaReader.ts';

export const PAK_WIDTH = 1001;
export const PAK_HEIGHT = 500;
export const REGION_COUNT = 62;

export enum WorldClimate {
  Ocean = 223,
  Desert = 224,
  Desert2 = 225,
  Mountain = 226,
  Rainforest = 227,
  Swamp = 228,
  Subtropical = 229,
  MountainWoods = 230,
  Woodlands = 231,
  HauntedWoodlands = 232,
}

export const REGION_NAMES: readonly string[] = [
  "Alik'r Desert",
  'Dragontail Mountains',
  'Glenpoint Foothills',
  'Daggerfall Bluffs',
  'Yeorth Burrowland',
  'Dwynnen',
  'Ravennian Forest',
  'Devilrock',
  'Malekna Forest',
  'Isle of Balfiera',
  'Bantha',
  "Dak'fron",
  'Islands in the Western Iliac Bay',
  'Tamarilyn Point',
  'Lainlyn Cliffs',
  'Bjoulsae River',
  'Wrothgarian Mountains',
  'Daggerfall',
  'Glenpoint',
  'Betony',
  'Sentinel',
  'Anticlere',
  'Lainlyn',
  'Wayrest',
  'Gen Tem High Rock village',
  'Gen Rai Hammerfell village',
  'Orsinium Area',
  'Skeffington Wood',
  'Hammerfell bay coast',
  'Hammerfell sea coast',
  'High Rock bay coast',
  'High Rock sea coast',
  'Northmoor',
  'Menevia',
  'Alcaire',
  'Koegria',
  'Bhoriane',
  'Kambria',
  'Phrygias',
  'Urvaius',
  'Ykalon',
  'Daenia',
  'Shalgora',
  'Abibon-Gora',
  'Kairou',
  'Pothago',
  'Myrkwasa',
  'Ayasofya',
  'Tigonus',
  'Kozanset',
  'Satakalaam',
  'Totambu',
  'Mournoth',
  'Ephesus',
  'Santaki',
  'Antiphyllos',
  'Bergama',
  'Gavaudon',
  'Tulune',
  'Glenumbra Moors',
  'Ilessan Hills',
  'Cybiades',
] as const;

export class PakMap {
  public readonly values: Uint8Array;

  private constructor(values: Uint8Array) {
    this.values = values;
  }

  static fromBytes(bytes: Uint8Array): PakMap {
    const v = new ByteReader(bytes);
    const values = new Uint8Array(PAK_WIDTH * PAK_HEIGHT);
    for (let row = 0; row < PAK_HEIGHT; row++) {
      let pos = v.u32(row * 4);
      let x = 0;
      while (x < PAK_WIDTH) {
        const count = v.u16(pos);
        const value = v.u8(pos + 2);
        pos += 3;
        if (count === 0) {
          throw new Error(`PAK row ${row} has an empty run`);
        }
        for (let c = 0; c < count && x < PAK_WIDTH; c++) {
          values[row * PAK_WIDTH + x++] = value;
        }
      }
    }
    return new PakMap(values);
  }

  at(x: number, y: number): number {
    if (x < 0 || x >= PAK_WIDTH || y < 0 || y >= PAK_HEIGHT) {
      return -1;
    }
    return this.values[y * PAK_WIDTH + x]!;
  }
}

export function parsePakMap(bytes: Uint8Array): PakMap {
  return PakMap.fromBytes(bytes);
}

/**
 * The texture set a climate builds with: Desert 0, Mountain 100, Temperate 300, Swamp 400.
 */
export function climateBaseType(worldClimate: number): number {
  switch (worldClimate) {
    case WorldClimate.Desert:
    case WorldClimate.Desert2:
    case WorldClimate.Subtropical:
      return 0;
    case WorldClimate.Mountain:
      return 100;
    case WorldClimate.Ocean:
    case WorldClimate.Rainforest:
    case WorldClimate.Swamp:
      return 400;
    default:
      return 300;
  }
}

/**
 * The region a map pixel belongs to (0..61), or -1 for water or off the map.
 * POLITIC.PAK is sampled at x + 1, matching classic location alignment.
 */
export function regionAtPixel(politic: PakMap | Uint8Array, x: number, y: number): number {
  const map = politic instanceof PakMap ? politic : PakMap.fromBytes(politic);
  const v = map.at(x + 1, y);
  return v >= 128 && v < 128 + REGION_COUNT ? v - 128 : -1;
}

/**
 * The world climate of the land at a map pixel (CLIMATE.PAK read at x + 1).
 */
export function terrainClimateAt(climate: PakMap | Uint8Array, x: number, y: number): number {
  const map = climate instanceof PakMap ? climate : PakMap.fromBytes(climate);
  return map.at(x + 1, y);
}

/**
 * Daggerfall's 62 region names by region index (0..61), or empty string if out of range.
 */
export function regionName(regionIndex: number): string {
  if (regionIndex < 0 || regionIndex >= REGION_NAMES.length) {
    return '';
  }
  return REGION_NAMES[regionIndex]!;
}

/**
 * Converts a MAPTABLE longitude and latitude to map pixel (x, y).
 */
export function mapPixel(longitude: number, latitude: number): { x: number; y: number } {
  return {
    x: Math.trunc(longitude / 128),
    y: 499 - Math.trunc(latitude / 128),
  };
}

const BLOCK_LETTERS = ['N', 'W', 'L', 'S', 'B', 'M'] as const;
const RECORDS_PER_REGION = 4;
const LOCATION_RECORD_IN_REGION = 0;
const DUNGEON_RECORD_IN_REGION = 1;
const MAP_TABLE_RECORD_IN_REGION = 2;
const NAMES_RECORD_IN_REGION = 3;
const MAP_TABLE_ENTRY_SIZE = 17;
const DOOR_SIZE = 6;
const LOCATION_HEADER_SIZE = 45 + 26 + 32 + 9;
const LOCATION_NAME_AT = 71;
const DUNGEON_HEADER_SIZE = 17;
const BLOCK_ENTRY_SIZE = 4;
const ORSINIUM_LOCATION_ID = 50015;

export interface MapTableEntry {
  mapId: number;
  longitude: number;
  latitude: number;
  locationType: number;
  dungeonType: number;
  discovered: boolean;
}

export interface DungeonBlockRef {
  x: number;
  z: number;
  bitfield: number;
  blockName: string;
  isStartingBlock: boolean;
}

export interface DungeonRecord {
  regionIndex: number;
  locationIndex: number;
  name: string;
  locationId: number;
  exteriorLocationId: number;
  map: MapTableEntry;
  blocks: DungeonBlockRef[];
}

export function dungeonBlockName(bitfield: number): string {
  const letterIndex = (bitfield >>> 11) & 0x1f;
  const letter = BLOCK_LETTERS[letterIndex];
  if (!letter) {
    throw new Error(`MAPS.BSA in ARENA2 has a damaged dungeon block entry; replace it from a clean Daggerfall install: letter ${letterIndex}`);
  }
  const num = bitfield & 0x3ff;
  return `${letter}${String(num).padStart(7, '0')}.RDB`;
}

function readRegionLocations(
  maps: ClassicBsa,
  region: number,
): { table: MapTableEntry[]; byExteriorId: Map<number, number> } {
  const names = new ByteReader(maps.record(region * RECORDS_PER_REGION + NAMES_RECORD_IN_REGION));
  if (names.size < 4) {
    return { table: [], byExteriorId: new Map() };
  }
  const count = names.u32(0);
  const table = new ByteReader(
    maps.record(region * RECORDS_PER_REGION + MAP_TABLE_RECORD_IN_REGION),
  );
  const locations = new ByteReader(
    maps.record(region * RECORDS_PER_REGION + LOCATION_RECORD_IN_REGION),
  );
  const entries: MapTableEntry[] = [];
  const byExteriorId = new Map<number, number>();

  for (let i = 0; i < count; i++) {
    const at = i * MAP_TABLE_ENTRY_SIZE;
    const mapId = table.i32(at);
    const bits = table.u32(at + 4);
    const longitude = (bits & 0x1ffffff) >>> 8;
    const locationType = ((bits << 2) >>> 27) | 0;
    const discovered = ((bits >>> 24) & 0x40) !== 0;
    const latitude = ((table.i32(at + 8) >>> 0) & 0xffffff) >>> 8;
    const dungeonType = table.u8(at + 12);

    entries.push({
      mapId,
      longitude,
      latitude,
      locationType,
      dungeonType,
      discovered,
    });

    let r = locations.u32(i * 4) + count * 4;
    r += 4 + locations.u32(r) * DOOR_SIZE;
    const extId = locations.u16(r + 33);
    if (!byExteriorId.has(extId)) {
      byExteriorId.set(extId, i);
    }
  }

  return { table: entries, byExteriorId };
}

/** Prefixes of surface (.RMB) block names, by the exterior's block index. */
const RMB_BLOCK_PREFIXES = [
  'TVRN', 'GENR', 'RESI', 'WEAP', 'ARMR', 'ALCH', 'BANK', 'BOOK',
  'CLOT', 'FURN', 'GEMS', 'LIBR', 'PAWN', 'TEMP', 'TEMP', 'PALA',
  'FARM', 'DUNG', 'CAST', 'MANR', 'SHRI', 'RUIN', 'SHCK', 'GRVE',
  'FILL', 'KRAV', 'KDRA', 'KOWL', 'KMOO', 'KCAN', 'KFLA', 'KHOR',
  'KROS', 'KWHE', 'KSCA', 'KHAW', 'MAGE', 'THIE', 'DARK', 'FIGH',
  'CUST', 'WALL', 'MARK', 'SHIP', 'WITC',
] as const;
const RMB_LETTER2 = ['A', 'L', 'M', 'S'] as const;
const BUILDING_DATA_SIZE = 26;
const BUILDING_LIST_HEADER_SIZE = 7;
const EXTERIOR_NAME_SIZE = 32;
const EXTERIOR_HEADER_SIZE = 17;
const EXTERIOR_GRID = 64;

export interface LocationExterior {
  width: number;
  height: number;
  /** Surface block names, row by row (y * width + x), as the game resolves them from MAPS.BSA. */
  blockNames: string[];
}

/**
 * A surface block's name from its exterior grid entry (Daggerfall's MAPS.BSA rule, as in
 * Daggerfall Unity's MapsFile.ResolveRmbBlockName). Some names it makes are not in BLOCKS.BSA;
 * the game then looks for one with the same first four and last six characters.
 */
export function rmbBlockName(blockIndex: number, blockNumber: number, blockCharacter: number, letter1ForRmbName: number): string {
  const prefix = RMB_BLOCK_PREFIXES[blockIndex] ?? '';
  const letter1 = (blockCharacter & 0x10) !== 0 ? String.fromCharCode(letter1ForRmbName) : 'A';
  const letter2 = RMB_LETTER2[((2 * blockCharacter) & 0xff) >> 6]!;
  const numbers =
    blockIndex === 13 || blockIndex === 14
      ? String.fromCharCode((blockCharacter & 0xf) + 65) + String(blockNumber)
      : String(blockNumber).padStart(2, '0');
  return `${prefix}${letter1}${letter2}${numbers}.RMB`;
}

/** The surface blocks of a location (its MAPPITEM record), or undefined when it cannot be read. */
export function readLocationExterior(maps: ClassicBsa, region: number, locationIndex: number): LocationExterior | undefined {
  if (locationIndex < 0) return undefined;
  const names = new ByteReader(maps.record(region * RECORDS_PER_REGION + NAMES_RECORD_IN_REGION));
  if (names.size < 4) return undefined;
  const count = names.u32(0);
  if (locationIndex >= count) return undefined;
  const v = new ByteReader(maps.record(region * RECORDS_PER_REGION + LOCATION_RECORD_IN_REGION));
  let r = v.u32(locationIndex * 4) + count * 4;
  r += 4 + v.u32(r) * DOOR_SIZE + LOCATION_HEADER_SIZE;
  const buildingCount = v.u16(r);
  r += BUILDING_LIST_HEADER_SIZE + buildingCount * BUILDING_DATA_SIZE + EXTERIOR_NAME_SIZE;
  const width = v.u8(r + 8);
  const height = v.u8(r + 9);
  const letter1 = v.u8(r + 14);
  r += EXTERIOR_HEADER_SIZE;
  if (width * height > EXTERIOR_GRID) return undefined;
  const blockNames: string[] = [];
  for (let i = 0; i < width * height; i++) {
    blockNames.push(rmbBlockName(v.u8(r + i), v.u8(r + EXTERIOR_GRID + i), v.u8(r + 2 * EXTERIOR_GRID + i), letter1));
  }
  return { width, height, blockNames };
}

export function readDungeons(maps: ClassicBsa): DungeonRecord[] {
  const out: DungeonRecord[] = [];
  const regionCount = Math.floor(maps.count / RECORDS_PER_REGION);
  for (let region = 0; region < regionCount; region++) {
    const recordIndex = region * RECORDS_PER_REGION + DUNGEON_RECORD_IN_REGION;
    const entry = maps.entry(recordIndex);
    if (!entry.name.startsWith('MAPDITEM')) {
      throw new Error(
        `MAPS.BSA in ARENA2 is damaged (entry ${recordIndex} is ${entry.name} instead of MAPDITEM). Replace it from a clean Daggerfall install.`,
      );
    }
    if (entry.size === 0) continue;
    const v = new ByteReader(maps.record(recordIndex));
    const locations = readRegionLocations(maps, region);
    const dungeonCount = v.u32(0);
    const tableEnd = 4 + dungeonCount * 8;

    for (let i = 0; i < dungeonCount; i++) {
      const ownerExtId = v.u16(4 + i * 8 + 6);
      const ownerIdx = locations.byExteriorId.get(ownerExtId);
      const locationIndex = ownerIdx ?? -1;
      const map: MapTableEntry =
        ownerIdx !== undefined
          ? locations.table[ownerIdx]!
          : {
              mapId: 0,
              longitude: 0,
              latitude: 0,
              locationType: 0,
              dungeonType: 255,
              discovered: false,
            };

      let r = tableEnd + v.u32(4 + i * 8);
      const doorCount = v.u32(r);
      r += 4 + doorCount * DOOR_SIZE;
      const locationId = v.u16(r + 33);
      const exteriorLocationId = v.u32(r + 41);
      const name = v.fixedString(r + LOCATION_NAME_AT, 32);
      r += LOCATION_HEADER_SIZE;

      const blockCount = v.u16(r + 10);
      r += DUNGEON_HEADER_SIZE;
      const blocks: DungeonBlockRef[] = [];
      for (let b = 0; b < blockCount; b++, r += BLOCK_ENTRY_SIZE) {
        const x = v.i8(r);
        const z = v.i8(r + 1);
        const bitfield = v.u16(r + 2);
        const isStartingBlock = (bitfield & 0x400) !== 0;
        const blockName = dungeonBlockName(bitfield);
        blocks.push({
          x,
          z,
          bitfield,
          blockName,
          isStartingBlock,
        });
      }

      if (locationId === ORSINIUM_LOCATION_ID && blocks.length > 13) {
        blocks[13]!.z = -2;
      }

      out.push({
        regionIndex: region,
        locationIndex,
        name,
        locationId,
        exteriorLocationId,
        map,
        blocks,
      });
    }
  }
  return out;
}
