import {
  AUTHORING_SCHEMA_VERSION,
  type AstrolabeDocument,
  type ClassicObjectSnapshot,
  type DocComponent,
  type DocNode,
  type Vec3,
} from '../src/schema.ts';
import { degToFileRot } from '../src/math.ts';

export interface ProceduralAssetPreset {
  id: string;
  label: string;
  category: 'Room Shell' | 'Architectural Prim' | 'Dungeon Prop' | 'Actor & Trigger';
  textureArchive: number;
  textureRecord: number;
  color: string;
  summary: string;
  /** What the preset places, in meters from the placed point. The first part is the parent of the others. */
  parts: PresetPart[];
}

type PresetPart = Pick<DocNode, 'name' | 'kind' | 't' | 'components'>;

const stoneSlab = (name: string, t: Vec3, size: Vec3, surface: 'floor' | 'wall' | 'ceiling'): PresetPart => ({
  name, kind: 'prim', t, components: [{ kind: 'prim', shape: 'box', size, textureArchive: 119, textureRecord: 0, surface }],
});

/** A chamber 12 m square inside, 4.4 m high, with a 4 m wide doorway in the west wall. */
function stoneChamber(): PresetPart[] {
  return [
    { name: 'Vaulted Stone Chamber (12m)', kind: 'room', t: [0, 0, 0], components: [{ kind: 'doorSocket', edge: 'W', slot: 0 }] },
    stoneSlab('Floor', [0, -0.3, 0], [12.8, 0.3, 12.8], 'floor'),
    stoneSlab('Ceiling', [0, 4.4, 0], [12.8, 0.3, 12.8], 'ceiling'),
    stoneSlab('North Wall', [0, 0, -6.2], [12.8, 4.4, 0.4], 'wall'),
    stoneSlab('South Wall', [0, 0, 6.2], [12.8, 4.4, 0.4], 'wall'),
    stoneSlab('East Wall', [6.2, 0, 0], [0.4, 4.4, 12], 'wall'),
    stoneSlab('West Wall (North)', [-6.2, 0, -4], [0.4, 4.4, 4], 'wall'),
    stoneSlab('West Wall (South)', [-6.2, 0, 4], [0.4, 4.4, 4], 'wall'),
    stoneSlab('West Lintel', [-6.2, 3.4, 0], [0.4, 1, 4], 'wall'),
  ];
}

const singlePart = (name: string, kind: DocNode['kind'], component: DocComponent): PresetPart[] => [{ name, kind, t: [0, 0, 0], components: [component] }];

export function createProceduralAssetKit(): ProceduralAssetPreset[] {
  return [
    {
      id: 'room-stone-shrine',
      label: 'Vaulted Stone Chamber (12m)',
      category: 'Room Shell',
      textureArchive: 119,
      textureRecord: 0,
      color: '#737c8c',
      summary: 'Stone chamber with a floor, walls, a ceiling, and a west doorway',
      parts: stoneChamber(),
    },
    {
      id: 'prim-stone-arch',
      label: 'Stone Connecting Archway',
      category: 'Architectural Prim',
      textureArchive: 120,
      textureRecord: 1,
      color: '#8a8275',
      summary: 'Snap-compatible stone portal arch (4.0 x 4.2 x 3.2 m)',
      parts: singlePart('Stone Connecting Archway', 'prim', { kind: 'prim', shape: 'archway', size: [4, 4.2, 3.2], hollow: 0.25, textureArchive: 120, textureRecord: 1 }),
    },
    {
      id: 'prim-twist-pillar',
      label: 'Twisted Reliquary Pillar',
      category: 'Architectural Prim',
      textureArchive: 119,
      textureRecord: 2,
      color: '#958b7a',
      summary: 'Tapered and twisted column (1.6 x 3.2 x 1.6 m)',
      parts: singlePart('Twisted Reliquary Pillar', 'prim', { kind: 'prim', shape: 'cylinder', size: [1.6, 3.2, 1.6], taper: [0.15, 0.15], twist: 32, textureArchive: 119, textureRecord: 2 }),
    },
    {
      id: 'prop-sarcophagus',
      label: 'Carved Sarcophagus Box',
      category: 'Dungeon Prop',
      textureArchive: 153,
      textureRecord: 0,
      color: '#6b6761',
      summary: 'Stone tomb box (1.1 x 0.9 x 2.2 m)',
      parts: singlePart('Carved Sarcophagus Box', 'prim', { kind: 'prim', shape: 'box', size: [1.1, 0.9, 2.2], textureArchive: 153, textureRecord: 0 }),
    },
    {
      id: 'trigger-shrine-plate',
      label: 'Shrine Trigger Zone (12.50 m2)',
      category: 'Actor & Trigger',
      textureArchive: 199,
      textureRecord: 11,
      color: '#d99a3c',
      summary: 'Continuous volumetric trigger zone (degrades to 4.00 m2 grid on classic)',
      parts: singlePart('Shrine Trigger Zone', 'trigger', { kind: 'trigger', shape: 'box', halfExtents: [1.25, 1.2, 2.5], radius: 1.8, action: { kind: 'message', message: 'Placed trigger zone' } }),
    },
  ];
}

