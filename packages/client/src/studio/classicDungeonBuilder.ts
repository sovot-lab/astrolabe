import {
  ClassicBsa,
  createDocumentFromClassicDungeon,
  type AstrolabeDocument,
  type ClassicDungeonPlacementSpec,
  type DocNode,
} from '@astrolabe/core';

/** Verified Castle Woodcroft 10-block multi-part layout from MAPS.BSA (region 17, locId 18776). */
export const WOODCROFT_PLACEMENTS: readonly ClassicDungeonPlacementSpec[] = [
  { x: 0, z: 0, blockName: 'N0000004.RDB', isStartingBlock: true },
  { x: 1, z: 0, blockName: 'N0000078.RDB', isStartingBlock: false },
  { x: 1, z: 1, blockName: 'W0000011.RDB', isStartingBlock: false },
  { x: -1, z: 0, blockName: 'B0000013.RDB', isStartingBlock: false },
  { x: 0, z: -1, blockName: 'B0000006.RDB', isStartingBlock: false },
  { x: 0, z: 1, blockName: 'B0000007.RDB', isStartingBlock: false },
  { x: 1, z: -1, blockName: 'B0000006.RDB', isStartingBlock: false },
  { x: 1, z: 2, blockName: 'B0000008.RDB', isStartingBlock: false },
  { x: 2, z: 0, blockName: 'B0000007.RDB', isStartingBlock: false },
  { x: 2, z: 1, blockName: 'B0000004.RDB', isStartingBlock: false },
] as const;

function appendChild(doc: AstrolabeDocument, parentId: string, node: DocNode): void {
  doc.nodes[node.id] = node;
  (doc.children[parentId] ??= []).push(node.id);
  doc.children[node.id] ??= [];
}

/**
 * Builds a populated 3-wing + 7-border classic ARENA2 dungeon using strictly real
 * BLOCKS.BSA rooms, ARCH3D.BSA models, TEXTURE.* flats/monsters/treasure, waypoints,
 * action chains, scripts, and scenario beats with zero generated meshes.
 */
