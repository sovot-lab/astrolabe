import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4, type AstrolabeProjectV4 } from '@astrolabe/core';
import { AutosaveManager, type StorageLike } from '../src/studio/app/autosave.ts';

function storage(limit = Infinity) {
  const data = new Map<string, string>();
  const used = (skip: string): number => [...data].reduce((n, [k, v]) => n + (k === skip ? 0 : v.length), 0);
  const api: StorageLike = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      if (used(k) + v.length > limit) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => void data.delete(k),
  };
  return { api, data };
}
const project = (title: string): AstrolabeProjectV4 => ({ ...migrateDocumentToV4(createTwoRoomCryptFixture()), title });

/** Starts an editor session, checks what it offers, and leaves it with unsaved work. */
function session(api: StorageLike, title: string): { offered?: string; saved: boolean } {
  const m = new AutosaveManager(api, 'k', 0, undefined, undefined, null);
  const offered = m.takePreviousSession()?.title;
  return { offered, saved: m.flushSave(project(title)) };
}

describe('recovery slots nobody answers', () => {
  it('never stop the last session from being offered', () => {
    const { api, data } = storage();
    for (let i = 0; i < 80; i++) expect(session(api, `S${i}`)).toEqual({ offered: i ? `S${i - 1}` : undefined, saved: true });
    expect(data.size).toBeLessThanOrEqual(9);
  });

  it('give way, oldest first, when storage is full', () => {
    const one = JSON.stringify(project('S0')).length;
    const { api } = storage(one * 4);
    for (let i = 0; i < 12; i++) expect(session(api, `S${i}`)).toEqual({ offered: i ? `S${i - 1}` : undefined, saved: true });
  });

  it('keep the newest one when the current project alone does not fit', () => {
    const { api } = storage(JSON.stringify(project('S0')).length * 1.6);
    expect(session(api, 'S0').saved).toBe(true);
    const errors: string[] = [];
    const m = new AutosaveManager(api, 'k', 0, undefined, (e) => errors.push(e), null);
    expect(m.takePreviousSession()?.title).toBe('S0');
    expect(m.flushSave(project('S1'))).toBe(false);
    expect(errors).toHaveLength(1);
    expect(m.nextRecovery()?.title).toBe('S0');
  });
});

it('Dismiss leaves the slot alone when another tab has renumbered it', () => {
  const { api } = storage();
  session(api, 'S0');
  const m = new AutosaveManager(api, 'k', 0, undefined, undefined, null);
  const offered = m.takePreviousSession()!;
  api.setItem(offered.slot!, JSON.stringify({ savedAt: '2020-01-01T00:00:00Z', title: 'Other', projectJson: JSON.stringify(project('Other')) }));
  m.dismissRecovery(offered);
  expect(m.nextRecovery()?.title).toBe('Other');
});

it('tells the desktop shell to write to disk after a draft is discarded or dismissed', () => {
  const { api } = storage();
  session(api, 'S0');
  const m = new AutosaveManager(api, 'k', 0, undefined, undefined, null);
  let writes = 0;
  m.onStored = () => void writes++;
  m.dismissRecovery(m.takePreviousSession()!);
  expect(writes).toBe(1);
  m.markClean();
  expect(writes).toBe(2);
});
