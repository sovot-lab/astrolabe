// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4, packAstrolabeProjectV4 } from '@astrolabe/core';
import { click, dialogOpen, firstNodeId, LIVE_KEY, makeShell, slotNames } from './support/shellHarness.ts';

const noDialog = (): boolean => document.querySelector('.ask-dialog-overlay') === null;
const names = (shell: Awaited<ReturnType<typeof makeShell>>): string[] => Object.values(shell.store.activeDoc.nodes).map((n) => n.name);

function seedPreviousSession(title: string): void {
  const project = { ...migrateDocumentToV4(createTwoRoomCryptFixture()), title };
  localStorage.setItem(LIVE_KEY, JSON.stringify({ savedAt: '2026-01-01T00:00:00Z', title, projectJson: JSON.stringify(project) }));
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('app-1 gestures are autosaved', () => {
  it('writes the slot after a gizmo drag with no other edit', async () => {
    const shell = await makeShell();
    vi.useFakeTimers();
    const id = firstNodeId(shell);
    shell.beginGesture('Move');
    shell.store.updateNodeCoalesced(id, { name: 'Dragged' });
    shell.endGesture();
    await vi.advanceTimersByTimeAsync(2000);
    expect(slotNames()).toContain('Dragged');
  });

  it('writes the slot again after a cancelled gesture', async () => {
    const shell = await makeShell();
    vi.useFakeTimers();
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'Typed' });
    await vi.advanceTimersByTimeAsync(2000);
    shell.beginGesture('Move');
    shell.store.updateNodeCoalesced(id, { name: 'Half dragged' });
    await vi.advanceTimersByTimeAsync(2000);
    shell.store.cancelGesture();
    shell.endGesture();
    await vi.advanceTimersByTimeAsync(2000);
    expect(slotNames()).toContain('Typed');
    expect(slotNames()).not.toContain('Half dragged');
  });
});

describe('app-2 replacing unsaved work asks first', () => {
  async function dirtyShell() {
    const shell = await makeShell();
    shell.store.updateNode(firstNodeId(shell), { name: 'My work' });
    shell.autosave.flushPending?.();
    return shell;
  }

  it('keeps the project, selection, and slot when New is cancelled', async () => {
    const shell = await makeShell();
    vi.useFakeTimers();
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'My work' });
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    shell.selectNodes([id]);
    const slot = localStorage.getItem(LIVE_KEY);
    click('new-blank-dungeon-btn');
    expect(names(shell)).toContain('My work');
    await dialogOpen();
    expect(document.activeElement?.id).toBe('ask-dialog-cancel');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.waitFor(() => expect(noDialog()).toBe(true));
    expect(names(shell)).toContain('My work');
    expect(shell.selectedNodeId).toBe(id);
    expect(localStorage.getItem(LIVE_KEY)).toBe(slot);
  });

  it('replaces the project once the discard is confirmed', async () => {
    const shell = await dirtyShell();
    click('new-blank-dungeon-btn');
    await dialogOpen();
    click('ask-dialog-discard');
    await vi.waitFor(() => expect(names(shell)).toEqual([]));
    expect(localStorage.getItem(LIVE_KEY)).toBeNull();
  });

  it('asks before the sample and before a dropped or opened archive', async () => {
    const shell = await dirtyShell();
    shell.loadTwoRoomCrypt();
    await dialogOpen();
    click('ask-dialog-cancel');
    await vi.waitFor(() => expect(noDialog()).toBe(true));
    const bytes = await packAstrolabeProjectV4({ ...migrateDocumentToV4(createTwoRoomCryptFixture()), title: 'Other' });
    const opening = shell.documents.openAstrolabeBytes(bytes, 'other.astrolabe');
    await dialogOpen();
    click('ask-dialog-cancel');
    await opening;
    expect(names(shell)).toContain('My work');
  });

  it('asks before a WorldData JSON import replaces the session', async () => {
    const shell = await dirtyShell();
    const spy = vi.spyOn(shell.documents, 'importWorldDataJson').mockReturnValue({ kind: 'rdb', blockName: 'X', rootNodeId: '' });
    shell.importWorldDataJson({}, 'X.RDB.json', 'new');
    expect(spy).not.toHaveBeenCalled();
    await dialogOpen();
    click('ask-dialog-discard');
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
  });

  it('does not ask for a freshly opened or new project', async () => {
    const shell = await makeShell();
    click('new-blank-dungeon-btn');
    expect(noDialog()).toBe(true);
    expect(names(shell)).toEqual([]);
    shell.loadTwoRoomCrypt();
    expect(noDialog()).toBe(true);
    expect(names(shell).length).toBeGreaterThan(0);
  });
});

