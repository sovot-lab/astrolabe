import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument, type DocComponent } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { addNode, text } from './p1ExportHelper.ts';

const lever = (doc: AstrolabeDocument, lockLevel: number): void => {
  addNode(doc, 'lever', [
    { kind: 'archRef', modelId: 55000, description: 'DOR' },
    { kind: 'actionLink', triggerFlag: 2, actionFlag: 0x12, axis: 3, duration: 20, magnitude: 90, lockLevel },
  ] as DocComponent[]);
};

describe('lock levels outside the four packed bits', () => {
  for (const target of [dfuTarget, bunnyfallTarget]) {
    it(`${target.id} clamps to 15 and reports it instead of keeping the low bits`, async () => {
      const doc = createTwoRoomCryptFixture();
      lever(doc, 20);
      const res = await target.compile(doc);
      const starts = res.files.flatMap((f) => [...text(f.bytes).matchAll(/TriggerFlag_StartingLock"?[:,\]\s]+(\d+)/g)].map((m) => Number(m[1])));
      expect(starts).toContain(0xf2);
      expect(starts).not.toContain(0x42);
      expect(res.diagnostics.filter((d) => d.nodeId === 'lever').map((d) => d.code)).toContain('ACTION_CLAMPED');
    });
  }
});
