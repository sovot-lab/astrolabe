import { describe, expect, it } from 'vitest';
import { CLASSIC_FLAT_PROPS } from '../src/studio/assetCatalog.ts';

// Records checked by eye against the sprites in TEXTURE.206, TEXTURE.210, and TEXTURE.216.
describe('library sprite labels', () => {
  it('name what each classic record shows', () => {
    const records = Object.fromEntries(CLASSIC_FLAT_PROPS.map((p) => [p.label, `${p.archive}.${p.record}`]));
    expect(records).toMatchObject({
      Campfire: '210.1',
      Candle: '210.3',
      'Tall Candelabra': '210.5',
      'Skull Torch': '210.6',
      'Treasure Coffer': '216.46',
      'Scatter of Bones': '206.8',
    });
  });
});
