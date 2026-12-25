import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  type AstrolabeDocument,
} from '@astrolabe/core';
import {
  dfoTarget,
  dfuTarget,
  generateDfuQrcQuest,
  resolveDfuFoeKey,
  validateDfuQrcSource,
} from '@astrolabe/targets';

const decoder = new TextDecoder();

function makeMultiCellDoc(): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  doc.nodes = {
    'cell-neg': {
      id: 'cell-neg',
      parentId: null,
      name: 'West Wing',
      kind: 'block',
      t: [-51.2, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'gridCell',
        x: -1,
        z: 0,
        isStartingBlock: true,
        blockName: 'NBF00001.RDB',
        waterLevel: -640,
        castleBlock: true,
      }],
    },
    'neg-start': {
      id: 'neg-start',
      parentId: 'cell-neg',
      name: 'West Start',
      kind: 'spawn',
      t: [-46.2, 0, 5.0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'start', isStarting: true }],
    },
    'neg-key-loot': {
      id: 'neg-key-loot',
      parentId: 'cell-neg',
      name: 'Artifact Coffer',
      kind: 'loot',
      t: [-44.0, 0, 6.0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'loot', containerName: 'Artifact Coffer', lootTable: 'artifact', grantsKeyId: 'west-key' }],
    },
    'cell-pos': {
      id: 'cell-pos',
      parentId: null,
      name: 'East Wing',
      kind: 'block',
      t: [102.4, 0, -51.2],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'gridCell',
        x: 2,
        z: -1,
        isStartingBlock: false,
        blockName: 'NBF00002.RDB',
        waterLevel: 10000,
        castleBlock: false,
      }],
    },
    'pos-gold-loot': {
      id: 'pos-gold-loot',
      parentId: 'cell-pos',
      name: 'Gold Pile',
      kind: 'loot',
      t: [108.4, 0, -45.2],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'loot', containerName: 'Gold Pile', lootTable: 'gold' }],
    },
  };
  doc.rootOrder = ['cell-neg', 'cell-pos'];
  doc.children = {
    'cell-neg': ['neg-start', 'neg-key-loot'],
    'cell-pos': ['pos-gold-loot'],
  };
  return doc;
}

