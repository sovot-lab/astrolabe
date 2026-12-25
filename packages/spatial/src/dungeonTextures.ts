import { climateBaseType, WorldClimate, type StageLocation } from '@astrolabe/core';

/** Slot count of a classic dungeon texture table (`DungeonTextureTables.TableLength`). */
export const DUNGEON_TEXTURE_TABLE_LENGTH = 6;

/** Classic default dungeon texture table, read from linear offset 0x28617C. */
export const DEFAULT_DUNGEON_TEXTURE_TABLE: readonly number[] = Object.freeze([119, 120, 122, 123, 124, 168]);

/** Base archive of the climate-shifted dungeon set (74 + climate base type). */
export const CLIMATE_SHIFTED_ARCHIVE = 74;

/** Valid dungeon wall/floor/ceiling archives for slots 0..4. */
export const VALID_DUNGEON_SLOT_ARCHIVES: readonly number[] = Object.freeze([
  19, 20, 22, 23, 24,
  119, 120, 122, 123, 124,
  319, 320, 322, 323, 324,
  419, 420, 422, 423, 424,
]);

/** Valid sewer archives for slot 5 (sewer archives carry extra records required by classic meshes). */
export const VALID_SEWER_ARCHIVES: readonly number[] = Object.freeze([68, 168, 368, 468]);

export interface DungeonTexturePreset {
  readonly id: string;
  readonly label: string;
  readonly table: readonly number[];
}

export const DUNGEON_TEXTURE_PRESETS: readonly DungeonTexturePreset[] = Object.freeze([
  { id: 'default', label: 'Default (Mountain)', table: [119, 120, 122, 123, 124, 168] },
  { id: 'crypt', label: 'Temperate Crypt', table: [319, 320, 322, 323, 324, 368] },
  { id: 'desert', label: 'Desert Ruin', table: [19, 20, 22, 23, 24, 68] },
  { id: 'swamp', label: 'Swamp Cavern', table: [419, 420, 422, 423, 424, 468] },
  { id: 'castle', label: 'Castle Keep', table: [120, 119, 319, 323, 124, 168] },
  { id: 'mine', label: 'Deep Mine', table: [123, 124, 122, 423, 424, 468] },
]);

const TABLE_SLOT_BY_ARCHIVE: ReadonlyMap<number, number> = new Map(
  DEFAULT_DUNGEON_TEXTURE_TABLE.map((archive, slot) => [archive, slot]),
);

// Matches classic TravelTimeCalculator.climateIndices starting at WorldClimate.Ocean (223).
const CLASSIC_CLIMATE_INDICES = [0, 0, 1, 2, 3, 4, 5, 6, 7, 8] as const;
const CLIMATE_TEXTURE_ARCHIVE_INDICES = [0, 0, 1, 4, 4, 0, 3, 3, 3, 0] as const;
const CLASSIC_CLIMATE_ARCHIVES = [19, 119, 319, 419, 119] as const;

export function isDungeonTextureTable(value: unknown): value is readonly number[] {
  return (
    Array.isArray(value) &&
    value.length === DUNGEON_TEXTURE_TABLE_LENGTH &&
    value.every((v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 512)
  );
}

/**
 * Mirrors classic `DungeonTextureTables.ApplyTextureTable`: archive 74 shifts by climate base type
 * (Desert 0, Mountain 100, Temperate 300, Swamp 400); archives 119, 120, 122, 123, 124, and 168 read
 * slots 0..5 of the dungeon texture table; every other archive passes through unchanged.
 */
export function applyDungeonTextureTable(
  textureArchive: number,
  worldClimate: number,
  dungeonTextureTable: readonly number[] = DEFAULT_DUNGEON_TEXTURE_TABLE,
): number {
  if (textureArchive === CLIMATE_SHIFTED_ARCHIVE) return textureArchive + climateBaseType(worldClimate);
  const slot = TABLE_SLOT_BY_ARCHIVE.get(textureArchive);
  if (slot === undefined) return textureArchive;
  const table = isDungeonTextureTable(dungeonTextureTable) ? dungeonTextureTable : DEFAULT_DUNGEON_TEXTURE_TABLE;
  return table[slot]!;
}

/** Resolves the six-slot texture table on a stage, falling back to the classic default table. */
export function resolveStageDungeonTextureTable(stage: StageLocation | undefined): readonly number[] {
  const explicit = stage?.textureTable;
  return isDungeonTextureTable(explicit) ? explicit : DEFAULT_DUNGEON_TEXTURE_TABLE;
}

export function matchDungeonTexturePreset(table: readonly number[]): string {
  if (!isDungeonTextureTable(table)) return 'default';
  for (const preset of DUNGEON_TEXTURE_PRESETS) {
    if (preset.table.every((v, i) => v === table[i])) return preset.id;
  }
  return 'custom';
}

/** Mirrors classic `DFRandom.srand` / `rand` and `DungeonTextureTables.RandomTextureTableClassic`. */
export function generateClassicDungeonTextureTable(
  seed: number,
  worldClimate: number = WorldClimate.Woodlands,
): number[] {
  const climate = worldClimate === WorldClimate.Ocean ? WorldClimate.Swamp : worldClimate;
  const rawIdx = Math.max(0, Math.min(CLASSIC_CLIMATE_INDICES.length - 1, climate - WorldClimate.Ocean));
  const classicIdx = CLASSIC_CLIMATE_INDICES[rawIdx]!;
  const archiveIdx = CLIMATE_TEXTURE_ARCHIVE_INDICES[classicIdx]!;
  const baseArchive = CLASSIC_CLIMATE_ARCHIVES[archiveIdx]!;
  const climateBasedIdx = Math.max(0, Math.min(CLIMATE_TEXTURE_ARCHIVE_INDICES.length - 1, climate - WorldClimate.Desert));
  const sewerArchive = 68 + 100 * CLIMATE_TEXTURE_ARCHIVE_INDICES[climateBasedIdx]!;

  let next = BigInt(seed >>> 0);
  const randRangeInclusive = (min: number, max: number): number => {
    next = (next * 1103515245n + 12345n) & 0xffffffffffffffffn;
    const r = Number((next >> 16n) & 0x7fffn);
    return (r % (max - min + 1)) + min;
  };

  const out: number[] = [];
  for (let i = 0; i < 5; i++) {
    let offset = randRangeInclusive(0, 4);
    if (offset === 2) offset = 4;
    out.push(baseArchive + offset);
  }
  out.push(sewerArchive);
  return out;
}
