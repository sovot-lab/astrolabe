import { describe, expect, it } from 'vitest';
import {
  buildRoomFromRdbSnapshot,
  describeClassicAction,
  type ClassicObjectSnapshot,
  type DocNode,
} from '@astrolabe/core';
import {
  applyDungeonTextureTable,
  buildInsertNodesFromWorldDataJson,
  createDocumentFromWorldDataJson,
  decodeClassic199Flat,
  detectWorldDataJsonKind,
  DUNGEON_TEXTURE_PRESETS,
  generateClassicDungeonTextureTable,
  isClassicTeleportAction,
  isDungeonTextureTable,
  matchDungeonTexturePreset,
  parseWorldDataRdbJson,
  parseWorldDataRmbJson,
  promoteClassic199Node,
  VALID_SEWER_ARCHIVES,
} from '../src/index.ts';

function makeSnapshotWithActions(): ClassicObjectSnapshot {
  return {
    bsaIndex: 42,
    bsaPosition: 1000,
    width: 1,
    height: 1,
    modelRefs: [{ modelId: '72100', modelIdNum: 72100, description: 'DOR' }],
    roots: [
      {
        offset: 10,
        objects: [
          {
            position: 10,
            index: 0,
            x: 100,
            y: 0,
            z: 200,
            type: 'Model',
            model: {
              xRotation: 0,
              yRotation: 512,
              zRotation: 0,
              modelIndex: 0,
              triggerFlagStartingLock: 0x22,
              soundIndex: 3,
              actionOffset: 18,
              action: {
                position: 18,
                axis: 4,
                duration: 20,
                magnitude: 512,
                nextObjectOffset: 50,
                flags: 0x08,
                previousObjectOffset: -1,
                nextObjectIndex: 1,
              },
            },
          },
          {
            position: 50,
            index: 1,
            x: 300,
            y: 0,
            z: 200,
            type: 'Model',
            model: {
              xRotation: 0,
              yRotation: 0,
              zRotation: 0,
              modelIndex: 0,
              triggerFlagStartingLock: 0,
              soundIndex: 0,
              actionOffset: 58,
              action: {
                position: 58,
                axis: 3,
                duration: 15,
                magnitude: 128,
                nextObjectOffset: -1,
                flags: 0x01,
                previousObjectOffset: 10,
                nextObjectIndex: -1,
              },
            },
          },
          {
            position: 90,
            index: 2,
            x: 200,
            y: 0,
            z: 200,
            type: 'Flat',
            flat: {
              position: 95,
              textureArchive: 199,
              textureRecord: 10,
              flags: 0,
              magnitude: 1,
              soundIndex: 10,
              factionOrMobileId: 2561,
              nextObjectOffset: -1,
              action: 0,
            },
          },
        ],
      },
    ],
  };
}