function makeSyntheticEntryBlockSnapshot(): ClassicObjectSnapshot {
  const emptyAct = { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset: 0, flags: 0, previousObjectOffset: -1, nextObjectIndex: -1 };
  const refs = Array.from({ length: 750 }, () => ({ modelId: '   -1', modelIdNum: 0, description: '   ' }));
  refs[0] = { modelId: '45001', modelIdNum: 45001, description: 'DOR' };
  refs[1] = { modelId: '41100', modelIdNum: 41100, description: 'WAL' };
  refs[2] = { modelId: '41201', modelIdNum: 41201, description: 'STR' };
  return {
    width: 1,
    height: 1,
    modelRefs: refs,
    roots: [{
      offset: 0,
      objects: [
        {
          position: 10000, index: 0, x: 1024, y: 0, z: 1024, type: 'Model',
          model: { xRotation: 0, yRotation: 0, zRotation: 0, modelIndex: 0, triggerFlagStartingLock: 0, soundIndex: 0, actionOffset: 0, action: emptyAct },
        },
        { position: 10040, index: 1, x: 1280, y: -120, z: 1024, type: 'Light', light: { unknown1: 0, unknown2: 0, radius: 280 } },
        {
          position: 10080, index: 2, x: 640, y: -40, z: 640, type: 'Flat',
          flat: { position: 10120, textureArchive: 199, textureRecord: 10, flags: 0, magnitude: 0, soundIndex: 0, factionOrMobileId: 0, nextObjectOffset: -1, action: 0 },
        },
      ],
    }],
  };
}

/** A box prim whose base sits at t, tagged with its architectural surface role. */
function shellBox(
  id: string,
  parentId: string,
  name: string,
  t: Vec3,
  size: Vec3,
  textureRecord: number,
  surface: 'floor' | 'wall' | 'ceiling',
  textureArchive = 120,
): DocNode {
  return {
    id, parentId, name, kind: 'prim', t, r: [0, 0, 0], s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size, textureArchive, textureRecord, surface }],
  };
}

/**
 * Builds the canonical Two-Room Crypt fixture exercising classic block patching,
 * self-describing prim floors, walls, and ceilings, doorway-snapped stone geometry,
 * non-yaw 3-axis rotation, and a continuous 12.50 m2 trigger volume vs classic
 * 4.00 m2 grid quantization.
 */
