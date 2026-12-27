import {
  DECOR_CATALOG_FLATS,
  DECOR_CATALOG_MODELS,
  DECOR_CATEGORIES,
} from '@astrolabe/core';

export { DECOR_CATEGORIES };

export interface ClassicArch3dPropDef {
  modelId: number;
  label: string;
  category: string;
  description: string;
  tags?: string;
}

export interface ClassicFlatPropDef {
  archive: number;
  record: number;
  label: string;
  category: string;
  tags?: string;
}

export interface FaceTextureSwatch {
  archive: number;
  record: number;
  label: string;
}

export interface ScenarioPresetDef {
  id: string;
  label: string;
  summary: string;
  kind: 'encounter' | 'loot' | 'scenario';
  enemyId?: number;
  enemyName?: string;
  count?: number;
  levelTier?: number;
  containerName?: string;
  lootTable?: 'gold' | 'potion' | 'weapon' | 'armor' | 'artifact' | 'key';
  lockLevel?: number;
  grantsKeyId?: string;
  beatKind?: 'entryMessage' | 'objective' | 'unlockGate' | 'bossDefeat' | 'exitUnlock';
  order?: number;
  title?: string;
  text?: string;
}

export const CLASSIC_ARCH3D_ARCHITECTURE: readonly ClassicArch3dPropDef[] = [
  { modelId: 67014, label: 'Entrance Alcove', category: 'Corridors', description: 'C08' },
  { modelId: 67000, label: 'Crypt Corridor', category: 'Corridors', description: 'C00' },
  { modelId: 67005, label: 'Crypt T-Junction', category: 'Junctions', description: 'C0E' },
  { modelId: 67009, label: '90-Deg Elbow Turn', category: 'Junctions', description: 'C0I' },
  { modelId: 67004, label: '4-Way Cross Hall', category: 'Junctions', description: 'C0G' },
  { modelId: 67016, label: 'Grand Staircase', category: 'Stairs', description: 'C1D' },
  { modelId: 67024, label: 'Short Stone Ramp', category: 'Stairs', description: 'C0O' },
  { modelId: 68000, label: 'Reliquary Vault', category: 'Chambers', description: 'R01' },
  { modelId: 68001, label: 'Boss Sanctum Hall', category: 'Chambers', description: 'R01' },
  { modelId: 55005, label: 'Ironbound Door', category: 'Doors', description: 'DOR' },
  { modelId: 70300, label: 'Dungeon Exit Door', category: 'Doors', description: 'EXT' },
];

export const CLASSIC_ARCH3D_PROPS: readonly ClassicArch3dPropDef[] = [
  { modelId: 41100, label: 'Wooden Chair', category: 'Seating', description: 'CHR' },
  { modelId: 41108, label: 'Wooden Table', category: 'Tables', description: 'TBL' },
  { modelId: 41110, label: 'Dining Table', category: 'Tables', description: 'TBL' },
  { modelId: 41115, label: 'Wide A-Frame Rack', category: 'Dungeon Prop', description: 'RCK' },
  { modelId: 41116, label: 'Peaked Stone Fireplace', category: 'Hearth', description: 'FPL' },
  { modelId: 41118, label: 'Anvil', category: 'Stations', description: 'ANV' },
  { modelId: 41120, label: 'Pipe Organ', category: 'Instrument', description: 'ORG' },
  { modelId: 41122, label: 'High-Backed Armchair', category: 'Seating', description: 'CHR' },
  { modelId: 41124, label: 'Pantry Shelf with Barrel', category: 'Storage', description: 'SHF' },
  { modelId: 41220, label: 'Spire Fountain', category: 'Water', description: 'FNT' },
  { modelId: 41221, label: 'Stone Fountain', category: 'Water', description: 'FNT' },
  { modelId: 41302, label: 'Torture Table', category: 'Dungeon Prop', description: 'DGN' },
  { modelId: 41309, label: 'Black Stone Altar', category: 'Altars', description: 'ALT' },
  { modelId: 41901, label: 'Wooden Pillar Post', category: 'Architecture', description: 'PLR' },
  { modelId: 70300, label: 'Dungeon Exit Door', category: 'Architecture', description: 'EXT' },
];

export const CLASSIC_FLAT_PROPS: readonly ClassicFlatPropDef[] = [
  { archive: 210, record: 0, label: 'Bowl with Fire', category: 'Lighting' },
  { archive: 210, record: 1, label: 'Campfire', category: 'Lighting' },
  { archive: 210, record: 3, label: 'Candle', category: 'Lighting' },
  { archive: 210, record: 5, label: 'Tall Candelabra', category: 'Lighting' },
  { archive: 210, record: 6, label: 'Skull Torch', category: 'Lighting' },
  { archive: 216, record: 46, label: 'Treasure Coffer', category: 'Loot' },
  { archive: 206, record: 8, label: 'Scatter of Bones', category: 'Clutter' },
  { archive: 210, record: 19, label: 'Fire on a Pedestal', category: 'Lighting' },
  { archive: 211, record: 31, label: 'Wooden Trunk', category: 'Storage' },
  { archive: 211, record: 35, label: 'Stone Basin', category: 'Altars' },
  { archive: 199, record: 11, label: 'Amber Point Light', category: 'Marker' },
  { archive: 199, record: 16, label: 'Monster Spawn Node', category: 'Marker' },
];

