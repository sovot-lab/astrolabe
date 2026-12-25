import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';

describe('floor level bookmarks', () => {
  it('do not count the tops of ceilings as a level', () => {
    const doc = createTwoRoomCryptFixture();
    const levels = SpatialWorld.fromDocument(doc).computeFloorBookmarks(doc);
    expect(levels).toHaveLength(1);
    expect(levels[0]!.floorY).toBeCloseTo(0, 1);
  });
});