describe('P2.1 classic RDB action hydration, 199.* decoding, and promotion', () => {
  it('hydrates classic action records into editable actionLink components with chain targets', () => {
    const snap = makeSnapshotWithActions();
    const built = buildRoomFromRdbSnapshot(snap, 'N0000042.RDB', 42, { id: 'room-42', gridX: 1, gridZ: 0 });
    const lever = built.children[0]!;
    const door = built.children[1]!;

    const leverLink = lever.components.find((c) => c.kind === 'actionLink');
    expect(leverLink?.kind).toBe('actionLink');
    if (leverLink?.kind === 'actionLink') {
      expect(leverLink.triggerFlag).toBe(0x02);
      expect(leverLink.lockLevel).toBe(0x02);
      expect(leverLink.actionFlag).toBe(0x08);
      expect(leverLink.axis).toBe(4);
      expect(leverLink.targetNodeId).toBe(door.id);
      expect(leverLink.label).toContain('Rotate +Y 90deg');
    }
    expect(lever.t[0]).toBeCloseTo(51.2 + 2.5, 4);

    const doorLink = door.components.find((c) => c.kind === 'actionLink');
    expect(doorLink?.kind).toBe('actionLink');
    if (doorLink?.kind === 'actionLink') {
      expect(doorLink.targetNodeId).toBeUndefined();
      expect(doorLink.label).toContain('Slide -Y 3.2m');
    }
    expect(describeClassicAction(4, 0x08, 512, 20)).toBe('Rotate +Y 90deg (20t)');
    expect(describeClassicAction(0, 0x0e, 0)).toBe('Teleport');
    expect(describeClassicAction(0, 0x10, 0)).toBe('Lock Door');
    expect(describeClassicAction(0, 0x11, 0)).toBe('Unlock Door');
    expect(describeClassicAction(0, 0x12, 0)).toBe('Open Door');
    expect(describeClassicAction(0, 0x14, 0)).toBe('Close Door');
    expect(isClassicTeleportAction(0x0e)).toBe(true);
    expect(isClassicTeleportAction(0x10)).toBe(false);
  });

  it('decodes classic 199.* markers and promotes encounter, loot, and scenario nodes cleanly', () => {
    const startInfo = decodeClassic199Flat({ kind: 'flat', textureArchive: 199, textureRecord: 10, magnitude: 1, soundIndex: 10 });
    expect(startInfo.role).toBe('Block Start');
    expect(startInfo.waterLevel).toBe(-80);
    expect(startInfo.castleBlock).toBe(true);
    expect(startInfo.canPromote).toBe(false);

    const mobNode: DocNode = {
      id: 'mob-1',
      parentId: 'room-1',
      name: 'Flat 199.16',
      kind: 'flat',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'flat', textureArchive: 199, textureRecord: 16, magnitude: 15, soundIndex: 0 },
        { kind: 'classicPin', bsaIndex: 1, blockName: 'N0000004.RDB', rootIndex: 0, objectIndex: 2, mode: 'adopt' },
      ],
    };
    const mobPromoted = promoteClassic199Node(mobNode, 1)!;
    expect(mobPromoted.targetKind).toBe('encounter');
    expect(mobPromoted.patch.components?.some((c) => c.kind === 'encounter' && c.enemyName === 'Skeletal Warrior')).toBe(true);
    expect(mobPromoted.patch.components?.some((c) => c.kind === 'classicPin' && c.mode === 'detach')).toBe(true);
    expect(mobPromoted.patch.components?.some((c) => c.kind === 'flat')).toBe(false);

    const lootNode: DocNode = { ...mobNode, components: [{ kind: 'flat', textureArchive: 199, textureRecord: 19, flags: 3 }] };
    const lootPromoted = promoteClassic199Node(lootNode, 2)!;
    expect(lootPromoted.targetKind).toBe('loot');
    expect(lootPromoted.patch.components?.some((c) => c.kind === 'loot' && c.lockLevel === 3)).toBe(true);

    const questNode: DocNode = { ...mobNode, components: [{ kind: 'flat', textureArchive: 199, textureRecord: 18 }] };
    const questPromoted = promoteClassic199Node(questNode, 4)!;
    expect(questPromoted.targetKind).toBe('scenario');
    expect(questPromoted.patch.components?.some((c) => c.kind === 'scenarioBeat' && c.order === 4)).toBe(true);
  });
});

