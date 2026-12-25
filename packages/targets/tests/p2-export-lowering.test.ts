import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { addNode, objects } from './p1ExportHelper.ts';

describe('shared RDB lowering', () => {
  it('keeps the two unnamed light fields on both block targets', async () => {
    for (const target of [dfuTarget, bunnyfallTarget]) {
      const doc = createBlankDungeonDocument({ title: 'Lamp' });
      addNode(doc, 'lamp', [{ kind: 'light', radius: 8, unknown1: 71, unknown2: 93 }]);
      const lights = objects(await target.compile(doc)).map((o) => o.Resources.LightResource).filter((l) => l?.Unknown1 === 71);
      expect(lights.map((l) => l.Unknown2)).toEqual([93]);
    }
  });
});
