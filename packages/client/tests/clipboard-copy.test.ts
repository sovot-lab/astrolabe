// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { click, makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const useClipboard = (writeText: (text: string) => Promise<void>): void => {
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
};

async function copyWith(button: 'artifact' | 'agent-url-copy' | 'agent-copy-mcp-btn', writeText: (text: string) => Promise<void>): Promise<string[]> {
  useClipboard(writeText);
  const shell: AstrolabeV2Shell = await makeShell();
  const toast = vi.spyOn(shell, 'showToast');
  if (button === 'artifact') {
    await vi.waitFor(() => expect(shell.compileResult?.files.length).toBeGreaterThan(0));
    shell.artifactPreviewPath = shell.compileResult!.files.find((f) => f.mime.includes('json'))!.path;
    shell.syncUi();
    click('artifact-copy-btn');
  } else {
    shell.agentPanelOpen = true;
    shell.syncUi();
    click(button);
  }
  await vi.waitFor(() => expect(toast).toHaveBeenCalled());
  return toast.mock.calls.map((c) => c[0]);
}

describe('Copy buttons', () => {
  for (const button of ['artifact', 'agent-url-copy', 'agent-copy-mcp-btn'] as const) {
    it(`${button} reports a refused clipboard instead of a copy`, async () => {
      const said = await copyWith(button, () => Promise.reject(new Error('NotAllowedError')));
      expect(said.join()).toMatch(/Could not copy/);
      expect(said.join()).not.toMatch(/copied|Copied/);
    });

    it(`${button} says so once the text is on the clipboard`, async () => {
      const write = vi.fn(() => Promise.resolve());
      expect((await copyWith(button, write)).join()).toMatch(/copied/i);
      expect(write).toHaveBeenCalledTimes(1);
    });
  }
});