describe('app-4 and app-5 the previous session stays recoverable', () => {
  it('keeps it while the new session autosaves, and through a second crash', async () => {
    seedPreviousSession('Old');
    const first = await makeShell();
    vi.useFakeTimers();
    first.store.updateNode(firstNodeId(first), { name: 'Second session' });
    await vi.advanceTimersByTimeAsync(2000);
    vi.useRealTimers();
    expect(slotNames()).toContain('Second session');
    expect(first.recoverySnapshot?.title).toBe('Old');

    const second = await makeShell();
    expect(second.recoverySnapshot).not.toBeNull();
    click('dismiss-autosave-btn');
    expect(second.recoverySnapshot?.title).toBe('Old');
    click('recover-autosave-btn');
    await vi.waitFor(() => expect(second.store.snapshot.title).toBe('Old'));
  });

  it('survives New, and Dismiss leaves the current autosave alone', async () => {
    seedPreviousSession('Old');
    const shell = await makeShell();
    click('new-blank-dungeon-btn');
    expect(shell.recoverySnapshot?.title).toBe('Old');
    vi.useFakeTimers();
    shell.createNewStage('dungeon', 'Fresh');
    await vi.advanceTimersByTimeAsync(2000);
    click('dismiss-autosave-btn');
    await vi.advanceTimersByTimeAsync(2000);
    expect(slotNames()).toContain('Stage Spawn');
    expect(shell.recoverySnapshot).toBeNull();
  });

  it('asks before Restore replaces work from this session', async () => {
    seedPreviousSession('Old');
    const shell = await makeShell();
    shell.store.updateNode(firstNodeId(shell), { name: 'Current work' });
    click('recover-autosave-btn');
    await dialogOpen();
    click('ask-dialog-cancel');
    await vi.waitFor(() => expect(noDialog()).toBe(true));
    expect(names(shell)).toContain('Current work');
    expect(shell.recoverySnapshot?.title).toBe('Old');
  });
});

describe('app-6 pending autosaves reach storage', () => {
  it('flushes on pagehide and when the page is hidden', async () => {
    const shell = await makeShell();
    vi.useFakeTimers();
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'Before close' });
    window.dispatchEvent(new Event('pagehide'));
    expect(slotNames()).toContain('Before close');
    shell.store.updateNode(id, { name: 'Before hide' });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(slotNames()).toContain('Before hide');
    Reflect.deleteProperty(document, 'visibilityState');
  });

  it('saves during continuous edits closer together than the debounce', async () => {
    const shell = await makeShell();
    vi.useFakeTimers();
    const id = firstNodeId(shell);
    for (let i = 0; i < 12; i++) {
      shell.store.updateNode(id, { name: `Edit ${i}` });
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(slotNames()?.some((n) => n.startsWith('Edit '))).toBe(true);
  });
});

describe('panels-a-2 deleting a stage with nodes asks first', () => {
  const trash = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('button[title="Delete active stage"]')!;

  async function twoStages() {
    const shell = await makeShell();
    shell.createNewStage('dungeon', 'Annex');
    shell.selectNodes([]);
    shell.inspectorOpen = true;
    shell.inspectorTab = 'props';
    shell.syncUi();
    return shell;
  }

  it('names the stage and node count, and Cancel keeps it', async () => {
    const shell = await twoStages();
    trash().click();
    expect(shell.store.snapshot.stageOrder).toHaveLength(2);
    const dialog = await dialogOpen();
    expect(dialog.textContent).toContain('Annex');
    expect(dialog.textContent).toContain('1 node');
    expect(dialog.textContent).toContain('cannot be undone');
    click('ask-dialog-cancel');
    await vi.waitFor(() => expect(noDialog()).toBe(true));
    expect(shell.store.snapshot.stageOrder).toHaveLength(2);
    trash().click();
    await dialogOpen();
    click('ask-dialog-delete');
    await vi.waitFor(() => expect(shell.store.snapshot.stageOrder).toHaveLength(1));
  });

  it('deletes an empty stage at once', async () => {
    const shell = await twoStages();
    for (const nodeId of Object.keys(shell.store.activeDoc.nodes)) shell.store.deleteNode(nodeId);
    shell.selectNodes([]);
    trash().click();
    expect(noDialog()).toBe(true);
    expect(shell.store.snapshot.stageOrder).toHaveLength(1);
  });
});
