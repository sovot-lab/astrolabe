import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument, type DocComponent } from '@astrolabe/core';
import { dfuTarget, generateDfuQrcQuest, validateDfuQrcSource } from '@astrolabe/targets';
import { addNode, text } from './p1ExportHelper.ts';

/** Task bodies by header; the unnamed startup block is under ''. */
function tasks(source: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const block of source.slice(source.indexOf('QBN:')).split(/\n\s*\n/)) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const head = /^(\S+) task:$/.exec(lines[0] ?? '');
    if (head) out.set(head[1]!, lines.slice(1));
    else if (block.startsWith('\t')) out.set('', lines);
  }
  return out;
}

/** True when a chain of real triggers reaches the task, as DFU's Task.Update requires. */
function fires(all: Map<string, string[]>, name: string, seen = new Set<string>()): boolean {
  if (seen.has(name)) return false;
  seen.add(name);
  for (const [from, body] of all) {
    if (body.some((l) => new RegExp(`^(pc at \\S+ set|have \\S+ set|start task)\\s*${name}$`).test(l)) && (from === '' || fires(all, from, new Set(seen)))) return true;
  }
  return (all.get(name) ?? []).some((l) => {
    if (/^(killed|clicked npc|toting) /.test(l)) return true;
    const when = /^when (.+)$/.exec(l);
    return when ? when[1]!.split(' and ').every((t) => fires(all, t, new Set(seen))) : false;
  });
}

const rule = (doc: AstrolabeDocument, id: string, extra: object) =>
  addNode(doc, id, [{ kind: 'scriptRule', actions: [{ type: 'message', value: `${id} speaks.` }], ...extra } as DocComponent]);

describe('DFU quest tasks can all start', () => {
  it('leaves no untriggered task in the two-room crypt, so victory is reachable', () => {
    const src = generateDfuQrcQuest(createTwoRoomCryptFixture()).source;
    const all = tasks(src);
    for (const [name, body] of all) if (name && body.length) expect(fires(all, name), name).toBe(true);
    expect(validateDfuQrcSource(src).errors).toEqual([]);
  });

  it('maps rule triggers to QBN and leaves out the ones DFU cannot express', () => {
    const doc = createTwoRoomCryptFixture();
    rule(doc, 'enter', { triggerEvent: 'onEnter' });
    rule(doc, 'timer', { triggerEvent: 'onTimer', delaySec: 3 });
    rule(doc, 'keyed', { triggerEvent: 'onEnter', conditionKeyId: 'iron-key', actions: [{ type: 'grantKey', value: 'late-key' }] });
    addNode(doc, 'gate', [{ kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 9, title: 'Out', text: 'Go.', requiredKeyId: 'late-key' } as DocComponent]);
    const gen = generateDfuQrcQuest(doc);
    const all = tasks(gen.source);
    for (const [name, body] of all) if (name && body.length) expect(fires(all, name), name).toBe(true);
    expect(gen.source).not.toContain('timer speaks.');
    expect(gen.warnings.map((w) => w.code)).toContain('RULE_TRIGGER_UNSUPPORTED');
    expect(validateDfuQrcSource(gen.source).errors).toEqual([]);
  });

  it('does not gate victory on a key from a rule whose own key is never granted', () => {
    const doc = createTwoRoomCryptFixture();
    rule(doc, 'locked', { triggerEvent: 'onEnter', conditionKeyId: 'no-such-key', actions: [{ type: 'grantKey', value: 'late-key' }] });
    addNode(doc, 'gate', [{ kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 9, title: 'Out', text: 'Go.', requiredKeyId: 'late-key' } as DocComponent]);
    const all = tasks(generateDfuQrcQuest(doc).source);
    expect(fires(all, '_victory_')).toBe(true);
  });

  it('asks for as many kills as the encounter count', () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'imps', [{ kind: 'encounter', enemyId: 1, enemyName: 'Imp', count: 3, levelTier: 1 } as DocComponent]);
    const src = generateDfuQrcQuest(doc).source;
    expect(src).toMatch(/Foe (_boss\d+_) is 3 Imp/);
    expect(src).toMatch(/killed 3 _boss\d+_/);
  });
});

describe('DFU quest delivery items', () => {
  const exact = (itemId: string) => ({ matchMode: 'exact', itemId });
  const keeper = (doc: AstrolabeDocument) => addNode(doc, 'keeper', [{ kind: 'flat', textureArchive: 184, textureRecord: 1, npcProfile: { name: 'Keeper', lines: ['Bring it.'] } } as DocComponent]);
  const deliver = (doc: AstrolabeDocument, id: string, want: string, give?: string) =>
    rule(doc, id, { triggerEvent: 'onInteract', sourceNodeId: 'keeper', itemRequirement: exact(want), ...(give ? { actions: [{ type: 'grantItem', itemSpec: exact(give) }] } : {}) });
  const onEntry = (source: string) => [...tasks(source)].filter(([name]) => name.startsWith('_carry')).map(([, body]) => body);
  const itemWarnings = (gen: ReturnType<typeof generateDfuQrcQuest>) => gen.warnings.filter((w) => w.code === 'ITEM_ON_ENTRY').map((w) => w.message);

  it('gives an item on entry when nothing in the dungeon gives it', () => {
    const doc = createTwoRoomCryptFixture();
    keeper(doc);
    deliver(doc, 'bring', 'Old Seal');
    const gen = generateDfuQrcQuest(doc);
    expect(onEntry(gen.source)).toEqual([['when _entered_', 'get item _item1_']]);
    expect(itemWarnings(gen)).toHaveLength(1);
    expect(itemWarnings(gen)[0]).toContain('Old Seal');
    expect(validateDfuQrcSource(gen.source).errors).toEqual([]);
  });

  it('leaves an item alone when a rule that can run gives it', () => {
    const doc = createTwoRoomCryptFixture();
    keeper(doc);
    rule(doc, 'find', { triggerEvent: 'onEnter', actions: [{ type: 'grantItem', itemSpec: exact('Old Seal') }] });
    deliver(doc, 'bring', 'Old Seal');
    expect(onEntry(generateDfuQrcQuest(doc).source)).toEqual([]);
  });

  it('does not count the delivery itself or a locked rule as a source', () => {
    const doc = createTwoRoomCryptFixture();
    keeper(doc);
    rule(doc, 'locked', { triggerEvent: 'onEnter', conditionKeyId: 'no-such-key', actions: [{ type: 'grantItem', itemSpec: exact('Old Seal') }] });
    deliver(doc, 'bring', 'Old Seal', 'Old Seal');
    expect(itemWarnings(generateDfuQrcQuest(doc))).toHaveLength(1);
  });

  it('gives only the first item of a chain of trades', () => {
    const doc = createTwoRoomCryptFixture();
    keeper(doc);
    deliver(doc, 'second', 'Silver Cup', 'Gold Cup');
    deliver(doc, 'first', 'Tin Cup', 'Silver Cup');
    const gen = generateDfuQrcQuest(doc);
    expect(onEntry(gen.source)).toHaveLength(1);
    expect(itemWarnings(gen)[0]).toContain('Tin Cup');
  });
});
