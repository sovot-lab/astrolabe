import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type AstrolabeDocument, type DocComponent, type Vec3 } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { addNode, objects } from './p1ExportHelper.ts';

const cell = (x: number, start: boolean, blockName: string, extra = {}): DocComponent[] => [{ kind: 'gridCell', x, z: 0, isStartingBlock: start, blockName, ...extra } as DocComponent];
const spawn = (isStarting: boolean, tag = 'player-start'): DocComponent[] => [{ kind: 'spawn', tag, isStarting }];

function twoStarts(newAt: Vec3 = [10, 0, 10], extra = {}): AstrolabeDocument {
  const doc = createBlankDungeonDocument({ title: 'Starts' });
  doc.nodes = {};
  doc.rootOrder = [];
  doc.children = {};
  addNode(doc, 'r0', cell(0, true, 'NBF00001.RDB', extra), [0, 0, 0], null);
  addNode(doc, 'old', spawn(false), [2, 0, 2], 'r0');
  addNode(doc, 'new', spawn(true), newAt, 'r0');
  return doc;
}

const startMarkers = (res: Parameters<typeof objects>[0]) =>
  objects(res).filter((o) => o.Type === 'Flat' && o.Resources.FlatResource.TextureArchive === 199 && o.Resources.FlatResource.TextureRecord === 10);

describe('the exported player start', () => {
  for (const target of [dfuTarget, bunnyfallTarget]) {
    it(`${target.id} writes only the active Player Start as a start marker`, async () => {
      const res = await target.compile(twoStarts());
      expect(startMarkers(res).map((o) => [o.XPos, o.ZPos])).toEqual([[400, 400]]);
      const row = (id: string) => res.ledger.find((l) => l.nodeId === id && l.componentKind === 'spawn');
      expect(row('new')?.disposition).toBe('native');
      expect(row('old')?.disposition).toBe('adapted');
      expect(res.summary.zeroSilentDrops).toBe(true);
    });

    it(`${target.id} keeps the water level of the block on the active start`, async () => {
      const res = await target.compile(twoStarts([10, 0, 10], { waterLevel: -80 }));
      expect(startMarkers(res)).toHaveLength(1);
      expect(startMarkers(res)[0]).toMatchObject({ XPos: 400, Resources: { FlatResource: { SoundIndex: 10 } } });
    });

    it(`${target.id} warns when the active start is outside the starting block`, async () => {
      const doc = twoStarts();
      addNode(doc, 'r1', cell(1, false, 'NBF00002.RDB'), [51.2, 0, 0], null);
      addNode(doc, 'far', spawn(true), [60, 0, 10], 'r1');
      doc.nodes.new!.components = spawn(false);
      const res = await target.compile(doc);
      expect(res.diagnostics.find((d) => d.code === 'START_OUTSIDE_STARTING_BLOCK')).toMatchObject({ severity: 'warn', nodeId: 'far' });
      expect((await target.compile(twoStarts())).diagnostics.map((d) => d.code)).not.toContain('START_OUTSIDE_STARTING_BLOCK');
    });

    it(`${target.id} moves the imported start marker of a classic block to a newly placed start`, async () => {
      const doc = twoStarts();
      const flat = { position: 0, textureArchive: 199, textureRecord: 10, flags: 0, magnitude: 0, soundIndex: 6, factionOrMobileId: 0, nextObjectOffset: -1, action: 0 };
      doc.blockSnapshots = { 'N0000001.RDB': { source: 'json', width: 1, height: 1, modelRefs: [], roots: [{ offset: 0, objects: [{ position: 100, index: 0, x: 80, y: 0, z: 80, type: 'Flat', flat }] }] } as never };
      const pin = { kind: 'classicPin', bsaIndex: -1, blockName: 'N0000001.RDB', rootIndex: -1, objectIndex: -1, mode: 'adopt', snapshotKey: 'N0000001.RDB' } as DocComponent;
      doc.nodes.r0!.components = [...cell(0, true, 'N0000001.RDB', { waterLevel: -48 }), pin];
      const old = doc.nodes.old!;
      const { position: _p, factionOrMobileId: _f, ...shown } = flat;
      Object.assign(old, { id: 'r0-r0-o0', kind: 'spawn', components: [{ kind: 'flat', ...shown } as DocComponent, { ...pin, rootIndex: 0, objectIndex: 0, snapshotKey: undefined } as DocComponent] });
      delete doc.nodes.old;
      doc.nodes['r0-r0-o0'] = old;
      doc.children.r0 = ['r0-r0-o0', 'new'];
      const markers = startMarkers(await target.compile(doc));
      expect(markers[0]).toMatchObject({ XPos: 400, ZPos: 400, Resources: { FlatResource: { SoundIndex: 6 } } });
    });
  }
});
