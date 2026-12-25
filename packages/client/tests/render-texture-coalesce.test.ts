// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

function rig() {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames[id - 1] = () => {}; });
  const assets = new AssetSource();
  Object.defineProperty(assets, 'connected', { get: () => true });
  assets.getTextureRgba = async () => ({ width: 4, height: 4, rgba: new Uint8Array(64), worldWidthM: 1, worldHeightM: 2 });
  const { vp } = makeGlViewport(assets);
  const nodes = Array.from({ length: 30 }, (_, i) =>
    testNode(`f${i}`, 'flat', [i, 0, 0], [{ kind: 'flat', textureArchive: 504, textureRecord: i }]));
  const doc = testDoc(nodes, 'arena2');
  const run = () => frames.splice(0).forEach((f) => f(0));
  return { vp, doc, frames, run };
}

afterEach(() => vi.unstubAllGlobals());

describe('texture loading', () => {
  it('draws once per frame however many textures arrive', async () => {
    const { vp, doc, run } = rig();
    vp.render(doc, null);
    const render = vi.spyOn(vp, 'render');
    await settle();
    expect(render).not.toHaveBeenCalled();
    run();
    expect(render).toHaveBeenCalledTimes(1);
    vp.dispose();
  });

  it('does not draw after the viewport is disposed', async () => {
    const { vp, doc, run } = rig();
    vp.render(doc, null);
    const render = vi.spyOn(vp, 'render');
    await settle();
    vp.dispose();
    run();
    expect(render).not.toHaveBeenCalled();
  });
});
