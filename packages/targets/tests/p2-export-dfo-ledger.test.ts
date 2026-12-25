import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { dfoTarget } from '@astrolabe/targets';
import { addNode } from './p1ExportHelper.ts';

describe('DFO ledger', () => {
  it('does not claim that door sockets or groups are written to a file', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'empty-group', []);
    const res = await dfoTarget.compile(doc);
    const rows = res.ledger.filter((e) => e.componentKind === 'doorSocket' || e.componentKind === 'node-empty');
    expect(rows.map((e) => e.componentKind)).toContain('doorSocket');
    expect(rows.map((e) => e.componentKind)).toContain('node-empty');
    for (const row of rows) {
      expect(row.disposition).toBe('adapted');
      expect(row.outputPaths).toEqual([]);
      expect(row.reason).toContain('not written');
    }
    expect(dfoTarget.capabilityMatrix.doorSocket).toBe('adapted');
    expect(res.summary.zeroSilentDrops).toBe(true);
  });
});
