import { describe, expect, it } from 'vitest';
import { resolveBadgePlacement } from '../src/studio/render/hudPrimitives.ts';

describe('badges for anchors outside the view', () => {
  const place = (x: number, y: number) => resolveBadgePlacement(x, y, 40, 20, 1280, 720, []);

  it('hides a badge whose anchor is far outside the view', () => {
    for (const [x, y] of [[-3523, 300], [5200, 300], [600, -900], [600, 4000]] as const) expect(place(x, y), `${x},${y}`).toBeNull();
  });

  it('still nudges a badge inside for an anchor at the edge', () => {
    expect(place(-10, 300)).toEqual({ x: 28, y: 300 });
    expect(place(1290, 300)).toEqual({ x: 1252, y: 300 });
    expect(place(600, 725)).toEqual({ x: 600, y: 702 });
  });
});