export function buildWoodcroftReliquaryDocument(blocksBsa: ClassicBsa): AstrolabeDocument {
  const doc = createDocumentFromClassicDungeon(
    blocksBsa,
    {
      name: 'Woodcroft Reliquary',
      regionIndex: 17,
      locationIndex: 18776,
      locationType: 0,
      dungeonType: 3,
      discovered: true,
    },
    WOODCROFT_PLACEMENTS,
  );

  doc.title = 'Woodcroft Reliquary (Classic ARENA2 Multi-Part Dungeon)';
  doc.description = 'Multi-part classic ARENA2 dungeon across N0000004, N0000078, and W0000011 with B-block border caps.';
  doc.assetMode = 'arena2';
  doc.authoringMode = 'dungeonAndScenario';

  const wing1Id = 'cell-0-n0000004';
  const wing2Id = 'cell-1-n0000078';
  const wing3Id = 'cell-2-w0000011';

  // Keep only the starting wing classic spawn marker typed as spawn for reachability checks.
  for (const node of Object.values(doc.nodes)) {
    if (node.kind === 'spawn' && node.parentId !== wing1Id) {
      node.kind = 'flat';
      node.name = 'Classic 199.10 Secondary Marker';
    }
  }

  // Wing 1 (N0000004.RDB at (0,0)): Entrance Crypt & Guardhouse
  const wpWing1 = 'wr-wp-wing1-imp';
  appendChild(doc, wing1Id, {
    id: wpWing1,
    parentId: wing1Id,
    name: 'Wing 1 Imp Patrol',
    kind: 'scenario',
    t: [22.4, 6.4, 12.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'waypointPath',
      points: [[21.4, 6.4, 11.4], [23.2, 6.4, 11.4], [23.2, 6.4, 13.4], [21.4, 6.4, 13.4]],
      loop: true,
      waitSec: 0.6,
      speed: 2.4,
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-npc-aldric',
    parentId: wing1Id,
    name: 'Brother Aldric',
    kind: 'flat',
    t: [21.6, 6.4, 12.2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'flat',
      textureArchive: 334,
      textureRecord: 0,
      flags: 0,
      magnitude: 1,
      npcProfile: {
        name: 'Brother Aldric',
        lines: [
          'The eastern passage leads into the Reliquary Hall where the Orc Captain holds the Vault Sigil.',
          'Claim the iron key from the guardhouse coffer, unlock the sanctum gate, and vanquish the Ancient Lich.',
        ],
      },
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-enc-w1-imp',
    parentId: wing1Id,
    name: 'Crypt Imp Scout',
    kind: 'encounter',
    t: [22.8, 6.4, 12.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 1,
      enemyName: 'Imp',
      displayName: 'Crypt Imp Scout',
      count: 1,
      levelTier: 2,
      hp: 26,
      damageMin: 4,
      damageMax: 12,
      speed: 3.1,
      behavior: 'patrol',
      patrolPathId: wpWing1,
      customTags: ['scout', 'winged'],
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-enc-w1-skeletons',
    parentId: wing1Id,
    name: 'Skeleton Sentinel Pair',
    kind: 'encounter',
    t: [21.6, 6.4, 10.25],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 15,
      enemyName: 'Skeletal Warrior',
      displayName: 'Skeleton Sentinel',
      count: 2,
      levelTier: 3,
      hp: 45,
      damageMin: 6,
      damageMax: 15,
      speed: 2.3,
      behavior: 'guard',
      customTags: ['undead', 'sentry'],
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-enc-w1-spider',
    parentId: wing1Id,
    name: 'Giant Crypt Spider',
    kind: 'encounter',
    t: [4.6, 25.6, 5.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 6,
      enemyName: 'Spider',
      displayName: 'Giant Crypt Spider',
      count: 1,
      levelTier: 3,
      hp: 38,
      damageMin: 5,
      damageMax: 14,
      speed: 2.8,
      behavior: 'ambush',
      customTags: ['vermin'],
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-loot-w1-coffer',
    parentId: wing1Id,
    name: 'Guardhouse Supply Coffer',
    kind: 'loot',
    t: [22.0, 6.4, 13.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'loot',
      containerName: 'Guardhouse Supply Coffer',
      lootTable: 'weapon',
      lockLevel: 0,
      grantsKeyId: 'crypt-iron-key',
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-loot-w1-gold',
    parentId: wing1Id,
    name: 'Dusty Coin Hoard',
    kind: 'loot',
    t: [24.6, 6.4, 24.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'loot',
      containerName: 'Dusty Coin Hoard',
      lootTable: 'gold',
      lockLevel: 0,
    }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-prop-w1-crate',
    parentId: wing1Id,
    name: 'Wide A-Frame Rack (41115)',
    kind: 'pin',
    t: [23.3, 6.73, 11.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41115, description: 'RCK' }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-prop-w1-barrel',
    parentId: wing1Id,
    name: 'Pantry Shelf and Barrel (41124)',
    kind: 'pin',
    t: [23.5, 6.95, 12.1],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41124, description: 'SHF' }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-prop-w1-brazier',
    parentId: wing1Id,
    name: 'Peaked Stone Fireplace (41116)',
    kind: 'pin',
    t: [21.4, 7.44, 13.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41116, description: 'FPL' }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-light-w1-entry',
    parentId: wing1Id,
    name: 'Entrance Hall Torchlight',
    kind: 'light',
    t: [22.4, 8.2, 12.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'light', radius: 8, color: '#ffc978' }],
  });

  appendChild(doc, wing1Id, {
    id: 'wr-flat-w1-bones',
    parentId: wing1Id,
    name: 'Crypt Bones (206.8)',
    kind: 'flat',
    t: [21.0, 6.4, 9.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'flat', textureArchive: 206, textureRecord: 8, flags: 0, magnitude: 1 }],
  });

  // Wing 2 (N0000078.RDB at (1,0)): Central Hall & Reliquary Vault + Classic Exit 72100
  appendChild(doc, wing2Id, {
    id: 'wr-exit-portal',
    parentId: wing2Id,
    name: 'Woodcroft Exit Portal (199.8)',
    kind: 'exit',
    t: [69.2, 32.0, 47.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'exit', tag: 'woodcroft-exit' }],
  });

  const wpWing2 = 'wr-wp-wing2-orc';
  appendChild(doc, wing2Id, {
    id: wpWing2,
    parentId: wing2Id,
    name: 'Wing 2 Orc Captain Patrol',
    kind: 'scenario',
    t: [78.0, 19.2, 17.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'waypointPath',
      points: [[76.2, 19.2, 18.8], [78.6, 19.2, 18.8], [80.6, 19.2, 17.6], [77.0, 19.2, 15.8]],
      loop: false,
      waitSec: 1.0,
      speed: 2.1,
    }],
  });

  const orcId = 'wr-enc-w2-orc';
  appendChild(doc, wing2Id, {
    id: orcId,
    parentId: wing2Id,
    name: 'Orc Vault Captain',
    kind: 'encounter',
    t: [77.8, 19.2, 17.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 7,
      enemyName: 'Orc',
      displayName: 'Orc Vault Captain',
      count: 1,
      levelTier: 4,
      hp: 82,
      damageMin: 9,
      damageMax: 19,
      speed: 2.1,
      behavior: 'patrol',
      dropsKeyId: 'vault-sigil-key',
      patrolPathId: wpWing2,
      customTags: ['warden', 'orc'],
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-enc-w2-zombie',
    parentId: wing2Id,
    name: 'Risen Crypt Zombie Pack',
    kind: 'encounter',
    t: [61.4, 12.8, 21.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 17,
      enemyName: 'Zombie',
      displayName: 'Risen Crypt Zombie',
      count: 2,
      levelTier: 4,
      hp: 58,
      damageMin: 7,
      damageMax: 16,
      speed: 1.8,
      behavior: 'guard',
      customTags: ['undead'],
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-enc-w2-wraith',
    parentId: wing2Id,
    name: 'Restless Reliquary Wraith',
    kind: 'encounter',
    t: [75.8, 38.4, 9.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 23,
      enemyName: 'Wraith',
      displayName: 'Restless Reliquary Wraith',
      count: 1,
      levelTier: 5,
      hp: 96,
      damageMin: 11,
      damageMax: 22,
      speed: 2.6,
      behavior: 'guard',
      customTags: ['undead', 'spectral'],
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-loot-w2-reliquary',
    parentId: wing2Id,
    name: 'Locked Reliquary Chest',
    kind: 'loot',
    t: [93.2, 32.0, 16.0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'loot',
      containerName: 'Locked Reliquary Chest',
      lootTable: 'artifact',
      lockLevel: 2,
      keyId: 'crypt-iron-key',
      grantsKeyId: 'reliquary-ward-key',
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-loot-w2-potions',
    parentId: wing2Id,
    name: 'Alchemist Potion Stash',
    kind: 'loot',
    t: [80.0, 19.2, 16.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'loot',
      containerName: 'Alchemist Potion Stash',
      lootTable: 'potion',
      lockLevel: 0,
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-prop-w2-table',
    parentId: wing2Id,
    name: 'Reliquary Dining Table (41110)',
    kind: 'pin',
    t: [76.5, 19.98, 17.2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41110, description: 'TBL' }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-prop-w2-brazier',
    parentId: wing2Id,
    name: 'Reliquary Stone Fountain (41221)',
    kind: 'pin',
    t: [92.4, 33.04, 15.2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41221, description: 'FNT' }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-light-w2-vault',
    parentId: wing2Id,
    name: 'Reliquary Hall Light',
    kind: 'light',
    t: [78.0, 21.0, 17.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'light', radius: 8.5, color: '#ffbe66' }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-flat-w2-candelabra',
    parentId: wing2Id,
    name: 'Reliquary Candelabra (210.5)',
    kind: 'flat',
    t: [68.2, 32.0, 47.0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'flat', textureArchive: 210, textureRecord: 5, flags: 0, magnitude: 1 }],
  });

  // Wing 3 (W0000011.RDB at (1,1)): Deep Sunken Sanctum
  appendChild(doc, wing3Id, {
    id: 'wr-enc-w3-vampire',
    parentId: wing3Id,
    name: 'Sanctum Vampire Lord',
    kind: 'encounter',
    t: [72.0, 25.6, 67.2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 28,
      enemyName: 'Vampire',
      displayName: 'Sanctum Vampire Lord',
      count: 1,
      levelTier: 6,
      hp: 145,
      damageMin: 14,
      damageMax: 28,
      speed: 3.0,
      behavior: 'guard',
      dropsKeyId: 'sanctum-seal-key',
      customTags: ['vampire', 'elite'],
    }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-enc-w3-lich',
    parentId: wing3Id,
    name: 'Ancient Lich of Woodcroft',
    kind: 'encounter',
    t: [67.7, 0.0, 72.83],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 33,
      enemyName: 'Ancient Lich',
      displayName: 'Ancient Lich of Woodcroft',
      count: 1,
      levelTier: 8,
      hp: 210,
      damageMin: 18,
      damageMax: 36,
      speed: 2.2,
      behavior: 'boss',
      customTags: ['boss', 'undead'],
    }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-loot-w3-treasury',
    parentId: wing3Id,
    name: 'Sunken Sanctum Treasury',
    kind: 'loot',
    t: [73.4, 25.6, 68.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'loot',
      containerName: 'Sunken Sanctum Treasury',
      lootTable: 'gold',
      lockLevel: 3,
      keyId: 'vault-sigil-key',
    }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-loot-w3-crown',
    parentId: wing3Id,
    name: 'Crown of Woodcroft Reliquary',
    kind: 'loot',
    t: [79.7, 0.0, 66.43],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'loot',
      containerName: 'Crown of Woodcroft Reliquary',
      lootTable: 'artifact',
      lockLevel: 4,
      keyId: 'sanctum-seal-key',
    }],
  });

  const sanctumDoorId = 'wr-prop-w3-door';
  appendChild(doc, wing3Id, {
    id: sanctumDoorId,
    parentId: wing3Id,
    name: 'Sanctum Iron Door (55003)',
    kind: 'pin',
    t: [74.4, 25.6, 68.0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 55003, description: 'DOR' }],
  });

  const sanctumLeverId = 'wr-prop-w3-lever';
  appendChild(doc, wing3Id, {
    id: sanctumLeverId,
    parentId: wing3Id,
    name: 'Sanctum Release Anvil (41118)',
    kind: 'pin',
    t: [71.8, 26.11, 66.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      { kind: 'archRef', modelId: 41118, description: 'ANV' },
      {
        kind: 'actionLink',
        triggerFlag: 1,
        actionFlag: 0x08,
        axis: 2,
        duration: 24,
        magnitude: 90,
        lockLevel: 0,
        targetNodeId: sanctumDoorId,
        soundIndex: 12,
        label: 'Unseal Sanctum Door',
      },
    ],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-prop-w3-sarcophagus',
    parentId: wing3Id,
    name: 'Black Stone Altar (41309)',
    kind: 'pin',
    t: [69.0, 0.58, 72.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41309, description: 'ALT' }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-prop-w3-throne',
    parentId: wing3Id,
    name: 'Lich High-Backed Chair (41122)',
    kind: 'pin',
    t: [66.6, 0.72, 72.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41122, description: 'CHR' }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-light-w3-sanctum',
    parentId: wing3Id,
    name: 'Deep Sanctum Brazier Light',
    kind: 'light',
    t: [67.7, 2.2, 72.83],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'light', radius: 8.5, color: '#a8d0ff' }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-flat-w3-urn',
    parentId: wing3Id,
    name: 'Sanctum Urn (211.2)',
    kind: 'flat',
    t: [76.0, 38.4, 73.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'flat', textureArchive: 211, textureRecord: 2, flags: 0, magnitude: 1 }],
  });

  // Scenario Beats & Script Rules
  appendChild(doc, wing1Id, {
    id: 'wr-beat-1',
    parentId: wing1Id,
    name: 'Beat 1: Enter Woodcroft Reliquary',
    kind: 'scenario',
    t: [22.4, 7.6, 12.4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scenarioBeat',
      beatKind: 'entryMessage',
      order: 1,
      title: 'Speak with Brother Aldric',
      text: 'Gather supplies from the guardhouse coffer before entering the eastern reliquary hall.',
      targetNodeId: 'wr-loot-w1-coffer',
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-beat-2',
    parentId: wing2Id,
    name: 'Beat 2: Claim the Vault Sigil',
    kind: 'scenario',
    t: [77.8, 20.6, 17.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scenarioBeat',
      beatKind: 'objective',
      order: 2,
      title: 'Defeat Orc Vault Captain',
      text: 'Take the Vault Sigil from the Orc Captain and unlock the Locked Reliquary Chest.',
      requiredKeyId: 'crypt-iron-key',
      targetNodeId: orcId,
    }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-beat-3',
    parentId: wing3Id,
    name: 'Beat 3: Vanquish the Ancient Lich',
    kind: 'scenario',
    t: [67.7, 1.8, 72.83],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scenarioBeat',
      beatKind: 'bossDefeat',
      order: 3,
      title: 'Reclaim the Woodcroft Crown',
      text: 'Slay the Vampire Lord for the Sanctum Seal, defeat the Ancient Lich, and claim the Crown.',
      requiredKeyId: 'vault-sigil-key',
      targetNodeId: 'wr-loot-w3-crown',
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-beat-4',
    parentId: wing2Id,
    name: 'Beat 4: Escape Through 72100 Portal',
    kind: 'scenario',
    t: [69.2, 33.4, 47.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scenarioBeat',
      beatKind: 'exitUnlock',
      order: 4,
      title: 'Return to the Exit Portal',
      text: 'Ascend from the sunken sanctum and exit through the north reliquary gate.',
      requiredKeyId: 'sanctum-seal-key',
      targetNodeId: 'wr-exit-portal',
    }],
  });

  appendChild(doc, wing2Id, {
    id: 'wr-rule-orc-key',
    parentId: wing2Id,
    name: 'Script: Orc Drops Vault Sigil',
    kind: 'scenario',
    t: [77.8, 20.4, 17.8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scriptRule',
      triggerEvent: 'onKill',
      sourceNodeId: orcId,
      actions: [
        { type: 'grantKey', value: 'vault-sigil-key' },
        { type: 'message', value: 'You recover the Vault Sigil from the Orc Captain.' },
      ],
    }],
  });

  appendChild(doc, wing3Id, {
    id: 'wr-rule-sanctum-lever',
    parentId: wing3Id,
    name: 'Script: Lever Unseals Sanctum Door',
    kind: 'scenario',
    t: [71.8, 27.2, 66.6],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scriptRule',
      triggerEvent: 'onInteract',
      sourceNodeId: sanctumLeverId,
      actions: [
        { type: 'activate', targetNodeId: sanctumDoorId },
        { type: 'message', value: 'Ancient iron bolts grind back across the sunken sanctum.' },
      ],
    }],
  });

  return doc;
}
