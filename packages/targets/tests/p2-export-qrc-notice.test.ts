import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { text } from './p1ExportHelper.ts';

const QUEST = 'Quest: ASTQUEST1\nQRC:\n\nQBN:\n';

describe('a custom QRC quest that a target leaves out', () => {
  it('is reported by Bunnyfall in both modes and by DFU in Dungeon Only mode', async () => {
    const cases = [
      [bunnyfallTarget, 'dungeonAndScenario', 'BF_QRC_NOT_EXPORTED'],
      [bunnyfallTarget, 'dungeonOnly', 'BF_QRC_NOT_EXPORTED'],
      [dfuTarget, 'dungeonOnly', 'DFU_QRC_NOT_EXPORTED'],
    ] as const;
    for (const [target, authoringMode, code] of cases) {
      const doc = { ...createTwoRoomCryptFixture(), authoringMode, qrcOverride: QUEST };
      const res = await target.compile(doc);
      expect(res.files.some((f) => text(f.bytes).includes('ASTQUEST1'))).toBe(false);
      expect(res.diagnostics.filter((d) => d.code === code).map((d) => d.severity)).toEqual(['warn']);
    }
  });

  it('is not reported when there is no override or DFU writes it', async () => {
    const plain = createTwoRoomCryptFixture();
    for (const res of [
      await bunnyfallTarget.compile(plain),
      await dfuTarget.compile({ ...plain, authoringMode: 'dungeonOnly' }),
      await dfuTarget.compile({ ...plain, authoringMode: 'dungeonAndScenario', qrcOverride: QUEST }),
    ]) expect(res.diagnostics.filter((d) => d.code.endsWith('QRC_NOT_EXPORTED'))).toEqual([]);
  });
});
