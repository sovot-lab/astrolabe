import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { createDocumentFromWorldDataJson } from '@astrolabe/spatial';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { addNode } from './p1ExportHelper.ts';

describe('light color on classic block targets', () => {
  it('is reported as lost when it is not the default', async () => {
    for (const target of [dfuTarget, bunnyfallTarget]) {
      const doc = createTwoRoomCryptFixture();
      addNode(doc, 'red', [{ kind: 'light', radius: 8, color: '#ff0000' }]);
      addNode(doc, 'unset', [{ kind: 'light', radius: 8 }]);
      addNode(doc, 'picker', [{ kind: 'light', radius: 8, color: '#FFC770' }]);
      const res = await target.compile(doc);
      const row = (id: string) => res.ledger.find((e) => e.nodeId === id)!;
      const notes = (id: string) => res.diagnostics.filter((d) => d.nodeId === id).map((d) => `${d.severity}:${d.code}`);
      expect(row('red').disposition).toBe('adapted');
      expect(row('red').reason).toContain('#ff0000');
      expect(notes('red')).toEqual(['info:LIGHT_COLOR_DROPPED']);
      for (const id of ['unset', 'picker']) {
        expect(row(id).disposition).toBe('native');
        expect(notes(id)).toEqual([]);
      }
    }
  });

  it('is reported on a light imported from a classic block', async () => {
    const json = { Name: 'N0000004.RDB', RdbBlock: { ModelReferenceList: [], ObjectRootList: [{ RdbObjects: [{ Position: 1, Index: 0, XPos: 400, YPos: -80, ZPos: 400, Type: 'Light', Resources: { LightResource: { Unknown1: 0, Unknown2: 0, Radius: 200 } } }] }] } };
    for (const target of [dfuTarget, bunnyfallTarget]) {
      const { doc } = createDocumentFromWorldDataJson(json, 'N0000004.RDB.json');
      const node = Object.values(doc.nodes).find((n) => n.components.some((c) => c.kind === 'light'))!;
      for (const c of node.components) if (c.kind === 'light') c.color = '#ff0000';
      const res = await target.compile(doc);
      const row = res.ledger.find((e) => e.nodeId === node.id && e.componentKind === 'light')!;
      expect(row.disposition).toBe('adapted');
      expect(row.reason).toContain('#ff0000');
      expect(res.diagnostics.filter((d) => d.nodeId === node.id).map((d) => d.code)).toEqual(['LIGHT_COLOR_DROPPED']);
    }
  });
});
