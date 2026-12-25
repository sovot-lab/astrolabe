import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, nodeFileRotation, setNodeRotation, type DocComponent } from '@astrolabe/core';
import { dfoTarget } from '@astrolabe/targets';
import { addNode } from './p1ExportHelper.ts';

describe('the fix for pitch and roll', () => {
  it('levels the object, keeps its yaw, and clears the warning', async () => {
    const doc = createBlankDungeonDocument({ title: 'Tilt' });
    const wall = addNode(doc, 'wall', [{ kind: 'archRef', modelId: 41100, description: 'WAL' } as DocComponent]);
    setNodeRotation(wall, [100, 256, 40]);
    const tilt = (await dfoTarget.compile(doc)).diagnostics.find((d) => d.code === 'DFO_SINGLE_AXIS_YAW_ONLY')!;
    const fixed = tilt.remediation!.apply(doc);
    const [x, y, z] = nodeFileRotation(fixed.nodes.wall!);
    expect([x, z].map((v) => Math.abs(Math.round(v)))).toEqual([0, 0]);
    expect(Math.round(y)).toBe(Math.round(nodeFileRotation(wall)[1]));
    expect((await dfoTarget.compile(fixed)).diagnostics.map((d) => d.code)).not.toContain('DFO_SINGLE_AXIS_YAW_ONLY');
  });
});
