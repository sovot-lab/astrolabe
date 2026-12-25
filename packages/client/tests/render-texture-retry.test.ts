// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetSource } from '../src/studio/assetSource.ts';
import { boxPrim, makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const REAL_WIDTH = 7;
const settle = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.unstubAllGlobals());

describe('viewport texture after a failed read', () => {
  it('asks again on the next scene build and not on a plain redraw', async () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const assets = new AssetSource();
    Object.defineProperty(assets, 'connected', { value: true });
    let readable = false;
    const read = vi.spyOn(assets, 'getTextureRgba').mockImplementation(async () =>
      readable ? { width: REAL_WIDTH, height: 1, rgba: new Uint8Array(REAL_WIDTH * 4) } : assets.getMissingCheckerboard(),
    );
    const { vp, state } = makeGlViewport(assets);
    const doc = testDoc([testNode('box', 'prim', [0, 0, 0], [boxPrim()])], 'arena2');

    vp.render(doc, null);
    await settle();
    expect(state.texWidths).toContain(assets.getMissingCheckerboard().width);
    const asked = read.mock.calls.length;
    vp.render(doc, null);
    await settle();
    expect(read.mock.calls.length).toBe(asked);

    // Still unreadable: one more request, and no new upload.
    const uploads = state.texWidths.length;
    vp.render({ ...doc }, null);
    await settle();
    expect(read.mock.calls.length).toBe(asked * 2);
    expect(state.texWidths.length).toBe(uploads);

    readable = true;
    vp.render({ ...doc }, null);
    await settle();
    expect(state.texWidths.at(-1)).toBe(REAL_WIDTH);
    const done = read.mock.calls.length;
    vp.render({ ...doc }, null);
    await settle();
    expect(read.mock.calls.length).toBe(done);
    vp.dispose();
  });
});
