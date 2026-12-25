import { describe, expect, it } from 'vitest';
import { classicEnemyTextureArchive, classicLootTexture } from '../src/studio/assetCatalog.ts';

describe('marker sprites', () => {
  it('draws class enemies with the male textures of EnemyBasics', () => {
    const want = [486, 476, 490, 478, 486, 490, 484, 484, 480, 484, 484, 480, 488, 482, 482, 488, 488, 488, 399];
    expect(want.map((_, i) => classicEnemyTextureArchive(128 + i))).toEqual(want.map((archive) => ({ archive, record: 0 })));
  });

  it('draws potion, weapon, and armor loot as visible treasure records', () => {
    expect(['potion', 'weapon', 'armor'].map((t) => classicLootTexture(t).record)).toEqual([34, 29, 36]);
  });
});
