import {
  DUNGEON_TYPE_NAMES,
  type DungeonLocationType,
  type ProjectDungeon,
} from './classicTypes.ts';

export const PIXEL_WORLD_UNITS = 32768;
export const PIXEL_MAP_UNITS = 128;
export const FIRST_MAP_ID_HIGH = 1900;
export const MAX_DUNGEONS = 2048 - FIRST_MAP_ID_HIGH; // 148
export const DUNGEONS_PER_RANGE = MAX_DUNGEONS; // 148
export const FIRST_LOCATION_ID = 60000;

export const WorldClimate = {
  Ocean: 223,
  Desert: 224,
  Desert2: 225,
  Mountain: 226,
  Rainforest: 227,
  Swamp: 228,
  Subtropical: 229,
  MountainWoods: 230,
  Woodlands: 231,
  HauntedWoodlands: 232,
} as const;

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

export function regionName(regionIndex: number): string {
  if (!Number.isInteger(regionIndex) || regionIndex < 0 || regionIndex >= REGION_NAMES.length) {
    return '';
  }
  return REGION_NAMES[regionIndex]!;
}

export function slugOf(name: string): string {
  let slug = '';
  for (let i = 0; i < name.length; ++i) {
    const code = name.charCodeAt(i);
    const isAlnum =
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122);
    if (isAlnum) {
      slug += name[i]!.toLowerCase();
    } else if (slug.length > 0 && !slug.endsWith('-')) {
      slug += '-';
    }
  }
  slug = slug.replace(/-+$/, '');
  return slug.length === 0 ? 'dungeon' : slug;
}

export function globalDungeonNumber(dungeon: ProjectDungeon, idRange = 0): number {
  return idRange * DUNGEONS_PER_RANGE + dungeon.number;
}

export function dungeonPixelId(dungeon: ProjectDungeon): number {
  return dungeon.pixelY * 1000 + dungeon.pixelX;
}

export function dungeonMapId(dungeon: ProjectDungeon): number {
  return (((FIRST_MAP_ID_HIGH + dungeon.number) << 20) | dungeonPixelId(dungeon)) >>> 0;
}

export function exteriorLocationId(dungeon: ProjectDungeon, idRange = 0): number {
  return (FIRST_LOCATION_ID + 2 * globalDungeonNumber(dungeon, idRange)) & 0xffff;
}

export function dungeonLocationId(dungeon: ProjectDungeon, idRange = 0): number {
  return (FIRST_LOCATION_ID + 2 * globalDungeonNumber(dungeon, idRange) + 1) & 0xffff;
}

export function locationTypeName(locationType: DungeonLocationType): string {
  switch (locationType) {
    case 'Keep':
      return 'DungeonKeep';
    case 'Ruin':
      return 'DungeonRuin';
    case 'Graveyard':
      return 'Graveyard';
    case 'Labyrinth':
    default:
      return 'DungeonLabyrinth';
  }
}

export interface DfuClimateSettingsJson {
  WorldClimate: number;
  ClimateType: string;
  NatureSet: string;
  GroundArchive: number;
  NatureArchive: number;
  SkyBase: number;
  People: string;
  Names: string;
}

export function climateJson(worldClimate: number): DfuClimateSettingsJson {
  let type = 'Temperate';
  let nature = 'Nature_TemperateWoodland';
  let ground = 302;
  let natureArchive = 504;
  let sky = 16;
  let people = 'Breton';

  switch (worldClimate) {
    case WorldClimate.Ocean:
      type = 'Swamp';
      nature = 'Nature_TemperateWoodland';
      ground = 402;
      natureArchive = 504;
      sky = 24;
      people = 'Breton';
      break;
    case WorldClimate.Desert:
    case WorldClimate.Desert2:
      type = 'Desert';
      nature = 'Nature_Desert';
      ground = 2;
      natureArchive = 503;
      sky = 8;
      people = 'Redguard';
      break;
    case WorldClimate.Mountain:
      type = 'Mountain';
      nature = 'Nature_Mountains';
      ground = 102;
      natureArchive = 510;
      sky = 0;
      people = 'Nord';
      break;
    case WorldClimate.Rainforest:
      type = 'Swamp';
      nature = 'Nature_RainForest';
      ground = 402;
      natureArchive = 500;
      sky = 24;
      people = 'Redguard';
      break;
    case WorldClimate.Swamp:
      type = 'Swamp';
      nature = 'Nature_Swamp';
      ground = 402;
      natureArchive = 502;
      sky = 24;
      people = 'Breton';
      break;
    case WorldClimate.Subtropical:
      type = 'Desert';
      nature = 'Nature_SubTropical';
      ground = 2;
      natureArchive = 501;
      sky = 24;
      people = 'Breton';
      break;
    case WorldClimate.MountainWoods:
      type = 'Temperate';
      nature = 'Nature_WoodlandHills';
      ground = 102;
      natureArchive = 506;
      sky = 16;
      people = 'Breton';
      break;
    case WorldClimate.HauntedWoodlands:
      type = 'Temperate';
      nature = 'Nature_HauntedWoodlands';
      ground = 302;
      natureArchive = 508;
      sky = 16;
      people = 'Breton';
      break;
    default:
      break;
  }

  return {
    WorldClimate: worldClimate,
    ClimateType: type,
    NatureSet: nature,
    GroundArchive: ground,
    NatureArchive: natureArchive,
    SkyBase: sky,
    People: people,
    Names: 'Nord',
  };
}

