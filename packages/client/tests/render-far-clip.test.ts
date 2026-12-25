// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { defaultStageAtmosphere, type StageEnvironment } from '@astrolabe/core';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const env = (): StageEnvironment => ({ ground: { mode: 'grid' }, liquids: [], ambientZones: [], roads: [], atmosphere: defaultStageAtmosphere('dungeon') }) as unknown as StageEnvironment;

describe('dungeon far plane', () => {
  it('keeps the framed distance through live environment edits, and resets it for a new stage', () => {
    const doc = testDoc([testNode('a', 'prim', [0, 0, 0], [boxPrim()]), testNode('b', 'prim', [400, 0, 0], [boxPrim()])]);
    const { vp } = makeGlViewport();
    vp.applyStageEnvironment('dungeon', env(), 's1');
    vp.frameDocument(doc);
    const framed = vp.farClipM;
    expect(framed).toBeGreaterThan(640);
    vp.applyStageEnvironment('dungeon', env(), 's1');
    expect(vp.farClipM).toBe(framed);
    vp.applyStageEnvironment('dungeon', env(), 's2');
    expect(vp.farClipM).toBe(640);
    vp.dispose();
  });
});
