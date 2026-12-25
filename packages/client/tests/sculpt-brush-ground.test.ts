// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { makeShell } from './support/shellHarness.ts';

beforeEach(() => localStorage.clear());

it('puts the sculpt brush away when the ground is no longer sculptable land', async () => {
  const shell = await makeShell();
  shell.updateStageEnvironment({ groundMode: 'land' });
  shell.setSculptBrush({ active: true, mode: 'raise', radiusM: 4, strength: 0.5, targetHeight: 0 });
  shell.updateStageEnvironment({ timeOfDayHours: 9 });
  expect(shell.getSculptBrush().active).toBe(true);
  shell.updateStageEnvironment({ groundMode: 'grid' });
  expect(shell.getSculptBrush().active).toBe(false);
  expect(shell.renderer.sculptBrush).toBeFalsy();
});
