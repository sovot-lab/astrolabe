import { describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { duplicateForShiftDrag, type TransformControllerHost } from '../src/studio/app/transformController.ts';

describe('C-P2-39 shift-drag duplicate', () => {
  it('keeps the copy at the original spot and undoes it with the drag in one step', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const host = {
      store,
      renderer: { invalidateScene: vi.fn() },
      session: new EditorSessionStore(),
      syncUi: vi.fn(),
      showToast: vi.fn(),
    } as unknown as TransformControllerHost;
    const src = store.activeDoc.nodes['room-b-pedestal']!;
    const count = Object.keys(store.activeDoc.nodes).length;
    const steps = store.getHistoryEntries().length;
    const dupId = duplicateForShiftDrag(host, src.id)!;
    expect(store.activeDoc.nodes[dupId]!.t).toEqual(src.t);
    store.beginGesture('move X');
    store.updateNodeCoalesced(dupId, { t: [src.t[0] + 3, src.t[1], src.t[2]] });
    store.commitGesture();
    expect(store.getHistoryEntries()).toHaveLength(steps + 1);
    store.undo();
    expect(Object.keys(store.activeDoc.nodes)).toHaveLength(count);
  });
});
