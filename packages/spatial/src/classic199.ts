import type { DocComponent, DocNode, FlatComponent, NodeKind } from '@astrolabe/core';
export { classicActionAxisVector, describeClassicAction, isClassicRotateAction } from '@astrolabe/core';

/** Canonical classic Daggerfall mobile IDs (0..33 monsters, 128..146 humanoids). */
export const CLASSIC_MOBILE_NAMES: Readonly<Record<number, string>> = {
  0: 'Rat',
  1: 'Imp',
  2: 'Spriggan',
  3: 'Giant Bat',
  4: 'Grizzly Bear',
  5: 'Sabertooth Tiger',
  6: 'Spider',
  7: 'Orc',
  8: 'Centaur',
  9: 'Werewolf',
  10: 'Nymph',
  11: 'Slaughterfish',
  12: 'Orc Sergeant',
  13: 'Harpy',
  14: 'Wereboar',
  15: 'Skeletal Warrior',
  16: 'Giant',
  17: 'Zombie',
  18: 'Ghost',
  19: 'Mummy',
  20: 'Giant Scorpion',
  21: 'Orc Shaman',
  22: 'Gargoyle',
  23: 'Wraith',
  24: 'Orc Warlord',
  25: 'Frost Daedra',
  26: 'Fire Daedra',
  27: 'Daedroth',
  28: 'Vampire',
  29: 'Daedra Seducer',
  30: 'Vampire Ancient',
  31: 'Daedra Lord',
  32: 'Lich',
  33: 'Ancient Lich',
  128: 'Mage',
  129: 'Spellsword',
  130: 'Battlemage',
  131: 'Sorcerer',
  132: 'Healer',
  133: 'Nightblade',
  134: 'Bard',
  135: 'Burglar',
  136: 'Rogue',
  137: 'Acrobat',
  138: 'Thief',
  139: 'Assassin',
  140: 'Monk',
  141: 'Archer',
  142: 'Ranger',
  143: 'Barbarian',
  144: 'Warrior',
  145: 'Knight',
  146: 'Guard',
};

export interface Classic199RecordMeta {
  readonly record: number;
  readonly role: string;
  readonly summary: string;
  readonly promoteTargetKind: 'encounter' | 'loot' | 'scenario' | null;
}

export const CLASSIC_199_RECORDS: Readonly<Record<number, Classic199RecordMeta>> = {
  8: { record: 8, role: 'Dungeon Exit', summary: 'Classic exit teleport return anchor.', promoteTargetKind: null },
  10: { record: 10, role: 'Block Start', summary: 'Classic start marker carrying waterLevel and castle flags.', promoteTargetKind: null },
  11: { record: 11, role: 'Quest Marker', summary: 'Classic quest placement marker.', promoteTargetKind: 'scenario' },
  12: { record: 12, role: 'Random Monster', summary: 'Random encounter slot seeded from dungeon table.', promoteTargetKind: 'encounter' },
  15: { record: 15, role: 'Quest Monster', summary: 'Quest-specific monster spawn marker.', promoteTargetKind: 'encounter' },
  16: { record: 16, role: 'Monster', summary: 'Fixed mobile spawn (mobile id in magnitude).', promoteTargetKind: 'encounter' },
  18: { record: 18, role: 'Quest Item', summary: 'Classic quest item placement marker.', promoteTargetKind: 'scenario' },
  19: { record: 19, role: 'Treasure', summary: 'Classic random treasure pile marker.', promoteTargetKind: 'loot' },
  20: { record: 20, role: 'Special Marker', summary: 'Classic teleport or special dungeon marker.', promoteTargetKind: null },
};

export interface DecodedClassic199Info {
  record: number;
  role: string;
  summary: string;
  mobileId: number;
  mobileName: string;
  waterLevel: number | null;
  castleBlock: boolean;
  lockLevel: number;
  canPromote: boolean;
  promoteTargetKind: 'encounter' | 'loot' | 'scenario' | null;
}

export function decodeClassic199Flat(flat: FlatComponent): DecodedClassic199Info {
  const rec = flat.textureRecord;
  const meta = CLASSIC_199_RECORDS[rec] ?? {
    record: rec,
    role: `Marker 199.${rec}`,
    summary: 'Unclassified classic 199 editor marker.',
    promoteTargetKind: null,
  };
  const mag = (flat.magnitude ?? 0) & 0xff;
  const snd = (flat.soundIndex ?? 0) & 0xff;
  // DFU masks fixed markers to one byte and reads soundIndex as the spawn distance type.
  const mobileId = rec === 15 || rec === 16 ? mag : mag | (snd << 8);
  const mobileName = CLASSIC_MOBILE_NAMES[mobileId] ?? (mobileId === 0 ? 'Rat / Table Default' : `Mobile #${mobileId}`);
  const isStart = rec === 10;
  return {
    record: rec,
    role: meta.role,
    summary: meta.summary,
    mobileId,
    mobileName,
    waterLevel: isStart ? (snd !== 0 ? -8 * snd : 10000) : null,
    castleBlock: isStart && mag !== 0,
    lockLevel: flat.flags ?? 0,
    canPromote: meta.promoteTargetKind !== null,
    promoteTargetKind: meta.promoteTargetKind,
  };
}

export const RDB_ACTION_TELEPORT = 0x0e;

export function isClassicTeleportAction(actionFlag: number): boolean {
  return actionFlag === RDB_ACTION_TELEPORT;
}

/** Converts an eligible 199.* flat marker node into a rich encounter, loot, or scenarioBeat node. */
export function promoteClassic199Node(
  node: DocNode,
  nextBeatOrder = 1,
): { patch: Partial<DocNode>; targetKind: 'encounter' | 'loot' | 'scenario' } | null {
  const flat = node.components.find((c): c is FlatComponent => c.kind === 'flat' && c.textureArchive === 199);
  if (!flat) return null;
  const info = decodeClassic199Flat(flat);
  if (!info.promoteTargetKind) return null;

  const baseComponents: DocComponent[] = node.components
    .filter((c) => c !== flat)
    .map((c) => (c.kind === 'classicPin' && c.rootIndex >= 0 ? { ...c, mode: 'detach' as const } : c));

  if (info.promoteTargetKind === 'encounter') {
    const enemyId = info.mobileId;
    const enemyName = CLASSIC_MOBILE_NAMES[enemyId] ?? `Mobile #${enemyId}`;
    const comp: DocComponent = {
      kind: 'encounter',
      enemyId,
      enemyName,
      displayName: enemyName,
      count: 1,
      levelTier: 1,
      behavior: 'guard',
    };
    return {
      targetKind: 'encounter',
      patch: { kind: 'encounter' as NodeKind, name: `${enemyName} (Promoted)`, components: [...baseComponents, comp] },
    };
  }

  if (info.promoteTargetKind === 'loot') {
    const comp: DocComponent = {
      kind: 'loot',
      containerName: node.name || 'Classic Treasure',
      lootTable: 'gold',
      lockLevel: info.lockLevel,
    };
    return {
      targetKind: 'loot',
      patch: { kind: 'loot' as NodeKind, name: 'Treasure (Promoted)', components: [...baseComponents, comp] },
    };
  }

  const comp: DocComponent = {
    kind: 'scenarioBeat',
    beatKind: 'objective',
    order: nextBeatOrder,
    title: info.role,
    text: flat.textureRecord === 18 ? 'Recover the quest item at this classic marker.' : 'Reach the classic quest marker.',
  };
  return {
    targetKind: 'scenario',
    patch: { kind: 'scenario' as NodeKind, name: `${info.role} (Promoted)`, components: [...baseComponents, comp] },
  };
}
