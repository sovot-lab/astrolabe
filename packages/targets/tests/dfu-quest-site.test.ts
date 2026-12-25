import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument, type DocComponent } from '@astrolabe/core';
import { dfuTarget, generateDfuQrcQuest } from '@astrolabe/targets';
import { addNode, json, objects, text } from './p1ExportHelper.ts';

const location = (res: Awaited<ReturnType<typeof dfuTarget.compile>>) => json(res, /^WorldData\/locationnew-dfu-/);
const quest = (res: Awaited<ReturnType<typeof dfuTarget.compile>>) => json(res, 'AstrolabeScripts/manifest.json').quest;
const questMarkers = (res: Awaited<ReturnType<typeof dfuTarget.compile>>) =>
  objects(res).filter((o) => o.Resources?.FlatResource?.TextureArchive === 199 && [11, 18].includes(o.Resources.FlatResource.TextureRecord));

function crypt(): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  addNode(doc, 'imps', [{ kind: 'encounter', enemyId: 1, enemyName: 'Imp', count: 2, levelTier: 1 } as DocComponent], [6, 0, 6]);
  addNode(doc, 'keeper', [{ kind: 'flat', textureArchive: 184, textureRecord: 1, npcProfile: { name: 'Keeper', lines: ['Hello.'] } } as DocComponent]);
  return doc;
}

describe('a DFU quest runs in the exported dungeon', () => {
  it('names a place whose id is the exported dungeon', async () => {
    const res = await dfuTarget.compile(crypt());
    const site = quest(res);
    const source = text(res.files.find((f) => f.path.startsWith('StreamingAssets/Quests/'))!.bytes);
    expect(source).toContain(`Place _dungeon_ permanent ${site.placeName}`);
    expect(source).not.toMatch(/^Place \S+ remote/m);
    // Place.cs reads an id that no location has, one above a location's own id, as that location's dungeon.
    expect(site.locationId - 1).toBe(location(res).Exterior.RecordElement.Header.LocationId);
    expect(source).toContain(`Quest: ${site.questName}\n`);
    expect(text(res.files.find((f) => f.path === 'Handoff/dfu-scenario-quest.txt')!.bytes)).toContain(`${site.placeName}, 0x${site.locationId.toString(16)}, 0xfa01, -1`);
  });

  it('writes the quest marker that DFU requires, once', async () => {
    expect(questMarkers(await dfuTarget.compile(crypt()))).toHaveLength(1);
  });

  it('writes no quest marker in Dungeon Only mode', async () => {
    const doc = crypt();
    doc.authoringMode = 'dungeonOnly';
    const res = await dfuTarget.compile(doc);
    expect(questMarkers(res)).toHaveLength(0);
    expect(quest(res)).toBeNull();
  });

  it('gives the companion mod the authored node of each quest foe and person', async () => {
    const res = await dfuTarget.compile(crypt());
    const source = generateDfuQrcQuest(crypt()).source;
    const encounters = json(res, 'AstrolabeScripts/custom-encounters.json').encounters.map((e: { nodeId: string }) => e.nodeId);
    const imps = quest(res).foes.find((f: { nodeId: string }) => f.nodeId === 'imps');
    expect(source).toContain(`Foe ${imps.symbol} is 2 Imp`);
    for (const f of quest(res).foes) expect(encounters).toContain(f.nodeId);
    expect(quest(res).people.map((p: { nodeId: string }) => p.nodeId)).toContain('keeper');
  });

  it('leaves a hand-written quest alone and says when it is set elsewhere', async () => {
    const doc = crypt();
    const body = (place: string) => `Quest: MINE1\nQRC:\n\nMessage: 1010\nHi.\n\nQBN:\nPlace _dungeon_ ${place}\n\n\tpc at _dungeon_ set _t_\n\n_t_ task:\n    say 1010\n`;
    doc.qrcOverride = body('remote dungeon');
    const away = await dfuTarget.compile(doc);
    expect(quest(away)).toBeNull();
    expect(away.diagnostics.map((d) => d.code)).toContain('DFU_QRC_OTHER_SITE');
    doc.qrcOverride = body('permanent Astrolabe_HERE');
    const here = await dfuTarget.compile(doc);
    expect(quest(here)).toMatchObject({ questName: 'MINE1', placeName: 'Astrolabe_HERE', foes: [], people: [], rules: [] });
    expect(here.diagnostics.map((d) => d.code)).not.toContain('DFU_QRC_OTHER_SITE');
  });
});

describe('quest text and items happen once', () => {
  it('starts the entry task from a separate task that DFU may clear', () => {
    const { source } = generateDfuQrcQuest(crypt());
    expect(source).toContain('\tpc at _dungeon_ set _inside_\n');
    expect(source).toContain('_inside_ task:\n    start task _entered_\n');
  });

  it('leaves a rule on a walk-in volume to the companion mod', () => {
    const doc = crypt();
    addNode(doc, 'plate', [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], action: { type: 'message', value: 'Click.' } } as unknown as DocComponent]);
    addNode(doc, 'plate-rule', [{ kind: 'scriptRule', triggerEvent: 'onEnter', sourceNodeId: 'plate', actions: [{ type: 'message', value: 'The floor sinks.' }] } as DocComponent]);
    const gen = generateDfuQrcQuest(doc);
    expect(gen.source).not.toContain('The floor sinks.');
    expect(gen.omittedRules).toContain('plate-rule');
  });

  it('does not claim a rule whose key the quest never gives', () => {
    const doc = crypt();
    addNode(doc, 'locked', [{ kind: 'scriptRule', triggerEvent: 'onEnter', conditionKeyId: 'no-such-key', actions: [{ type: 'message', value: 'Later.' }] } as DocComponent]);
    addNode(doc, 'open', [{ kind: 'scriptRule', triggerEvent: 'onEnter', actions: [{ type: 'message', value: 'Now.' }] } as DocComponent]);
    expect(generateDfuQrcQuest(doc).links.rules.map((r) => r.nodeId)).toEqual(['open']);
  });
});

describe('the quest does not end at the door', () => {
  const victory = (doc: AstrolabeDocument) => /_victory_ task:\n\s+(when .+)/.exec(generateDfuQrcQuest(doc).source)![1]!;

  it('waits for the foes when every other goal is met on entry', () => {
    expect(victory(crypt())).toMatch(/_loot1_ and _slain1_ and _slain2_$/);
  });

  it('warns when nothing is left to do after entering', () => {
    const doc = createTwoRoomCryptFixture();
    for (const n of Object.values(doc.nodes)) n.components = n.components.filter((c) => c.kind !== 'encounter');
    expect(generateDfuQrcQuest(doc).warnings.map((w) => w.code)).toContain('QUEST_ENDS_ON_ENTRY');
    expect(generateDfuQrcQuest(crypt()).warnings.map((w) => w.code)).not.toContain('QUEST_ENDS_ON_ENTRY');
  });
});
