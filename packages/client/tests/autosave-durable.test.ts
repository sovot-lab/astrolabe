// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4 } from '@astrolabe/core';
import { AutosaveManager } from '../src/studio/app/autosave.ts';
import { indexedDbBlobBackend } from '../src/studio/app/autosaveBlobs.ts';
import { DESKTOP_BRIDGE_NAME } from '../src/platform/types.ts';
import { firstNodeId, LIVE_KEY, makeShell, slotNames } from './support/shellHarness.ts';

const page = window as unknown as Record<string, unknown>;

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete page[DESKTOP_BRIDGE_NAME];
});

describe('autosave reaches the disk', () => {
  it('asks the desktop shell to flush once the slot holds the edit', async () => {
    const shell = await makeShell();
    vi.useFakeTimers();
    const seen: string[][] = [];
    page[DESKTOP_BRIDGE_NAME] = { kind: 'desktop', flushStorage: async () => void seen.push(slotNames() ?? []), setUnsaved: async () => undefined };
    shell.store.updateNode(firstNodeId(shell), { name: 'Typed' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('Typed');
  });

  it('does not ask when the slot could not be written', () => {
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); }, removeItem: () => undefined };
    const m = new AutosaveManager(full, LIVE_KEY, 0, undefined, undefined, null);
    m.onStored = vi.fn();
    m.flushSave(migrateDocumentToV4(createTwoRoomCryptFixture()));
    expect(m.lastError).toContain('QuotaExceededError');
    expect(m.onStored).not.toHaveBeenCalled();
  });
});

describe('autosave blobs', () => {
  /** An IndexedDB stand-in whose write request succeeds before its transaction ends. */
  function stubIndexedDb() {
    const tx: { oncomplete?: () => void; onabort?: () => void; error: Error | null } = { error: null };
    const durability: unknown[] = [];
    const succeed = <T>(result: T) => {
      const req: { result: T; onsuccess?: () => void } = { result };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    };
    const store = { put: () => succeed('key'), delete: () => succeed(undefined), get: () => succeed(undefined) };
    const db = {
      transaction: (_store: string, _mode: string, options?: { durability?: string }) => {
        durability.push(options?.durability);
        return Object.assign(tx, { objectStore: () => store });
      },
      close: () => undefined,
    };
    vi.stubGlobal('indexedDB', { open: () => succeed(db) });
    return { tx, durability };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('count as stored only after the transaction commits to disk', async () => {
    const { tx, durability } = stubIndexedDb();
    let stored = false;
    const save = indexedDbBlobBackend()!.save('k', { a: new Uint8Array([1]) }).then(() => { stored = true; });
    await settle();
    expect(stored).toBe(false);
    expect(durability).toEqual(['strict']);
    tx.oncomplete!();
    await save;
    expect(stored).toBe(true);
  });

  it('report a write whose transaction aborts', async () => {
    const { tx } = stubIndexedDb();
    const save = indexedDbBlobBackend()!.save('k', { a: new Uint8Array([1]) });
    const outcome = expect(save).rejects.toThrow('QuotaExceededError');
    await settle();
    tx.error = new Error('QuotaExceededError');
    tx.onabort?.();
    await outcome;
  });
});
