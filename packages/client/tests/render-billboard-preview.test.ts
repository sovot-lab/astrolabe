// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

describe('action preview on sprite nodes', () => {
  it('moves the billboard with the preview slider and puts it back', () => {
    const doc = testDoc([
      testNode('floor', 'prim', [0, -1, 0], [boxPrim([40, 1, 40])]),
      testNode('npc', 'flat', [0, 0, 0], [
        { kind: 'flat', textureArchive: 210, textureRecord: 1 },
        { kind: 'actionLink', triggerFlag: 1, lockLevel: 0, actionFlag: 1, axis: 3, duration: 10, magnitude: 100, label: '' },
      ]),
    ]);
    const { vp, state } = makeGlViewport();
    const spriteY = () => {
      const scene = (vp as unknown as { scene: { billboardGroups: Array<{ instanceVbo: unknown; data: { items: Array<{ nodeId: string }> } }> } }).scene;
      const group = scene.billboardGroups.find((g) => g.data.items.some((i) => i.nodeId === 'npc'))!;
      return state.data.get(group.instanceVbo)![1]!;
    };
    vp.render(doc, null);
    const rest = spriteY();
    vp.actionPreview.setProgress('npc', 1);
    vp.render(doc, null);
    expect(spriteY()).toBeCloseTo(rest - 2.5, 5);
    vp.actionPreview.setProgress('npc', 0);
    vp.render(doc, null);
    expect(spriteY()).toBeCloseTo(rest, 5);
    vp.dispose();
  });
});