describe('P0.1 export safety, multi-cell DFU/DFO lowering, and QRC grammar', () => {
  it('emits distinct NDFU0001/NDFU0002 cells with Euclidean modulo, water/castle flags, and 216.0/199.19 loot', async () => {
    const res = await dfuTarget.compile(makeMultiCellDoc());
    const locFile = res.files.find((f) => f.path.startsWith('WorldData/locationnew-dfu-'))!;
    const loc = JSON.parse(decoder.decode(locFile.bytes));
    const negMeta = loc.Dungeon.Blocks.find((b: { X: number; Z: number }) => b.X === -1 && b.Z === 0);
    const posMeta = loc.Dungeon.Blocks.find((b: { X: number; Z: number }) => b.X === 2 && b.Z === -1);
    expect(negMeta.BlockName).toMatch(/^NDFU[0-9A-F]{6}0001\.RDB$/);
    expect(negMeta.WaterLevel).toBe(-640);
    expect(negMeta.CastleBlock).toBe(true);
    expect(posMeta.BlockName).toMatch(/^NDFU[0-9A-F]{6}0002\.RDB$/);
    expect(posMeta.WaterLevel).toBe(10000);
    expect(posMeta.CastleBlock).toBe(false);

    const b1 = JSON.parse(decoder.decode(res.files.find((f) => /^WorldData\/NDFU[0-9A-F]{6}0001\.RDB\.json$/.test(f.path))!.bytes));
    const b2 = JSON.parse(decoder.decode(res.files.find((f) => /^WorldData\/NDFU[0-9A-F]{6}0002\.RDB\.json$/.test(f.path))!.bytes));
    const objs1 = b1.RdbBlock.ObjectRootList[0].RdbObjects as Array<{ XPos: number; ZPos: number; Resources?: { FlatResource?: { TextureArchive: number; TextureRecord: number; SoundIndex: number; Magnitude: number } } }>;
    const objs2 = b2.RdbBlock.ObjectRootList[0].RdbObjects as typeof objs1;

    const startFlat = objs1.find((o) => o.Resources?.FlatResource?.TextureArchive === 199 && o.Resources?.FlatResource?.TextureRecord === 10)!;
    expect(startFlat.XPos).toBeGreaterThanOrEqual(0);
    expect(startFlat.Resources!.FlatResource!.SoundIndex).toBe(80);
    expect(startFlat.Resources!.FlatResource!.Magnitude).toBe(1);

    const fixedLoot = objs1.find((o) => o.Resources?.FlatResource?.TextureArchive === 216 && o.Resources?.FlatResource?.TextureRecord === 0);
    expect(fixedLoot).toBeDefined();
    expect(fixedLoot!.XPos).toBeGreaterThanOrEqual(0);

    const randomLoot = objs2.find((o) => o.Resources?.FlatResource?.TextureArchive === 199 && o.Resources?.FlatResource?.TextureRecord === 19);
    expect(randomLoot).toBeDefined();
    expect(randomLoot!.ZPos).toBeGreaterThanOrEqual(0);
  });

  it('drives _victory_ from scenario beats, rejects invalid QBN syntax, and warns on reserved IDs and unknown foes', () => {
    const doc = createTwoRoomCryptFixture();
    const room = doc.rootOrder[0]!;
    doc.nodes['boss-1'] = {
      id: 'boss-1',
      parentId: room,
      name: 'Unknown Boss',
      kind: 'encounter',
      t: [20, 0, 12],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'encounter', enemyId: 999, enemyName: 'Mystic Thing', count: 1, levelTier: 4, behavior: 'boss' }],
    };
    doc.nodes['beat-boss'] = {
      id: 'beat-boss',
      parentId: room,
      name: 'Defeat Beat',
      kind: 'scenario',
      t: [20, 0, 12],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'bossDefeat', order: 5, title: 'Boss', text: 'Fell.' }],
    };
    doc.children[room]!.push('boss-1', 'beat-boss');

    expect(resolveDfuFoeKey(15).key).toBe('Skeletal_warrior');
    expect(resolveDfuFoeKey(134).key).toBe('Bard');
    expect(resolveDfuFoeKey(999).known).toBe(false);

    const gen = generateDfuQrcQuest(doc);
    expect(gen.warnings.some((w) => w.code === 'UNKNOWN_FOE_ID')).toBe(true);
    expect(gen.source).toMatch(/_victory_ task:\n\s+when [^\n]*_slain1_/);
    expect(validateDfuQrcSource(gen.source).ok).toBe(true);

    const invalid = [
      'Quest: BADQBN1',
      'QRC:',
      'Message: 1005',
      'Reserved text',
      'QBN:',
      'Place _dungeon_ permanent dungeon',
      'Foe _boss1_ is Skeletal_warrior',
      'Item _key1_ letter',
      'Person _npc1_ group Questor male',
      '_a_ task:',
      '    slain _boss1_',
      '    pc at _dungeon_',
      '    have _key1_',
      '    clicked _npc1_',
    ].join('\n');
    const check = validateDfuQrcSource(invalid);
    expect(check.ok).toBe(false);
    expect(check.errors.filter((e) => e.code === 'INVALID_QBN_ACTION')).toHaveLength(4);
    expect(check.warnings.some((w) => w.code === 'RESERVED_MESSAGE_ID')).toBe(true);
  });

  it('preserves rmbPath, emits unique meshId values, and keeps node scale in DFO output', async () => {
    const doc = createTwoRoomCryptFixture();
    const room = doc.rootOrder[0]!;
    doc.nodes['rmb-ref'] = {
      id: 'rmb-ref',
      parentId: room,
      name: 'Exterior Pin',
      kind: 'block',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'classicPin',
        bsaIndex: 1,
        blockName: 'WALLAA03.RMB',
        rmbPath: { section: 'miscModel', recordIndex: 1 },
        rootIndex: 0,
        objectIndex: 1,
        mode: 'set',
        fields: {},
      }],
    };
    doc.nodes['dup-a'] = {
      id: 'dup-a',
      parentId: room,
      name: 'Same Prim',
      kind: 'prim',
      t: [2, 0, 2],
      r: [0, 0, 0],
      s: [2, 1, 3],
      components: [{ kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 120, textureRecord: 0 }],
    };
    doc.nodes['dup-b'] = {
      id: 'dup-b',
      parentId: room,
      name: 'Same Prim',
      kind: 'prim',
      t: [4, 0, 2],
      r: [0, 0, 0],
      s: [1, 2, 1],
      components: [{ kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 120, textureRecord: 0 }],
    };
    doc.children[room]!.push('rmb-ref', 'dup-a', 'dup-b');

    const res = await dfoTarget.compile(doc);
    const meshes = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/meshes.json')!.bytes)) as Array<{ id: string }>;
    const dups = meshes.filter((m) => m.id.startsWith('same-prim-'));
    expect(dups).toHaveLength(2);
    expect(dups[0]!.id).not.toBe(dups[1]!.id);

    const entities = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/entities.json')!.bytes)) as Array<{ id: string; meshId?: string; scale?: [number, number, number] }>;
    expect(entities.find((e) => e.id === 'dup-a')?.scale).toEqual([2, 1, 3]);
    expect(entities.find((e) => e.id === 'dup-b')?.scale).toEqual([1, 2, 1]);
    expect(entities.find((e) => e.id === 'dup-a')?.meshId).toBe(dups[0]!.id);
    expect(entities.find((e) => e.id === 'dup-b')?.meshId).toBe(dups[1]!.id);

    const overrides = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/classic-overrides.json')!.bytes)) as Array<{ rmbPath?: { section: string; recordIndex: number } }>;
    expect(overrides.find((o) => o.rmbPath)?.rmbPath).toEqual({ section: 'miscModel', recordIndex: 1 });
  });
});
