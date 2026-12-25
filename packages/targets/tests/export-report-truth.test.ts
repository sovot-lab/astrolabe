import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type DocComponent } from '@astrolabe/core';
import { bunnyfallTarget, dfoTarget, dfuTarget } from '@astrolabe/targets';
import { addNode, objects, text } from './p1ExportHelper.ts';

const encounter = (extra = {}): DocComponent => ({ kind: 'encounter', enemyId: 7, enemyName: 'Rat', count: 5, levelTier: 3, ...extra } as DocComponent);
const loot = (extra = {}): DocComponent => ({ kind: 'loot', containerName: 'Urn', lootTable: 'gold', ...extra } as DocComponent);

function docWith(id: string, components: DocComponent[], authoringMode?: 'dungeonOnly') {
  const doc = createBlankDungeonDocument({ title: 'Report' });
  if (authoringMode) doc.authoringMode = authoringMode;
  addNode(doc, id, components);
  return doc;
}

const foes = (res: Parameters<typeof objects>[0]) => objects(res).filter((o) => o.Resources?.FlatResource?.TextureArchive === 199 && o.Resources.FlatResource.TextureRecord === 16);

describe('encounters in a Bunnyfall dungeon-only export', () => {
  it('writes one marker for each enemy', async () => {
    expect(foes(await bunnyfallTarget.compile(docWith('rats', [encounter()], 'dungeonOnly')))).toHaveLength(5);
    expect(foes(await bunnyfallTarget.compile(docWith('rats', [encounter()])))).toHaveLength(5);
  });

  it('says that a level tier or a count over the marker limit is not written', async () => {
    const res = await bunnyfallTarget.compile(docWith('rats', [encounter({ count: 40 })], 'dungeonOnly'));
    expect(foes(res)).toHaveLength(25);
    expect(res.diagnostics.map((d) => d.code)).toEqual(expect.arrayContaining(['ENCOUNTER_COUNT_CAPPED']));
    const row = res.ledger.find((l) => l.nodeId === 'rats')!;
    expect(row.disposition).toBe('adapted');
    expect(row.reason).toMatch(/level tier 3/i);
  });
});

describe('loot settings a classic container cannot hold', () => {
  for (const target of [dfuTarget, bunnyfallTarget]) {
    it(`${target.id} reports lost keys in dungeon-only mode`, async () => {
      const res = await target.compile(docWith('urn', [loot({ lootTable: 'key', keyId: 'kk1', grantsKeyId: 'gg1' })], 'dungeonOnly'));
      const row = res.ledger.find((l) => l.nodeId === 'urn')!;
      expect(row.disposition).toBe('adapted');
      expect(row.reason).toContain('kk1');
      expect(row.reason).toContain('gg1');
      expect(res.diagnostics.find((d) => d.code === 'LOOT_SETTINGS_DROPPED' && d.nodeId === 'urn')?.severity).toBe('warn');
    });
  }

  it('names the loot table that a DFU treasure pile does not keep', async () => {
    const res = await dfuTarget.compile(docWith('urn', [loot({ lootTable: 'potion' })]));
    const row = res.ledger.find((l) => l.nodeId === 'urn')!;
    expect(row.disposition).toBe('adapted');
    expect(row.reason).toContain("'potion'");
  });

  it('keeps the table and keys of a Bunnyfall scenario export without a warning', async () => {
    const res = await bunnyfallTarget.compile(docWith('urn', [loot({ lootTable: 'key', keyId: 'kk1' })]));
    expect(res.diagnostics.map((d) => d.code)).not.toContain('LOOT_SETTINGS_DROPPED');
    expect(res.files.some((f) => f.path === 'WorldData/scenario.json' && text(f.bytes).includes('kk1'))).toBe(true);
  });

  it('writes fixed Bunnyfall loot as 216.0 and random loot as 199.19, never archive 210', async () => {
    const doc = docWith('key-chest', [loot({ containerName: 'Key Box', lootTable: 'key' })]);
    addNode(doc, 'relic-chest', [loot({ containerName: 'Relic', lootTable: 'artifact' })]);
    addNode(doc, 'gold-chest', [loot({ containerName: 'Pouch', lootTable: 'gold' })]);
    const res = await bunnyfallTarget.compile(doc);
    const flats = objects(res).flatMap((o) => (o.Resources?.FlatResource ? [o.Resources.FlatResource] : []));
    expect(flats.filter((f) => f.TextureArchive === 210)).toEqual([]);
    expect(flats.filter((f) => f.TextureArchive === 216 && f.TextureRecord === 0)).toHaveLength(2);
    expect(flats.filter((f) => f.TextureArchive === 199 && f.TextureRecord === 19)).toHaveLength(1);
  });
});