export function createTwoRoomCryptFixture(): AstrolabeDocument {
  const roomAId = 'room-a-entry';
  const roomBId = 'room-b-shrine';
  const hallArchId = 'hall-archway';

  const nodes: Record<string, DocNode> = {
    [roomAId]: {
      id: roomAId,
      parentId: null,
      name: 'Room A: Classic Entry Crypt (S0000001.RDB)',
      kind: 'block',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'gridCell',
          x: 0,
          z: 0,
          isStartingBlock: true,
          blockName: 'S0000001.RDB',
          waterLevel: 10000,
          castleBlock: false,
        },
        {
          kind: 'classicPin',
          bsaIndex: 1054,
          blockName: 'S0000001.RDB',
          rootIndex: 0,
          objectIndex: 0,
          mode: 'set',
          snapshotKey: 'S0000001.RDB',
          fields: { XPos: 1024, YPos: 0, ZPos: 1024 },
        },
        { kind: 'doorSocket', edge: 'E', slot: 0 },
      ],
    },
    'room-a-pin-lantern': {
      id: 'room-a-pin-lantern',
      parentId: roomAId,
      name: 'Pinned Entry Lantern (Override)',
      kind: 'light',
      t: [24.0, 2.8, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'light', radius: 8.5, color: '#ffcb74', unknown1: 0, unknown2: 0 },
        {
          kind: 'classicPin',
          bsaIndex: 1054,
          blockName: 'S0000001.RDB',
          rootIndex: 0,
          objectIndex: 1,
          mode: 'set',
          fields: { YPos: -112, Radius: 340 },
        },
      ],
    },
    'room-a-start': {
      id: 'room-a-start',
      parentId: roomAId,
      name: 'Crypt Spawn Marker',
      kind: 'spawn',
      t: [16.0, 0, 16.0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'entry-start', isStarting: true }],
    },
    'room-a-exit': {
      id: 'room-a-exit',
      parentId: roomAId,
      name: 'Crypt Exit Portal',
      kind: 'exit',
      t: [14.5, 0, 16.0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'exit', tag: 'entry-exit' }],
    },
    'room-a-lever': {
      id: 'room-a-lever',
      parentId: roomAId,
      name: 'Gate Release Lever',
      kind: 'prim',
      t: [22.2, 0, 10.6],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'prim', shape: 'cylinder', size: [0.45, 1.35, 0.45], textureArchive: 153, textureRecord: 1 },
        {
          kind: 'actionLink',
          triggerFlag: 0x02,
          actionFlag: 0x12,
          axis: 3,
          duration: 20,
          magnitude: 90,
          lockLevel: 0,
          targetNodeId: hallArchId,
          soundIndex: 12,
          label: 'Open Shrine Gate',
        },
      ],
    },
    [hallArchId]: {
      id: hallArchId,
      parentId: null,
      name: 'Connecting Stone Archway',
      kind: 'prim',
      t: [25.6, 0, 12.8],
      r: degToFileRot([0, 90, 0]),
      s: [1, 1, 1],
      components: [
        {
          kind: 'prim',
          shape: 'archway',
          size: [4.0, 4.2, 3.2],
          hollow: 0.25,
          textureArchive: 120,
          textureRecord: 1,
        },
        { kind: 'doorSocket', edge: 'E', slot: 0 },
      ],
    },
    [roomBId]: {
      id: roomBId,
      parentId: null,
      name: 'Room B: Custom Stone Shrine',
      kind: 'room',
      t: [51.2, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'gridCell',
          x: 1,
          z: 0,
          isStartingBlock: false,
          blockName: 'NBF00001.RDB',
          waterLevel: 10000,
          castleBlock: false,
        },
        { kind: 'doorSocket', edge: 'W', slot: 0 },
      ],
    },
    'room-a-floor': shellBox('room-a-floor', roomAId, 'Entry Crypt Floor', [18.35, -0.25, 12.8], [14.5, 0.25, 11.2], 2, 'floor'),
    'room-a-wall-w': shellBox('room-a-wall-w', roomAId, 'Entry Crypt West Wall', [11.3, 0, 12.8], [0.6, 4.1, 11.2], 0, 'wall'),
    'room-a-wall-n': shellBox('room-a-wall-n', roomAId, 'Entry Crypt North Wall', [18.35, 0, 7.4], [14.5, 4.1, 0.55], 0, 'wall'),
    'room-a-wall-s': shellBox('room-a-wall-s', roomAId, 'Entry Crypt South Wall', [18.35, 0, 18.2], [14.5, 4.1, 0.55], 0, 'wall'),
    'room-a-ceiling': shellBox('room-a-ceiling', roomAId, 'Entry Crypt Ceiling', [18.35, 4.1, 12.8], [14.5, 0.28, 11.2], 3, 'ceiling'),
    'room-b-floor': shellBox('room-b-floor', roomBId, 'Shrine Vault Floor', [32.6, -0.25, 12.8], [14.0, 0.25, 12.0], 2, 'floor', 119),
    'room-b-wall-e': shellBox('room-b-wall-e', roomBId, 'Shrine Vault East Wall', [39.3, 0, 12.8], [0.6, 4.8, 12.0], 1, 'wall'),
    'room-b-wall-n': shellBox('room-b-wall-n', roomBId, 'Shrine Vault North Wall', [32.6, 0, 7.1], [14.0, 4.8, 0.6], 1, 'wall', 119),
    'room-b-wall-s': shellBox('room-b-wall-s', roomBId, 'Shrine Vault South Wall', [32.6, 0, 18.5], [14.0, 4.8, 0.6], 1, 'wall', 119),
    'room-b-wall-w-n': shellBox('room-b-wall-w-n', roomBId, 'Shrine Vault West Wall N', [25.9, 0, 9.0], [0.6, 4.8, 4.2], 1, 'wall', 119),
    'room-b-wall-w-s': shellBox('room-b-wall-w-s', roomBId, 'Shrine Vault West Wall S', [25.9, 0, 16.6], [0.6, 4.8, 4.2], 1, 'wall', 119),
    'room-b-ceiling': shellBox('room-b-ceiling', roomBId, 'Shrine Vault Ceiling', [32.6, 4.8, 12.8], [14.0, 0.3, 12.0], 3, 'ceiling'),
    'room-b-pedestal': {
      id: 'room-b-pedestal',
      parentId: roomBId,
      name: 'Obsidian Dais & Pedestal',
      kind: 'prim',
      t: [33.6, 0, 12.8],
      r: [0, 256, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'prim',
          shape: 'prism',
          size: [2.8, 1.3, 2.8],
          taper: [0.18, 0.18],
          twist: 12,
          textureArchive: 119,
          textureRecord: 2,
        },
      ],
    },
    'room-b-reliquary': {
      id: 'room-b-reliquary',
      parentId: roomBId,
      name: 'Tilted Sun Reliquary',
      kind: 'prim',
      t: [33.6, 1.45, 12.8],
      r: degToFileRot([18, 35, 12]),
      s: [1, 1, 1],
      components: [
        {
          kind: 'prim',
          shape: 'cone',
          size: [0.95, 1.4, 0.95],
          twist: 25,
          textureArchive: 153,
          textureRecord: 2,
        },
      ],
    },
    'room-b-shrine-trigger': {
      id: 'room-b-shrine-trigger',
      parentId: roomBId,
      name: 'Shrine Blessing Trigger',
      kind: 'trigger',
      t: [33.6, 0.1, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'trigger',
          shape: 'box',
          halfExtents: [2.5, 1.5, 1.25],
          radius: 2.5,
          action: {
            kind: 'message',
            duration: 12,
            magnitude: 40,
            axis: 1,
            flags: 1,
            message: 'The shrine hums softly as the reliquary awakens.',
          },
        },
      ],
    },
    'room-b-shrine-light': {
      id: 'room-b-shrine-light', parentId: roomBId, name: 'Shrine Amber Brazier', kind: 'light',
      t: [33.6, 2.9, 12.8], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'light', radius: 8.5, color: '#ffa94d', unknown1: 0, unknown2: 0 }],
    },
    'room-b-guardian': {
      id: 'room-b-guardian', parentId: roomBId, name: 'Crypt Custodian NPC', kind: 'flat',
      t: [30.8, 0, 12.8], r: [0, 0, 0], s: [1, 1, 1],
      components: [{
        kind: 'flat', textureArchive: 334, textureRecord: 2, flags: 0, magnitude: 0,
        soundIndex: 0, nextObjectOffset: -1, action: 0,
        npcProfile: { name: 'Keeper Velius', lines: ['Mind the threshold where the old stones meet the shrine.', 'The reliquary turns slowly against the mortar.'] },
      }],
    },
    'room-a-key-chest': {
      id: 'room-a-key-chest', parentId: roomAId, name: 'Silver Key Chest', kind: 'loot',
      t: [19.8, 0, 15.6], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'loot', containerName: 'Silver Key Chest', lootTable: 'key', lockLevel: 0, grantsKeyId: 'crypt-silver-key' }],
    },
    'room-b-skeleton': {
      id: 'room-b-skeleton', parentId: roomBId, name: 'Skeleton Guardian', kind: 'encounter',
      t: [30.8, 0, 10.6], r: [0, 0, 0], s: [1, 1, 1],
      components: [{
        kind: 'encounter',
        enemyId: 15,
        enemyName: 'Skeleton Guardian',
        displayName: 'Crypt Skeleton Guard',
        count: 1,
        levelTier: 3,
        hp: 95,
        damageMin: 6,
        damageMax: 16,
        speed: 2.0,
        behavior: 'patrol',
        patrolPathId: 'room-b-patrol',
      }],
    },
    'room-b-patrol': {
      id: 'room-b-patrol', parentId: roomBId, name: 'Shrine Guard Patrol', kind: 'waypoint',
      t: [30.8, 0, 10.6], r: [0, 0, 0], s: [1, 1, 1],
      components: [{
        kind: 'waypointPath',
        points: [
          [30.2, 0, 9.6],
          [36.6, 0, 9.6],
          [36.6, 0, 16.0],
          [30.2, 0, 16.0],
        ],
        loop: true,
        waitSec: 0.4,
        speed: 2.0,
      }],
    },
    'room-b-shrine-rule': {
      id: 'room-b-shrine-rule', parentId: roomBId, name: 'Shrine Lever Script', kind: 'script',
      t: [29.0, 0.2, 12.8], r: [0, 0, 0], s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onInteract',
        sourceNodeId: 'room-a-lever',
        actions: [
          { type: 'message', value: 'Ancient gears groan as the crypt seal shifts.' },
        ],
      }],
    },
    'room-a-beat-intro': {
      id: 'room-a-beat-intro', parentId: roomAId, name: 'Beat 1: Enter Crypt', kind: 'scenario',
      t: [17.4, 0.2, 13.0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'entryMessage', order: 1, title: 'Enter the Sunken Crypt', text: 'Recover the Silver Crypt Key and unlock the Shrine Reliquary.' }],
    },
    'room-b-beat-shrine': {
      id: 'room-b-beat-shrine', parentId: roomBId, name: 'Beat 2: Unlock Shrine', kind: 'scenario',
      t: [33.6, 0.2, 15.2], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 2, title: 'Unlock the Shrine', text: 'Present the Silver Crypt Key at the Shrine Trigger.', requiredKeyId: 'crypt-silver-key', targetNodeId: 'room-b-shrine-trigger' }],
    },
  };

  return {
    schema: AUTHORING_SCHEMA_VERSION,
    id: 'two-room-crypt-fixture',
    title: 'Two-Room Crypt (Prototype)',
    author: 'Astrolabe Author',
    description: 'Reference crypt combining a patched classic entry block with a doorway-snapped stone shrine.',
    assetMode: 'fallback',
    authoringMode: 'dungeonAndScenario',
    focusNodeId: roomAId,
    stage: {
      name: 'Vespera Crypt',
      regionIndex: 17,
      locationType: 3,
      dungeonType: 0,
      worldClimate: 231,
      pixelX: 418,
      pixelY: 292,
      discovered: true,
      entranceBlock: 'N0000001.RDB',
      idRange: 0,
      dungeonNumber: 0,
    },
    nodes,
    rootOrder: [roomAId, hallArchId, roomBId],
    children: {
      [roomAId]: ['room-a-floor', 'room-a-wall-w', 'room-a-wall-n', 'room-a-wall-s', 'room-a-ceiling', 'room-a-pin-lantern', 'room-a-start', 'room-a-exit', 'room-a-lever', 'room-a-key-chest', 'room-a-beat-intro'],
      [hallArchId]: [],
      [roomBId]: ['room-b-floor', 'room-b-wall-e', 'room-b-wall-n', 'room-b-wall-s', 'room-b-wall-w-n', 'room-b-wall-w-s', 'room-b-ceiling', 'room-b-pedestal', 'room-b-reliquary', 'room-b-shrine-trigger', 'room-b-shrine-light', 'room-b-guardian', 'room-b-skeleton', 'room-b-patrol', 'room-b-shrine-rule', 'room-b-beat-shrine'],
    },
    blockSnapshots: {
      'S0000001.RDB': makeSyntheticEntryBlockSnapshot(),
    },
    assets: {},
  };
}
