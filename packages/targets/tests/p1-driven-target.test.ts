import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type DocComponent } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { addNode, objects } from './p1ExportHelper.ts';

async function drivenAction(target: typeof dfuTarget, actionFlag: number) {
  const doc = createBlankDungeonDocument({ title: 'Driven' });
  addNode(doc, 'r0', [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' } as DocComponent], [0, 0, 0], null);
  addNode(doc, 'door', [{ kind: 'archRef', modelId: 55000, description: 'DOR' } as DocComponent], [8, 0, 4], 'r0');
  addNode(doc, 'lever', [
    { kind: 'archRef', modelId: 61027, description: 'LEV' },
    { kind: 'actionLink', triggerFlag: 2, actionFlag, axis: 3, duration: 33, magnitude: 77, targetNodeId: 'door' },
  ] as DocComponent[], [4, 0, 4], 'r0');
  const res = await target.compile(doc);
  const door = objects(res).find((o) => o.Resources?.ModelResource?.ActionResource?.PreviousObjectOffset > 0);
  return door.Resources.ModelResource.ActionResource;
}

describe('a link target without its own action', () => {
  for (const target of [dfuTarget, bunnyfallTarget]) {
    for (const flag of [0x08, 0x10, 0x11, 0x12, 0x14]) {
      it(`${target.id} takes the driving link's settings for flag ${flag}`, async () => {
        expect(await drivenAction(target, flag)).toMatchObject({ Flags: flag, Axis: 3, Magnitude: 77, Duration: 33 });
      });
    }

    it(`${target.id} gets an inert flag from a teleport, text, or damage link`, async () => {
      for (const flag of [0x0e, 0x0b, 0x15]) expect((await drivenAction(target, flag)).Flags, `flag ${flag}`).toBe(0x1e);
    });
  }
});