const ARCH_KIT_MODEL_IDS = new Set(CLASSIC_ARCH3D_ARCHITECTURE.map((a) => a.modelId));

export const ALL_ARCH3D_DECOR_PROPS: readonly ClassicArch3dPropDef[] = DECOR_CATALOG_MODELS
  .filter((m) => !ARCH_KIT_MODEL_IDS.has(m.modelId))
  .map((m) => ({
    modelId: m.modelId,
    label: m.label,
    category: m.category,
    description: m.description,
    tags: m.tags,
  }));

export const ALL_FLAT_DECOR_PROPS: readonly ClassicFlatPropDef[] = DECOR_CATALOG_FLATS.map((f) => ({
  archive: f.archive,
  record: f.record,
  label: f.label,
  category: f.category,
  tags: f.tags,
}));

export const DUNGEON_FACE_TEXTURES: readonly FaceTextureSwatch[] = [
  { archive: 120, record: 0, label: 'Crypt Ashlar (120.0)' },
  { archive: 120, record: 1, label: 'Vault Masonry (120.1)' },
  { archive: 120, record: 2, label: 'Crypt Flagstone (120.2)' },
  { archive: 120, record: 3, label: 'Crypt Ceiling (120.3)' },
  { archive: 119, record: 0, label: 'Mountain Crypt Wall (119.0)' },
  { archive: 119, record: 2, label: 'Damp Cobble (119.2)' },
  { archive: 119, record: 4, label: 'Mossy Crypt (119.4)' },
  { archive: 153, record: 0, label: 'Tomb Relief (153.0)' },
  { archive: 153, record: 2, label: 'Reliquary Stone (153.2)' },
  { archive: 168, record: 1, label: 'Sewer Masonry (168.1)' },
];

export const SCENARIO_PRESETS: readonly ScenarioPresetDef[] = [
  {
    id: 'enc-skeleton',
    label: 'Skeleton Guardian',
    summary: 'Undead sentry (mobile #15) placed in active chamber.',
    kind: 'encounter',
    enemyId: 15,
    enemyName: 'Skeleton Guardian',
    count: 1,
    levelTier: 3,
  },
  {
    id: 'enc-imp',
    label: 'Crypt Imp Pack',
    summary: 'Pair of hostile imps (mobile #1) guarding narrow halls.',
    kind: 'encounter',
    enemyId: 1,
    enemyName: 'Crypt Imp',
    count: 2,
    levelTier: 2,
  },
  {
    id: 'enc-lich',
    label: 'Ancient Lich Boss',
    summary: 'High-tier spellcaster boss (mobile #33) near exit.',
    kind: 'encounter',
    enemyId: 33,
    enemyName: 'Ancient Lich',
    count: 1,
    levelTier: 7,
  },
  {
    id: 'loot-key-chest',
    label: 'Silver Key Chest',
    summary: 'Unlocked coffer granting crypt-silver-key on search.',
    kind: 'loot',
    containerName: 'Silver Key Chest',
    lootTable: 'key',
    lockLevel: 0,
    grantsKeyId: 'crypt-silver-key',
  },
  {
    id: 'loot-gold-coffer',
    label: 'Gilded Treasure Chest',
    summary: 'Locked chest (level 4) stocked with dungeon gold.',
    kind: 'loot',
    containerName: 'Gilded Treasure Chest',
    lootTable: 'gold',
    lockLevel: 4,
  },
  {
    id: 'beat-entry',
    label: 'Entry Quest Beat',
    summary: 'Introductory journal beat shown on dungeon entry.',
    kind: 'scenario',
    beatKind: 'entryMessage',
    order: 1,
    title: 'Enter the Sanctum',
    text: 'Locate the key chest and unlock the inner shrine gate.',
  },
  {
    id: 'beat-exit',
    label: 'Exit Unlock Beat',
    summary: 'Marks objective completion and enables dungeon exit.',
    kind: 'scenario',
    beatKind: 'exitUnlock',
    order: 3,
    title: 'Escape the Crypt',
    text: 'Return through the unlocked portal after claiming the relic.',
  },
];

/** Male sprite archives of the class enemies, ids 128 to 146, from DFU EnemyBasics. */
const CLASS_ENEMY_ARCHIVES = [486, 476, 490, 478, 486, 490, 484, 484, 480, 484, 484, 480, 488, 482, 482, 488, 488, 488, 399];

/** Maps a Daggerfall MobileTypes enemyId to its verified ARENA2 sprite archive. */
export function classicEnemyTextureArchive(enemyId: number): { archive: number; record: number } {
  const id = Math.round(enemyId);
  if (id >= 0 && id <= 42 && id !== 39) {
    return { archive: 255 + id, record: 0 };
  }
  return { archive: CLASS_ENEMY_ARCHIVES[id - 128] ?? 270, record: 0 };
}

/** Maps a loot table name to its verified ARENA2 TEXTURE.216 treasure record. */
export function classicLootTexture(lootTable: string): { archive: number; record: number } {
  switch (lootTable) {
    case 'gold':
      return { archive: 216, record: 0 };
    case 'artifact':
      return { archive: 216, record: 2 };
    case 'key':
      return { archive: 216, record: 3 };
    case 'potion':
    case 'potions':
      return { archive: 216, record: 34 };
    case 'weapon':
    case 'weapons':
      return { archive: 216, record: 29 };
    case 'armor':
      return { archive: 216, record: 36 };
    default:
      return { archive: 216, record: 1 };
  }
}
