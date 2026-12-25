import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument } from '@astrolabe/core';
import { dfuTarget, generateDfuQrcQuest, validateDfuQrcSource } from '@astrolabe/targets';

const decoder = new TextDecoder();
const codes = (r: { errors: Array<{ code: string }> }) => r.errors.map((e) => e.code);

function beatDoc(title: string): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  const room = doc.rootOrder[0]!;
  doc.nodes['beat-node'] = {
    id: 'beat-node', parentId: room, name: 'Beat', kind: 'group', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
    components: [{ kind: 'scenarioBeat', beatKind: 'entryMessage', title, text: 'Find the reliquary key', order: 1 } as never],
  } as never;
  doc.children[room]!.push('beat-node');
  return doc;
}

function encounterDoc(): AstrolabeDocument {
  const doc = beatDoc('Enter');
  doc.nodes['boss-node'] = {
    id: 'boss-node', parentId: doc.rootOrder[0]!, name: 'Boss', kind: 'group', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
    components: [{ kind: 'encounter', enemyId: 1, displayName: 'Imp' } as never],
  } as never;
  doc.children[doc.rootOrder[0]!]!.push('boss-node');
  return doc;
}

describe('C-P1-28: Place declarations match Place.cs', () => {
  it('rejects permanent with a site-type token and accepts remote dungeon', () => {
    const base = (place: string) => `Quest: PLC1\nQRC:\n\nMessage: 1010\nHi.\n\nQBN:\n${place}\n\n\tpc at _dungeon_ set _t_\n\n_t_ task:\n    say 1010\n`;
    expect(codes(validateDfuQrcSource(base('Place _dungeon_ permanent dungeon')))).toContain('INVALID_PLACE_SCOPE');
    expect(codes(validateDfuQrcSource(base('Place _dungeon_ remote nosuchsite')))).toContain('UNKNOWN_PLACE_NAME');
    expect(validateDfuQrcSource(base('Place _dungeon_ remote dungeon')).errors).toEqual([]);
    expect(validateDfuQrcSource(base('Place _dungeon_ permanent PirateerHold1')).errors).toEqual([]);
  });

  it('generated quests name their own dungeon', () => {
    const gen = generateDfuQrcQuest(createTwoRoomCryptFixture());
    expect(gen.source).toContain(`\nPlace _dungeon_ permanent Astrolabe_${gen.questId}\n`);
    expect(validateDfuQrcSource(gen.source).errors).toEqual([]);
  });
});

describe('C-P1-29: startup placement before the first task header', () => {
  it('emits an indented headless block with place and trigger lines', () => {
    const { source } = generateDfuQrcQuest(encounterDoc());
    const qbn = source.split('QBN:\n')[1]!.split('\n');
    const firstTask = qbn.findIndex((l) => l.includes(' task:'));
    const startup = qbn.slice(0, firstTask).filter((l) => /^\s/.test(l) && l.trim());
    expect(startup.map((l) => l.trim())).toContain('place foe _boss1_ at _dungeon_');
    expect(startup.map((l) => l.trim())).toContain('pc at _dungeon_ set _inside_');
    expect(startup.every((l) => l.startsWith('\t'))).toBe(true);
    expect(validateDfuQrcSource(source).errors).toEqual([]);
  });

  it('separates every task with a blank line so DFU reads each block', () => {
    const { source } = generateDfuQrcQuest(encounterDoc());
    const lines = source.split('\n');
    lines.forEach((l, i) => { if (/^\S+ task:/.test(l)) expect(lines[i - 1]).toBe(''); });
  });

  it('flags an unindented startup place line that DFU would read as a declaration', () => {
    const src = 'Quest: STA1\nQRC:\n\nMessage: 1010\nHi.\n\nQBN:\nPlace _dungeon_ remote dungeon\nFoe _b_ is Imp\n\nplace foe _b_ at _dungeon_\n';
    expect(codes(validateDfuQrcSource(src))).toContain('INVALID_PLACE_DECL');
  });
});

