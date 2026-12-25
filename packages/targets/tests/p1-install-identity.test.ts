import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ClassicBsa, createBlankDungeonDocument, createDocumentFromClassicDungeon, type AstrolabeDocument, type DocComponent } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { BLOCKS_BSA_PATH, HAS_BLOCKS_BSA } from './localFixtures.ts';
import { addNode, blockFiles, json } from './p1ExportHelper.ts';

function custom(id: string, title: string): AstrolabeDocument {
  const doc = createBlankDungeonDocument({ title });
  doc.id = id;
  addNode(doc, 'r0', [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' } as DocComponent], [0, 0, 0], null);
  return doc;
}

describe('two exports installed side by side', () => {
  it('gives each DFU project its own block names, the same on every export', async () => {
    const one = blockFiles(await dfuTarget.compile(custom('a', 'Crypt One')));
    const two = blockFiles(await dfuTarget.compile(custom('b', 'Crypt Two')));
    expect(one).toHaveLength(1);
    expect(one).not.toEqual(two);
    expect(blockFiles(await dfuTarget.compile(custom('a', 'Crypt One')))).toEqual(one);
    expect(one[0]).toMatch(/^WorldData\/NDFU[0-9A-F]{6}0001\.RDB\.json$/);
  });

  it('gives two dungeons with default settings different DFU map ids', async () => {
    const id = async (doc: AstrolabeDocument) => json(await dfuTarget.compile(doc), /locationnew/).MapTableData.MapId;
    expect(await id(custom('a', 'Crypt One'))).not.toBe(await id(custom('b', 'Crypt Two')));
  });

  it('keeps an authored DFU dungeon number', async () => {
    const doc = custom('a', 'Crypt One');
    doc.stage.dungeonNumber = 5;
    expect(json(await dfuTarget.compile(doc), /locationnew/).MapTableData.MapId >>> 20).toBe(1905);
  });

  it.skipIf(!HAS_BLOCKS_BSA)('renames an imported classic dungeon and forks its blocks under its own names', async () => {
    const bsa = ClassicBsa.fromBytes(new Uint8Array(readFileSync(BLOCKS_BSA_PATH)));
    const doc = createDocumentFromClassicDungeon(bsa, { name: "Privateer's Hold", regionIndex: 17, locationIndex: 179 }, [{ x: 0, z: 0, blockName: 'N0000004.RDB', isStartingBlock: true }]);
    addNode(doc, 'lamp', [{ kind: 'light', radius: 4 } as DocComponent], [4, 0, 4], doc.rootOrder[0]!);
    for (const target of [dfuTarget, bunnyfallTarget]) {
      const res = await target.compile(doc, { blocksBsa: bsa });
      expect(blockFiles(res)[0], target.id).toMatch(/AST[0-9A-F]{6}00001\.RDB/);
    }
    const res = await dfuTarget.compile(doc, { blocksBsa: bsa });
    const loc = json(res, /locationnew/);
    expect(loc.Name).not.toBe("Privateer's Hold");
    expect(loc.Name).toContain("Privateer's Hold");
    expect(res.diagnostics.map((d) => d.code)).toContain('DFU_CLASSIC_NAME_SUFFIXED');
  });
});
