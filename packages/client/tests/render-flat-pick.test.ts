// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeGlViewport, testDoc, testNode } from './support/fakeGl.ts';

/** An asset source that reports ARENA2 as connected and serves one sprite size for every texture. */
function sizedAssets(worldWidthM: number, worldHeightM: number): AssetSource {
  const assets = new AssetSource();
  Object.defineProperty(assets, 'connected', { get: () => true });
  assets.getTextureRgba = async () => ({ width: 4, height: 4, rgba: new Uint8Array(64), worldWidthM, worldHeightM });
  return assets;
}

const flat = () => testNode('tree', 'flat', [0, 0, 0], [{ kind: 'flat', textureArchive: 504, textureRecord: 13 }]);
const hit = (vp: ReturnType<typeof makeGlViewport>['vp'], x: number, y: number) =>
  vp.spatialWorld.raycast([x, y, -10], [0, 0, 1], { includeBillboards: true })?.nodeId ?? null;
const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('flat pick area', () => {
  it('matches the drawn size once the sprite has loaded', async () => {
    const { vp } = makeGlViewport(sizedAssets(3.85, 6));
    const doc = testDoc([flat()], 'arena2');
    vp.render(doc, null);
    await settle();
    vp.render(doc, null);
    expect(hit(vp, 0, 3.5)).toBe('tree');
    expect(hit(vp, 1.7, 1)).toBe('tree');
    expect(hit(vp, 2.1, 1)).toBeNull();
    expect(hit(vp, 0, 6.2)).toBeNull();
    vp.dispose();
  });

  it('shrinks to a small sprite', async () => {
    const { vp } = makeGlViewport(sizedAssets(0.3, 0.4));
    const doc = testDoc([flat()], 'arena2');
    vp.render(doc, null);
    await settle();
    vp.render(doc, null);
    expect(hit(vp, 0, 0.2)).toBe('tree');
    expect(hit(vp, 0, 1)).toBeNull();
    vp.dispose();
  });
});
