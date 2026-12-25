import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ClassicBsa, createBlankDungeonDocument, createDocumentFromClassicBlock, type AstrolabeDocument, type DocComponent } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { BLOCKS_BSA_PATH, HAS_BLOCKS_BSA } from './localFixtures.ts';
import { addNode, blockFiles, json } from './p1ExportHelper.ts';

const cell = (x: number, extra: object) => ({ kind: 'gridCell', x, z: 0, isStartingBlock: x === 0, blockName: `NBF0000${x + 1}.RDB`, ...extra }) as DocComponent;

function flooded(): AstrolabeDocument {
  const doc = createBlankDungeonDocument({ title: 'Wet' });
  addNode(doc, 'r0', [cell(0, { waterLevel: -80, castleBlock: true })], [0, 0, 0], null);
  addNode(doc, 'r1', [cell(1, { waterLevel: -80, castleBlock: true })], [51.2, 0, 0], null);
  addNode(doc, 'sp', [{ kind: 'spawn' } as DocComponent], [10, 0, 10], 'r0');
  return doc;
}

const startMarkers = (block: any) =>
  block.RdbBlock.ObjectRootList.flatMap((r: any) => r.RdbObjects ?? [])
    .map((o: any) => o.Resources?.FlatResource)
    .filter((f: any) => f?.TextureArchive === 199 && f.TextureRecord === 10);

describe('cell water level and castle flag', () => {
  for (const target of [dfuTarget, bunnyfallTarget]) {
    it(`${target.id} writes them to the first start marker of every custom cell`, async () => {
      const res = await target.compile(flooded());
      const names: string[] = json(res, /locationnew/).Dungeon.Blocks.map((b: any) => b.BlockName);
      for (const name of names) {
        const [first] = startMarkers(json(res, `WorldData/${name}.json`));
        expect(first, name).toMatchObject({ SoundIndex: 10, Magnitude: 1 });
      }
    });

    it.skipIf(!HAS_BLOCKS_BSA)(`${target.id} forks an imported block only when the flags change`, async () => {
      const bsa = ClassicBsa.fromBytes(new Uint8Array(readFileSync(BLOCKS_BSA_PATH)));
      const doc = createDocumentFromClassicBlock(bsa, 'N0000004.RDB');
      expect(blockFiles(await target.compile(doc, { blocksBsa: bsa }))).toEqual([]);
      const gc = doc.nodes[doc.rootOrder[0]!]!.components.find((c) => c.kind === 'gridCell')!;
      if (gc.kind === 'gridCell') gc.waterLevel = -80;
      expect(blockFiles(await target.compile(doc, { blocksBsa: bsa }))).toHaveLength(1);
    });
  }
});
