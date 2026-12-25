import { describe, expect, it } from 'vitest';
import type { ActionLinkComponent } from '@astrolabe/core';
import { computeActionDurationSec, computeActionTargetOffset } from '../src/index.ts';

// Expected values follow DaggerfallAction.Duration and RDBLayout.AddAction in the game.
const link = (patch: Partial<ActionLinkComponent>): ActionLinkComponent =>
  ({ kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis: 4, duration: 100, magnitude: 400, ...patch });

describe('action travel and duration', () => {
  it('moves a translation the full magnitude over duration / 20 seconds', () => {
    expect(computeActionTargetOffset(link({}))).toEqual([0, 10, 0]);
    expect(computeActionDurationSec(link({}))).toBe(5);
    expect(computeActionTargetOffset(link({ magnitude: 4 }))).toEqual([0, 0.1, 0]);
    expect(computeActionTargetOffset(link({ magnitude: 0 }))).toEqual([0, 0, 0]);
    expect(computeActionDurationSec(link({ duration: 600 }))).toBe(30);
  });

  it('takes the travel of a fixed-direction slide from its raw axis and ignores magnitude and duration', () => {
    const slide = (actionFlag: number) => link({ actionFlag, axis: 10, magnitude: 400, duration: 7 });
    expect([2, 3, 4, 5, 6, 7].map((f) => computeActionTargetOffset(slide(f)).map((v) => v + 0))).toEqual([
      [-2, 0, 0], [2, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, -2], [0, 0, 2],
    ]);
    expect(computeActionDurationSec(slide(4))).toBe(2.5);
  });
});
