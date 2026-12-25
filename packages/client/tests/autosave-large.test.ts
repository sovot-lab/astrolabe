// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4, type AstrolabeProjectV4 } from '@astrolabe/core';
import { AutosaveManager, type StorageLike } from '../src/studio/app/autosave.ts';
import type { BlobBackend } from '../src/studio/app/autosaveBlobs.ts';
import { LIVE_KEY, makeShell } from './support/shellHarness.ts';

const memory = vi.hoisted(() => {
  const records = new Map<string, Record<string, Uint8Array>>();
  return {
    records,
    backend: {
      save: async (k: string, v: Record<string, Uint8Array>) => void records.set(k, { ...v }),
      load: async (k: string) => records.get(k) ?? null,
      clear: async (k: string) => void records.delete(k),
    },
  };
});
vi.mock('../src/studio/app/autosaveBlobs.ts', () => ({ indexedDbBlobBackend: () => memory.backend }));

beforeEach(() => {
  localStorage.clear();
  memory.records.clear();
});
afterEach(() => vi.restoreAllMocks());

const QUOTA = 100_000;
/** A project whose JSON is far over the fake quota below. */
function large(title: string): AstrolabeProjectV4 {
  const project = migrateDocumentToV4(createTwoRoomCryptFixture());
  return { ...project, title, description: 'x'.repeat(2 * QUOTA) };
}
const small = (title: string): AstrolabeProjectV4 => ({ ...migrateDocumentToV4(createTwoRoomCryptFixture()), title });

function quotaStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => {
      if (v.length > QUOTA) throw new Error('QuotaExceededError');
      map.set(k, v);
    },
  };
}
const manager = (storage: StorageLike, backend: BlobBackend = memory.backend) => new AutosaveManager(storage, 'k', 0, undefined, undefined, backend);
const projectEntries = () => [...memory.records.values()].flatMap((r) => Object.keys(r).filter((k) => k.startsWith('project:')));

describe('a project too large for browser storage', () => {
  it('is autosaved to blob storage and recovered by the next session', async () => {
    const storage = quotaStorage();
    const first = manager(storage);
    first.flushSave(large('Big'));
    await first.settled();
    expect(first.lastError).toBeNull();

    const second = manager(storage);
    const offer = second.takePreviousSession()!;
    expect(offer.title).toBe('Big');
    expect((await second.loadRecoveryProject(offer)).description).toHaveLength(2 * QUOTA);
  });

  it('keeps only the newest copy, and drops it once the project fits again', async () => {
    const m = manager(quotaStorage());
    for (const title of ['One', 'Two']) {
      m.flushSave(large(title));
      await m.settled();
      expect(projectEntries()).toHaveLength(1);
    }
    m.flushSave(small('Fits'));
    await m.settled();
    expect(projectEntries()).toEqual([]);
    expect(m.readRecovery()?.title).toBe('Fits');
  });

  it('keeps the previous copy when the page closes before blob storage finishes', async () => {
    const storage = quotaStorage();
    const m = manager(storage);
    m.flushSave(large('Stored'));
    await m.settled();
    const before = storage.map.get('k');

    const stuck: BlobBackend = { ...memory.backend, save: () => new Promise<void>(() => {}) };
    const closing = manager(storage, stuck);
    closing.flushSave(large('Unfinished'));
    await Promise.resolve();
    expect(storage.map.get('k')).toBe(before);
  });

  it('restores through the studio', async () => {
    const real = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (v.length > QUOTA) throw new Error('QuotaExceededError');
      real(k, v);
    });
    const earlier = new AutosaveManager(localStorage, LIVE_KEY, 0);
    earlier.flushSave(large('Big Crypt'));
    await earlier.settled();

    const shell = await makeShell();
    expect(shell.recoverySnapshot?.title).toBe('Big Crypt');
    await (shell as unknown as { documents: { recoverAutosave(): Promise<void> } }).documents.recoverAutosave();
    expect(shell.store.snapshot.title).toBe('Big Crypt');
    expect(shell.store.snapshot.description).toHaveLength(2 * QUOTA);
  });
});
