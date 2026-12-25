// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4, packAstrolabeProjectV4 } from '@astrolabe/core';
import type { DocumentController } from '../src/studio/app/documentController.ts';
import { studio } from './support/documentStudio.ts';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('Open in the browser build', () => {
  /** Clicks Open and answers the file input the way a browser does. */
  async function open(docs: DocumentController, file: File | null): Promise<void> {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (this: HTMLInputElement) {
      Object.defineProperty(this, 'files', { value: file ? [file] : [] });
      this.dispatchEvent(new Event(file ? 'change' : 'cancel'));
    });
    await docs.handleOpenAstrolabe();
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
  }

  it('opens the chosen file, the same file twice, and asks about unsaved work', async () => {
    const { host, docs, toasts } = studio();
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    const file = new File([new Uint8Array(await packAstrolabeProjectV4(project))], 'crypt.astrolabe');
    await open(docs, file);
    await open(docs, file);
    expect(toasts).toEqual(['Opened crypt.astrolabe', 'Opened crypt.astrolabe']);
    expect(document.querySelectorAll('input[type=file]')).toHaveLength(0);
    host.autosave.markUnsaved();
    const before = host.store.snapshot;
    const pending = open(docs, file);
    await vi.waitFor(() => { if (!document.getElementById('ask-dialog-cancel')) throw new Error('no question yet'); });
    document.getElementById('ask-dialog-cancel')!.click();
    await pending;
    expect(host.store.snapshot).toBe(before);
    expect(toasts).toHaveLength(2);
  });

  it('does nothing when the picker is cancelled', async () => {
    const { docs, toasts } = studio();
    await open(docs, null);
    expect(toasts).toEqual([]);
    expect(document.querySelectorAll('input[type=file]')).toHaveLength(0);
  });
});
