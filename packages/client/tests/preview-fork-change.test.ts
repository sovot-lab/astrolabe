// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unregisterDynamicTargetProfile } from '@astrolabe/targets';
import { makeShell } from './support/shellHarness.ts';

afterEach(() => {
  unregisterDynamicTargetProfile('iron');
  localStorage.clear();
});

describe('live preview follows the linked fork', () => {
  it('refreshes the live preview when the current fork changes or is removed', async () => {
    const shell = await makeShell();
    const reg = { id: 'iron', name: 'Iron', shortLabel: 'Iron', baseRuntime: 'dfu' as const, source: 'manifest' as const };
    const forks = shell.assets.forks;
    await forks.addCustomFork(reg);
    shell.setTarget('iron');
    await vi.waitFor(() => expect(shell.compileResult?.label).toBe('Iron'));
    await forks.addCustomFork({ ...reg, name: 'Iron Two' });
    await vi.waitFor(() => expect(shell.compileResult?.label).toBe('Iron Two'));
    await forks.removeFork('iron');
    await vi.waitFor(() => expect(shell.compileResult?.label).not.toBe('Iron Two'));
  });
});
