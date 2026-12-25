import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, readStoredArchiveZip, writeStoredArchiveZip, type AstrolabeDocument } from '@astrolabe/core';
import { bunnyfallTarget } from '@astrolabe/targets';
import { json } from './p1ExportHelper.ts';

function withCellName(blockName: string): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  for (const node of Object.values(doc.nodes)) {
    for (const c of node.components) if (c.kind === 'gridCell') c.blockName = blockName;
  }
  return doc;
}

describe('export entry names', () => {
  it('never turns an authored block name into a path', async () => {
    for (const name of ['NBF/../../../../outside.RDB', 'NBF\\..\\outside.RDB', 'NBF/sub.RDB']) {
      const res = await bunnyfallTarget.compile(withCellName(name));
      const paths = res.files.map((f) => f.path);
      expect(paths.filter((p) => p.includes('..') || p.includes('\\') || /^WorldData\/.*\/.*\.RDB\.json$/.test(p))).toEqual([]);
      const location = json(res, /WorldData\/location/);
      for (const block of location.Dungeon.Blocks) expect(block.BlockName).toMatch(/^[A-Za-z0-9_-]+\.RDB$/);
      expect(() => readStoredArchiveZip(writeStoredArchiveZip(res.files.map((f) => ({ name: f.path, data: f.bytes }))))).not.toThrow();
    }
  });

  it('refuses to write an unsafe zip entry', () => {
    for (const name of ['a/../b.json', '/abs.json', 'a\\b.json']) {
      expect(() => writeStoredArchiveZip([{ name, data: new Uint8Array(1) }])).toThrow(/Unsafe archive path/);
    }
  });
});
