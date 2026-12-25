import { describe, expect, it } from 'vitest';
import { describeClassicAction, isClassicRotateAction } from '../src/index.ts';

describe('classic action rules', () => {
  it('does not treat Unlock Door as a rotation', () => {
    expect(isClassicRotateAction(0x11)).toBe(false);
    expect(describeClassicAction(0, 0x11, 512)).toBe('Unlock Door');
    expect([0x08, 0x12].map(isClassicRotateAction)).toEqual([true, true]);
  });
});
