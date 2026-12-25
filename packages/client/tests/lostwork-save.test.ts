// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4, sha256Hex } from '@astrolabe/core';
import { DESKTOP_BRIDGE_NAME } from '../src/platform/types.ts';
import { AutosaveManager, type StorageLike } from '../src/studio/app/autosave.ts';
import type { BlobBackend } from '../src/studio/app/autosaveBlobs.ts';
import { click, firstNodeId, makeShell, slotNames } from './support/shellHarness.ts';

function installDesktop() {
  const flags: boolean[] = [];
  let finish: ((saved: unknown) => void) | null = null;
  (window as unknown as Record<string, unknown>)[DESKTOP_BRIDGE_NAME] = {
    kind: 'desktop',
    saveFile: () => new Promise((resolve) => { finish = resolve; }),
    setUnsaved: async (flag: boolean) => void flags.push(flag),
    readSettings: async () => ({}),
    writeSettings: async () => {},
  };
  return {
    flags,
    waiting: () => vi.waitFor(() => expect(finish).not.toBeNull()),
    saved: () => finish!({ name: 'x.astrolabe', path: '/x' }),
  };
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>)[DESKTOP_BRIDGE_NAME];
});

describe('app-3 edits made during a save stay unsaved', () => {
  it('keeps their autosave and still asks before New', async () => {
    const desktop = installDesktop();
    const shell = await makeShell();
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'In the file' });
    const saving = shell.triggerExport('astrolabe');
    await desktop.waiting();
    shell.store.updateNode(id, { name: 'Edited during save' });
    window.dispatchEvent(new Event('pagehide'));
    desktop.saved();
    await saving;
    expect(slotNames()).toContain('Edited during save');
    expect(desktop.flags.at(-1)).toBe(true);
    click('new-blank-dungeon-btn');
    expect(document.querySelector('.ask-dialog-overlay')).not.toBeNull();
  });

  it('marks the project clean when nothing changed meanwhile', async () => {
    const desktop = installDesktop();
    const shell = await makeShell();
    shell.store.updateNode(firstNodeId(shell), { name: 'In the file' });
    window.dispatchEvent(new Event('pagehide'));
    const saving = shell.triggerExport('astrolabe');
    await desktop.waiting();
    desktop.saved();
    await saving;
    expect(slotNames()).toBeNull();
    expect(desktop.flags.at(-1)).toBe(false);
  });
});

describe('desktop-7 the page reports unsaved work to the desktop shell', () => {
  it('reports clean at start, dirty after an edit, and clean after New', async () => {
    const desktop = installDesktop();
    const shell = await makeShell();
    expect(desktop.flags).toEqual([false]);
    shell.store.updateNode(firstNodeId(shell), { name: 'Work' });
    expect(desktop.flags.at(-1)).toBe(true);
    click('new-blank-dungeon-btn');
    click('ask-dialog-discard');
    await vi.waitFor(() => expect(desktop.flags.at(-1)).toBe(false));
  });
});

describe('app-6 the autosave JSON never refers to blobs that were not stored', () => {
  it('writes the slot only after its blobs are stored', async () => {
    const data = new Map<string, string>();
    const storage: StorageLike = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
    let release: () => void = () => {};
    const backend: BlobBackend = {
      save: () => new Promise<void>((resolve) => { release = resolve; }),
      load: async () => null,
      clear: async () => {},
    };
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    const bytes = new TextEncoder().encode('heightmap');
    const hash = await sha256Hex(bytes);
    project.assets[hash] = { hash, kind: 'binary', byteLength: bytes.byteLength, label: 'h' };
    const autosave = new AutosaveManager(storage, 'k', 10, undefined, undefined, backend);
    expect(autosave.flushSave(project, () => bytes)).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(data.has('k')).toBe(false);
    release();
    await autosave.settled();
    expect(data.has('k')).toBe(true);
  });
});
