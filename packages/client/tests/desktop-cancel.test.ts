// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import type { CompiledOutputFile } from '@astrolabe/targets';
import { DocumentController } from '../src/studio/app/documentController.ts';
import { ExportController } from '../src/studio/app/exportController.ts';
import type { AutosaveManager } from '../src/studio/app/autosave.ts';
import { ForkGroundSource } from '../src/studio/forkGroundSource.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import { createPanelHost } from './support/panelHost.ts';

const stubShell = (shell: object | undefined) => void ((window as unknown as Record<string, unknown>).astrolabePlatform = shell);

afterEach(() => {
  stubShell(undefined);
  vi.restoreAllMocks();
});

function clickJsonImport() {
  const { host } = createPanelHost();
  host.libraryOpen = true;
  host.libraryTab = 'blocks';
  const panel = document.createElement('div');
  document.body.replaceChildren(panel);
  renderLibraryPanel(host, panel);
  const chooser = vi.spyOn(panel.querySelector('.worlddata-import-row input') as HTMLInputElement, 'click');
  (panel.querySelector('#import-rdb-json-new-btn') as HTMLButtonElement).click();
  return chooser;
}

async function exportOnce() {
  const toasts: string[] = [];
  const files: CompiledOutputFile[] = [{ path: 'a.json', bytes: new Uint8Array([1]), mime: 'application/json' }];
  const ctrl = new ExportController(
    { applyCompileResult() {}, showToast: (m) => void toasts.push(m), syncUi() {} },
    async (target) => ({ target, label: target, files, diagnostics: [] }) as never,
  );
  const download = vi.spyOn(ctrl, 'downloadBlob').mockImplementation(() => {});
  await ctrl.triggerExport('target', createTwoRoomCryptFixture(), 'dfu', {}, null, {} as AutosaveManager, () => {});
  return { toasts, download };
}

describe('cancel in a desktop dialog', () => {
  it('ends a JSON import without a second chooser', async () => {
    const openFile = vi.fn(async () => null);
    stubShell({ kind: 'desktop', openFile });
    const chooser = clickJsonImport();
    await vi.waitFor(() => expect(openFile).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(chooser).not.toHaveBeenCalled();
  });

  it('ends a folder export without a ZIP dialog', async () => {
    const saveFile = vi.fn(async () => null);
    stubShell({ kind: 'desktop', openFolder: async () => null, saveFile });
    const { toasts, download } = await exportOnce();
    expect(saveFile).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
  });

  it('ends a fork folder link without an error toast when cancelled, and warns on an invalid folder', async () => {
    const openFolder = vi.fn(async () => null);
    stubShell({ kind: 'desktop', openFolder });
    const ground = new ForkGroundSource();
    expect(await ground.connectInteractive('dfu')).toBeNull();

    const toasts: string[] = [];
    const dc = new DocumentController({
      assets: { forkGround: ground },
      showToast: (m: string) => void toasts.push(m),
      renderer: { invalidateScene() {}, render() {} },
      store: { activeDoc: createTwoRoomCryptFixture() },
      syncUi() {},
    } as never);
    expect(await dc.connectForkFolder('dfu')).toBe(false);
    expect(toasts).toEqual([]);

    vi.spyOn(ground, 'connectInteractive').mockResolvedValueOnce(false);
    expect(await dc.connectForkFolder('dfu')).toBe(false);
    expect(toasts).toEqual(['Could not link DFU folder (check directory contents)']);
  });
});

describe('without a desktop shell', () => {
  it('uses the page file chooser and a ZIP download', async () => {
    const chooser = clickJsonImport();
    await vi.waitFor(() => expect(chooser).toHaveBeenCalled());
    const { download } = await exportOnce();
    expect(download).toHaveBeenCalledWith(expect.stringMatching(/-dfu\.zip$/), expect.any(Uint8Array));
  });
});