describe('P2.1 dungeon texture tables and loose WorldData JSON import', () => {
  it('supports presets, deterministic DFU location-ID seeds, and valid archive remapping', () => {
    expect(DUNGEON_TEXTURE_PRESETS.length).toBe(6);
    const crypt = DUNGEON_TEXTURE_PRESETS.find((p) => p.id === 'crypt')!;
    expect(matchDungeonTexturePreset(crypt.table)).toBe('crypt');
    expect(applyDungeonTextureTable(119, 231, crypt.table)).toBe(319);
    expect(applyDungeonTextureTable(168, 231, crypt.table)).toBe(368);
    expect(applyDungeonTextureTable(74, 224, crypt.table)).toBe(74);

    const a = generateClassicDungeonTextureTable(18776, 231);
    const b = generateClassicDungeonTextureTable(18776, 231);
    expect(a).toEqual(b);
    expect(isDungeonTextureTable(a)).toBe(true);
    expect(VALID_SEWER_ARCHIVES).toContain(a[5]!);
    for (let i = 0; i < 5; i++) expect(a[i]! % 100).not.toBe(21);
  });

  it('imports loose .RDB.json and .RMB.json in both new and insert modes', () => {
    const rdbJson = {
      Name: 'CUST0001.RDB',
      Index: 901,
      Position: 123,
      RdbBlock: {
        ModelReferenceList: [{ ModelId: '72100', ModelIdNum: 72100, Description: 'DOR' }],
        ObjectRootList: [
          {
            RdbObjects: [
              {
                Position: 10,
                Index: 0,
                XPos: 128,
                YPos: 0,
                ZPos: 128,
                Type: 'Model',
                Resources: {
                  ModelResource: {
                    XRotation: 0,
                    YRotation: 0,
                    ZRotation: 0,
                    ModelIndex: 0,
                    TriggerFlag_StartingLock: 2,
                    SoundIndex: 0,
                    ActionResource: { Position: 18, Axis: 4, Duration: 10, Magnitude: 512, NextObjectOffset: -1, PreviousObjectOffset: -1, NextObjectIndex: -1, Flags: 8 },
                  },
                },
              },
              {
                Position: 40,
                Index: 1,
                XPos: 64,
                YPos: 0,
                ZPos: 64,
                Type: 'Flat',
                Resources: {
                  FlatResource: {
                    Position: 44,
                    TextureArchive: 334,
                    TextureRecord: 0,
                    Flags: 0,
                    Magnitude: 0,
                    SoundIndex: 0,
                    NextObjectOffset: -1,
                    Action: 0,
                    BunnyfallPerson: { Name: 'Gatekeeper', Lines: ['Enter cautiously.'] },
                  },
                },
              },
            ],
          },
        ],
      },
    };
    expect(detectWorldDataJsonKind(rdbJson, 'CUST0001.RDB.json')).toBe('rdb');
    const parsedRdb = parseWorldDataRdbJson(rdbJson);
    expect(parsedRdb.blockName).toBe('CUST0001.RDB');
    const rdbDoc = createDocumentFromWorldDataJson(rdbJson, 'CUST0001.RDB.json');
    expect(rdbDoc.kind).toBe('rdb');
    const npcNode = Object.values(rdbDoc.doc.nodes).find((n) => n.components.some((c) => c.kind === 'flat' && c.npcProfile?.name === 'Gatekeeper'));
    expect(npcNode).toBeDefined();

    const inserted = buildInsertNodesFromWorldDataJson(rdbJson, 'CUST0001.RDB.json', rdbDoc.doc);
    expect(inserted.kind).toBe('rdb');
    expect(inserted.rootNode.id).not.toBe(rdbDoc.doc.rootOrder[0]);
    const gc = inserted.rootNode.components.find((c) => c.kind === 'gridCell');
    expect(gc?.kind === 'gridCell' ? gc.x : -1).toBe(1);

    const rmbJson = {
      Name: 'CUSTAA01.RMB',
      RmbBlock: {
        FldHeader: { Name: 'CUSTAA01.RMB', GroundData: { GroundTiles: [] } },
        SubRecords: [
          {
            XPos: 100,
            ZPos: 100,
            YRotation: 0,
            Exterior: {
              Block3dObjectRecords: [{ ModelId: '41108', ModelIdNum: 41108, XPos: 0, YPos: 0, ZPos: 0, YRotation: 0 }],
              BlockFlatObjectRecords: [{ TextureArchive: 504, TextureRecord: 12, XPos: 40, YPos: 0, ZPos: 40 }],
            },
          },
        ],
        Misc3dObjectRecords: [],
        MiscFlatObjectRecords: [],
      },
    };
    expect(detectWorldDataJsonKind(rmbJson, 'CUSTAA01.RMB.json')).toBe('rmb');
    expect(parseWorldDataRmbJson(rmbJson).rmb.subRecords).toHaveLength(1);
    const rmbDoc = createDocumentFromWorldDataJson(rmbJson, 'CUSTAA01.RMB.json');
    expect(rmbDoc.kind).toBe('rmb');
    // The block, its building, the model, the flat, and the arrival spawn.
    expect(Object.values(rmbDoc.doc.nodes).map((n) => n.kind).sort()).toEqual(['block', 'flat', 'mesh', 'room', 'spawn']);
  });
});