/**
 * Computes the Bunnyfall world-data filename for an editor dungeon:
 * `locationnew-bunnyfall-${globalNumber}-${slug}-${regionIndex}.json`
 */
export function locationFileName(dungeon: ProjectDungeon, idRange = 0): string {
  const globalNumber = globalDungeonNumber(dungeon, idRange);
  return `locationnew-bunnyfall-${globalNumber}-${slugOf(dungeon.name)}-${dungeon.regionIndex}.json`;
}

export interface BunnyfallLocationJson {
  Loaded: boolean;
  Name: string;
  RegionName: string;
  HasDungeon: boolean;
  /** Set on every location Astrolabe writes; Bunnyfall keeps such a dungeon from being shrunk or copied. */
  EditorDungeon?: boolean;
  MapTableData: {
    MapId: number;
    Latitude: number;
    Longitude: number;
    /** An enum name, or (a location read from MAPS.BSA) its number: the game's reader takes either. */
    LocationType: string | number;
    DungeonType: string | number;
    Discovered: boolean;
    Key: number;
  };
  Exterior: {
    RecordElement: {
      Header: {
        X: number;
        Y: number;
        IsExterior: number;
        Unknown2: number;
        LocationId: number;
        IsInterior: number;
        ExteriorLocationId: number;
        LocationName: string;
      };
    };
    BuildingCount: number;
    Buildings: unknown[];
    ExteriorData: {
      AnotherName: string;
      MapId: number;
      LocationId: number;
      Width: number;
      Height: number;
      PortTownAndUnknown: number;
      BlockNames: string[];
    };
  };
  Dungeon: {
    RecordElement: {
      Header: {
        X: number;
        Y: number;
        IsExterior: number;
        Unknown2: number;
        LocationId: number;
        IsInterior: number;
        ExteriorLocationId: number;
        LocationName: string;
      };
    };
    Header: {
      BlockCount: number;
    };
    Blocks: Array<{
      X: number;
      Z: number;
      IsStartingBlock: boolean;
      BlockName: string;
      WaterLevel: number;
      CastleBlock: boolean;
    }>;
  };
  Climate: DfuClimateSettingsJson;
  Politic: number;
  RegionIndex: number;
  LocationIndex: number;
}

/**
 * Generates the Bunnyfall world-data JSON for a custom dungeon location,
 * matching `world_export.cpp::locationJson`.
 */
export function locationJson(
  dungeon: ProjectDungeon,
  worldClimate: number = WorldClimate.Woodlands,
  idRange = 0,
  exteriorBlocks?: { width: number; height: number; blockNames: string[] },
): BunnyfallLocationJson {
  const worldX = dungeon.pixelX * PIXEL_WORLD_UNITS + PIXEL_WORLD_UNITS / 2;
  const worldY = (499 - dungeon.pixelY) * PIXEL_WORLD_UNITS + PIXEL_WORLD_UNITS / 2;
  const extLocId = exteriorLocationId(dungeon, idRange);
  const dngLocId = dungeonLocationId(dungeon, idRange);

  const header = (exterior: boolean) => ({
    X: worldX,
    Y: worldY,
    IsExterior: exterior ? 32768 : 0,
    Unknown2: 0,
    LocationId: exterior ? extLocId : dngLocId,
    IsInterior: exterior ? 0 : 1,
    ExteriorLocationId: exterior ? 0 : extLocId,
    LocationName: dungeon.name,
  });

  const blocks = dungeon.cells.map((c) => ({
    X: c.x,
    Z: c.z,
    IsStartingBlock: c.isStartingBlock,
    BlockName: c.blockName,
    WaterLevel: c.waterLevel ?? 10000,
    CastleBlock: Boolean(c.castleBlock),
  }));

  const clampedDungeonType = Math.max(
    0,
    Math.min(DUNGEON_TYPE_NAMES.length - 1, dungeon.dungeonType | 0),
  );

  return {
    Loaded: true,
    Name: dungeon.name,
    RegionName: regionName(dungeon.regionIndex),
    HasDungeon: true,
    EditorDungeon: true,
    MapTableData: {
      MapId: dungeonMapId(dungeon),
      Latitude: (499 - dungeon.pixelY) * PIXEL_MAP_UNITS + PIXEL_MAP_UNITS / 2,
      Longitude: dungeon.pixelX * PIXEL_MAP_UNITS + PIXEL_MAP_UNITS / 2,
      LocationType: locationTypeName(dungeon.locationType),
      DungeonType: DUNGEON_TYPE_NAMES[clampedDungeonType]!,
      Discovered: dungeon.discovered,
      Key: 0,
    },
    Exterior: {
      RecordElement: {
        Header: header(true),
      },
      BuildingCount: 0,
      Buildings: [],
      ExteriorData: {
        AnotherName: dungeon.name,
        MapId: dungeonPixelId(dungeon),
        LocationId: extLocId,
        Width: exteriorBlocks ? exteriorBlocks.width : 1,
        Height: exteriorBlocks ? exteriorBlocks.height : 1,
        PortTownAndUnknown: 0,
        BlockNames: exteriorBlocks ? exteriorBlocks.blockNames : [dungeon.entrance],
      },
    },
    Dungeon: {
      RecordElement: {
        Header: header(false),
      },
      Header: {
        BlockCount: dungeon.cells.length,
      },
      Blocks: blocks,
    },
    Climate: climateJson(worldClimate),
    Politic: dungeon.regionIndex + 128,
    RegionIndex: dungeon.regionIndex,
    LocationIndex: 0,
  };
}