describe('C-P1-30: stock syntax and user overrides', () => {
  const STOCK = [
    'Quest: STOCK001', 'DisplayName: Stock', '', 'QRC:', '', 'QuestorOffer:  [1000]', 'Hello there.', '', 'Message: 1010', 'Go.', '',
    'QBN:', 'Person _qgiver_ group Questgiver anyInfo 1011', 'Place _house_ local house2', 'Foe _foe_ is Rat', 'Item _gem_ gem',
    'Clock _timer_ 0.12:00 0 flag 1 range 0 1', '', '\tplace foe _foe_ at _house_', '\tplace item _gem_ at _house_', '\tstart timer _timer_', '',
    '_timer_ task:', '\tsay 1010', '\tstart task _done_', '', '_done_ task:', '\tend quest saying 1010', '',
    'variable _flag_', 'until _flag_ performed:', '\tcreate foe _foe_ every 5 minutes indefinitely with 1 percent success', '',
  ].join('\n');

  it('accepts stock-syntax actions and place foe lines for user-authored quests', () => {
    const res = validateDfuQrcSource(STOCK.replace('anyInfo 1011', ''), { userAuthored: true });
    expect(res.errors).toEqual([]);
    expect(res.warnings.some((w) => w.code === 'INVALID_QBN_ACTION')).toBe(true);
  });

  it('keeps the strict allowlist for generated quests', () => {
    expect(codes(validateDfuQrcSource(STOCK.replace('anyInfo 1011', '')))).toContain('INVALID_QBN_ACTION');
  });

  it('emits a stock-syntax qrcOverride with warnings instead of dropping it', async () => {
    const doc = createTwoRoomCryptFixture();
    doc.qrcOverride = STOCK.replace('anyInfo 1011', '');
    const res = await dfuTarget.compile(doc);
    expect(res.files.some((f) => f.path === 'StreamingAssets/Quests/STOCK001.txt')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'DFU_QRC_INVALID_QBN_ACTION' && d.severity === 'warn')).toBe(true);
  });

  const dir = process.env.ASTROLABE_DFU_QUESTS ?? '';
  it.skipIf(!dir || !existsSync(dir))('validates the stock quest corpus without errors', () => {
    const failures: string[] = [];
    for (const name of readdirSync(dir).filter((n) => /^[^.].*\.txt$/i.test(n))) {
      const src = readFileSync(path.join(dir, name), 'latin1');
      if (!/^\s*quest:/im.test(src)) continue;
      const res = validateDfuQrcSource(src, { userAuthored: true });
      if (res.errors.length > 0) failures.push(`${name}: ${res.errors.slice(0, 2).map((e) => `${e.code}@${e.line} ${e.message}`).join(' | ')}`);
    }
    expect(failures).toEqual([]);
  });
});

describe('C-P1-09: saying references', () => {
  it('reports an undefined message in killed ... saying', () => {
    const src = 'Quest: SAY1\nQRC:\n\nMessage: 1010\nHi.\n\nQBN:\nPlace _dungeon_ remote dungeon\nFoe _rat_ is Rat\n\n\tpc at _dungeon_ set _t_\n\n_t_ task:\n    killed 1 _rat_ saying 1088\n';
    expect(validateDfuQrcSource(src).errors.map((e) => e.code)).toContain('UNKNOWN_MESSAGE_REF');
  });
});

describe('C-P2-20: beat titles that start with structural keywords', () => {
  for (const title of ['QBN', 'Message', 'QRC', 'Quest', 'DisplayName', '-note']) {
    it(`emits a parseable quest for title '${title}'`, () => {
      const { source } = generateDfuQrcQuest(beatDoc(title));
      const res = validateDfuQrcSource(source);
      expect(res.errors).toEqual([]);
      const qrcPart = source.split('QBN:\n')[0]!.split('QRC:\n')[1]!;
      for (const l of qrcPart.split('\n')) expect(l.trim()).not.toMatch(/^(?:quest|displayname|qrc|qbn)\s*:|^-/i);
      expect(res.symbols.messages.length).toBeGreaterThanOrEqual(2);
    });
  }
});

describe('Override filename preserves leading $ quest id', () => {
  it('writes StreamingAssets/Quests/$CUREVAM.txt without truncating', async () => {
    const doc = createTwoRoomCryptFixture();
    doc.qrcOverride = 'Quest: $CUREVAM\nQRC:\n\nMessage: 1010\nIntro.\n\nQBN:\n\tstart task\n\n_win_ task:\n    say 1010\n';
    const res = await dfuTarget.compile(doc);
    expect(res.files.some((f) => f.path === 'StreamingAssets/Quests/$CUREVAM.txt')).toBe(true);
  });
});
