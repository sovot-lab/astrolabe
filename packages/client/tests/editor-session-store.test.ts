import { describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { EditorSessionStore, type EditorSessionChange } from '../src/studio/app/editorSessionStore.ts';

function recordChanges(session: EditorSessionStore): EditorSessionChange[] {
  const changes: EditorSessionChange[] = [];
  session.subscribe((c) => changes.push(c));
  return changes;
}

describe('EditorSessionStore interaction modes', () => {
  it('holds exactly one mode and reports the mode it replaced', () => {
    const session = new EditorSessionStore();
    const changes = recordChanges(session);
    const createNode = vi.fn();
    const onPicked = vi.fn();

    expect(session.mode).toBe('idle');
    session.setMode({ kind: 'place', label: 'Torch', createNode });
    expect(session.is('place')).toBe(true);
    session.setMode({ kind: 'pickTarget', label: 'Lever', onPicked });
    expect(session.is('place')).toBe(false);
    expect(session.modeKind).toBe('pickTarget');
    session.setMode({ kind: 'walk' });
    session.setMode({ kind: 'easyBuild' });

    const transitions = changes.flatMap((c) => (c.kind === 'mode' ? [[c.prev === 'idle' ? 'idle' : c.prev.kind, c.next === 'idle' ? 'idle' : c.next.kind]] : []));
    expect(transitions).toEqual([
      ['idle', 'place'],
      ['place', 'pickTarget'],
      ['pickTarget', 'walk'],
      ['walk', 'easyBuild'],
    ]);
    for (const kind of ['place', 'pickTarget', 'walk'] as const) expect(session.is(kind)).toBe(false);
    expect(createNode).not.toHaveBeenCalled();
    expect(onPicked).not.toHaveBeenCalled();
  });

  it('leaves a mode only when it is the active one', () => {
    const session = new EditorSessionStore();
    session.setMode({ kind: 'walk' });
    expect(session.leaveMode('place')).toBe(false);
    expect(session.is('walk')).toBe(true);
    expect(session.leaveMode('walk')).toBe(true);
    expect(session.mode).toBe('idle');
    expect(session.leaveMode('walk')).toBe(false);
  });
});

describe('EditorSessionStore selection', () => {
  it('keeps the primary id inside the selected set', () => {
    const session = new EditorSessionStore();
    session.setSelection(['a', 'b'], 'c');
    expect(session.selectedNodeId).toBe('c');
    expect([...session.selectedNodeIds].sort()).toEqual(['a', 'b', 'c']);

    session.selectOnly('b');
    expect([...session.selectedNodeIds]).toEqual(['b']);
    session.toggleInSelection('d');
    expect(session.selectedNodeId).toBe('d');
    session.toggleInSelection('d');
    expect([...session.selectedNodeIds]).toEqual(['b']);
    expect(session.selectedNodeId).toBe('b');

    session.addToSelection('e');
    session.reconcileSelection((id) => id !== 'e');
    expect(session.selectedNodeId).toBe('b');
    expect([...session.selectedNodeIds]).toEqual(['b']);
    session.clearSelection();
    expect(session.selectedNodeId).toBeNull();
    expect(session.selectedNodeIds.size).toBe(0);
  });
});

describe('EditorSessionStore asset mode and readability stay out of the ProjectStore', () => {
  it('changes the workstation asset mode without touching project state or history', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture(), undefined, { assetMode: 'fallback' });
    const session = new EditorSessionStore({ assetMode: store.assetMode });
    const storeEvents: string[] = [];
    store.subscribe((_p, _s, label) => storeEvents.push(label));
    const before = { version: store.version, snapshot: store.snapshot };

    session.setAssetMode('arena2');
    expect(session.assetMode).toBe('arena2');
    expect(store.assetMode).toBe('fallback');
    expect(store.version).toBe(before.version);
    expect(store.snapshot).toBe(before.snapshot);
    expect(storeEvents).toEqual([]);
    expect(store.undo()).toBe(false);

    store.replaceProject(createTwoRoomCryptFixture(), 'Reload', { assetMode: 'fallback' });
    store.transact('Flip mode in draft', (draft) => {
      draft.assetMode = 'fallback';
    });
    expect(session.assetMode).toBe('arena2');
  });

  it('owns readability and clip flags and announces patches', () => {
    const session = new EditorSessionStore();
    const changes = recordChanges(session);
    expect(session.readability).toMatchObject({ sliceEnabled: false, sliceMinY: -9999, isolateLevel: false });
    session.setReadability({ sliceEnabled: true, sliceY: 3, sliceMinY: -1, isolateLevel: true });
    expect(session.readability).toMatchObject({ sliceEnabled: true, sliceY: 3, sliceMinY: -1, isolateLevel: true });
    expect(changes).toEqual([{ kind: 'readability' }]);
  });
});