describe('groups in the export report', () => {
  for (const target of [dfuTarget, bunnyfallTarget, dfoTarget]) {
    it(`${target.id} does not name an output file for a group no file holds`, async () => {
      const res = await target.compile(docWith('my-group', []));
      const row = res.ledger.find((l) => l.nodeId === 'my-group')!;
      expect(res.files.some((f) => text(f.bytes).includes('my-group'))).toBe(false);
      expect(row).toMatchObject({ disposition: 'adapted', outputPaths: [] });
    });
  }
});

describe('hidden objects', () => {
  for (const target of [dfuTarget, bunnyfallTarget, dfoTarget]) {
    it(`${target.id} exports them and reports how many there are`, async () => {
      const doc = docWith('foe', [encounter({ count: 1 })]);
      addNode(doc, 'wall', [{ kind: 'archRef', modelId: 41100, description: 'WAL' } as DocComponent]);
      doc.nodes.foe!.visible = false;
      doc.nodes.wall!.visible = false;
      const res = await target.compile(doc);
      const notes = res.diagnostics.filter((d) => d.code === 'HIDDEN_OBJECTS_EXPORTED');
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({ severity: 'info' });
      expect(notes[0]!.message).toMatch(/^2 hidden objects /);
      if (target === dfoTarget) expect(res.files.some((f) => text(f.bytes).includes('"foe"'))).toBe(true);
      else expect(foes(res)).toHaveLength(1);
    });
  }
});

describe('an action link to a block without an action of its own', () => {
  for (const target of [dfuTarget, bunnyfallTarget]) {
    it(`${target.id} gives the target in the next block the driven action`, async () => {
      const doc = createBlankDungeonDocument({ title: 'Cross' });
      addNode(doc, 'a', [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' } as DocComponent], [0, 0, 0], null);
      addNode(doc, 'b', [{ kind: 'gridCell', x: 1, z: 0, isStartingBlock: false, blockName: 'NBF00002.RDB' } as DocComponent], [51.2, 0, 0], null);
      addNode(doc, 'lever', [
        { kind: 'archRef', modelId: 61027, description: 'LEV' },
        { kind: 'actionLink', triggerFlag: 6, actionFlag: 1, axis: 2, duration: 20, magnitude: 64, targetNodeId: 'gate' },
      ] as DocComponent[], [5, 1, 5], 'a');
      addNode(doc, 'gate', [{ kind: 'archRef', modelId: 41100, description: 'WAL' } as DocComponent], [60, 1, 9], 'b');
      const res = await target.compile(doc);
      const actions = objects(res).flatMap((o) => (o.Resources?.ModelResource ? [o.Resources.ModelResource.ActionResource] : [])).filter((a) => a.Flags === 1);
      expect(actions).toHaveLength(2);
      for (const a of actions) expect(a).toMatchObject({ Axis: 2, Duration: 20, Magnitude: 64 });
    });

    it(`${target.id} forks an unchanged classic block to hold the driven action`, async () => {
      const doc = createBlankDungeonDocument({ title: 'Cross' });
      const none = { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset: -1, flags: 0, previousObjectOffset: -1, nextObjectIndex: -1 };
      const model = { xRotation: 0, yRotation: 0, zRotation: 0, modelIndex: 0, triggerFlagStartingLock: 0, soundIndex: 0, actionOffset: 0, action: none };
      doc.blockSnapshots = { 'N0000001.RDB': { source: 'json', width: 1, height: 1, modelRefs: [{ modelId: '41100', modelIdNum: 41100, description: 'WAL' }], roots: [{ offset: 0, objects: [{ position: 100, index: 0, x: 80, y: 0, z: 80, type: 'Model', model }] }] } as never };
      const pin = { kind: 'classicPin', bsaIndex: -1, blockName: 'N0000001.RDB', rootIndex: -1, objectIndex: -1, mode: 'adopt', snapshotKey: 'N0000001.RDB' };
      addNode(doc, 'a', [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' } as DocComponent], [0, 0, 0], null);
      addNode(doc, 'b', [{ kind: 'gridCell', x: 1, z: 0, isStartingBlock: false, blockName: 'N0000001.RDB' }, pin] as DocComponent[], [51.2, 0, 0], null);
      addNode(doc, 'lever', [
        { kind: 'archRef', modelId: 61027, description: 'LEV' },
        { kind: 'actionLink', triggerFlag: 6, actionFlag: 1, axis: 2, duration: 20, magnitude: 64, targetNodeId: 'b-r0-o0' },
      ] as DocComponent[], [5, 1, 5], 'a');
      addNode(doc, 'b-r0-o0', [{ kind: 'archRef', modelId: 41100, description: 'WAL' }, { ...pin, rootIndex: 0, objectIndex: 0, snapshotKey: undefined }] as DocComponent[], [53.2, 0, 2], 'b');
      const res = await target.compile(doc);
      const driven = objects(res).filter((o) => o.Type === 'Model' && o.XPos === 80 && o.ZPos === 80);
      expect(driven).toHaveLength(1);
      expect(driven[0]!.Resources.ModelResource.ActionResource).toMatchObject({ Flags: 1, Axis: 2, Duration: 20, Magnitude: 64 });
    });
  }
});
