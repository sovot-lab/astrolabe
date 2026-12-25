import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, nodeGraph, ProjectStore, type DocNode, type StageScene } from '@astrolabe/core';

function marker(id: string, parentId: string | null = null, t: [number, number, number] = [0, 0, 0]): DocNode {
  return { id, parentId, name: id, kind: 'spawn', t, r: [0, 0, 0], s: [1, 1, 1], components: [] };
}

function twoStageStore(): { store: ProjectStore; a: string; b: string } {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const a = store.currentStageId;
  const b = store.createStage({ id: 'stage-b', name: 'Stage B', kind: 'outdoor_parcel', switchTo: false }).id;
  return { store, a, b };
}

describe('ProjectStore per-stage undo and redo', () => {
  it('keeps each stage history isolated across stage switches', () => {
    const { store, a, b } = twoStageStore();
    store.updateNode('room-b-pedestal', { t: [30, 0, 10] }, 'Move pedestal');
    expect(store.undoLabel).toBe('Move pedestal');

    expect(store.switchStage(b)).toBe(true);
    expect(store.canUndo()).toBe(false);
    store.addNode(marker('b-spawn'));
    store.addNode(marker('b-gate', null, [4, 0, 4]));
    expect(store.getHistoryEntries().map((e) => e.label)).toEqual(['Add b-spawn', 'Add b-gate']);

    expect(store.undo()).toBe(true);
    expect(store.activeDoc.nodes['b-gate']).toBeUndefined();
    expect(store.activeDoc.nodes['b-spawn']).toBeDefined();
    expect(store.snapshot.stages[a]!.nodes['room-b-pedestal']!.t).toEqual([30, 0, 10]);
    expect(store.canUndo(a)).toBe(true);

    expect(store.switchStage(a)).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.activeDoc.nodes['room-b-pedestal']!.t).toEqual([33.6, 0, 12.8]);
    expect(store.canUndo()).toBe(false);
    expect(store.snapshot.stages[b]!.nodes['b-spawn']).toBeDefined();
    expect(store.redoLabel).toBe('Move pedestal');

    expect(store.redo(b)).toBe(true);
    expect(store.snapshot.stages[b]!.nodes['b-gate']).toBeDefined();
    expect(store.currentStageId).toBe(a);
  });

  it('records project fields edited through the document view in the same undo step', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.transact('Retitle', (draft) => {
      draft.title = 'Renamed Crypt';
      draft.stage = { ...draft.stage, regionIndex: 5 };
    });
    expect(store.snapshot.title).toBe('Renamed Crypt');
    expect(store.currentStage.metadata.regionIndex).toBe(5);
    store.undo();
    expect(store.snapshot.title).toBe('Two-Room Crypt (Prototype)');
    expect(store.currentStage.metadata.regionIndex).toBe(17);
  });
});

describe('ProjectStore gestures', () => {
  it('coalesces a drag into one undo step and cancels back to the start', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const revBefore = store.version;
    store.beginGesture('Drag pedestal');
    for (let x = 31; x <= 35; x++) store.updateNodeCoalesced('room-b-pedestal', { t: [x, 0, 12.8] });
    expect(store.version).toBe(revBefore + 5);
    expect(store.canUndo()).toBe(false);
    store.commitGesture();
    expect(store.getHistoryEntries().map((e) => e.label)).toEqual(['Drag pedestal']);
    store.undo();
    expect(store.activeDoc.nodes['room-b-pedestal']!.t).toEqual([33.6, 0, 12.8]);

    store.beginGesture('Drag light');
    store.updateNodeCoalesced('room-b-shrine-light', { t: [30, 3, 12] });
    store.cancelGesture();
    expect(store.activeDoc.nodes['room-b-shrine-light']!.t).toEqual([33.6, 2.9, 12.8]);
    expect(store.getHistoryEntries()).toHaveLength(0);
  });

  it('drops an empty gesture and commits a pending gesture before a discrete edit', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.beginGesture('Nothing');
    store.commitGesture();
    expect(store.canUndo()).toBe(false);
    store.beginGesture('Drag');
    store.updateNodeCoalesced('room-b-pedestal', { t: [30, 0, 12.8] });
    store.addNode(marker('after-drag'));
    expect(store.getHistoryEntries().map((e) => e.label)).toEqual(['Drag', 'Add after-drag']);
  });
});

describe('ProjectStore node graph edits', () => {
  it('reparents nodes at a sibling index, refuses cycles, and undoes the move', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.reparentNode('room-b-pedestal', 'room-a-entry', 0);
    const doc = store.activeDoc;
    expect(doc.nodes['room-b-pedestal']!.parentId).toBe('room-a-entry');
    expect(doc.children['room-a-entry']![0]).toBe('room-b-pedestal');
    expect(doc.children['room-b-shrine']).not.toContain('room-b-pedestal');
    expect(() => store.reparentNode('room-a-entry', 'room-b-pedestal')).toThrow(/own subtree/);
    store.reparentNode('room-b-pedestal', null);
    expect(store.activeDoc.rootOrder.at(-1)).toBe('room-b-pedestal');
    store.undo();
    store.undo();
    expect(store.activeDoc.nodes['room-b-pedestal']!.parentId).toBe('room-b-shrine');
    expect(store.activeDoc.children['room-b-shrine']).toContain('room-b-pedestal');
  });

  it('duplicates and deletes whole subtrees, with multi-delete as one undo step', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const before = nodeGraph.collectSubtree(store.currentStage, 'room-b-shrine');
    const copyId = store.duplicateNode('room-b-shrine')!;
    const copied = nodeGraph.collectSubtree(store.currentStage, copyId);
    expect(copied).toHaveLength(before.length);
    expect(new Set([...before, ...copied]).size).toBe(before.length * 2);
    expect(store.activeDoc.rootOrder.at(-1)).toBe(copyId);

    const removed = store.deleteNodes([copyId, 'room-a-start']);
    expect(removed).toHaveLength(before.length + 1);
    for (const id of removed) expect(store.activeDoc.nodes[id]).toBeUndefined();
    expect(store.undoLabel).toBe('Delete 2 nodes');
    store.undo();
    for (const id of removed) expect(store.activeDoc.nodes[id]).toBeDefined();
  });

  it('links and unlinks nodes and patches stage metadata', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const group = store.linkNodes(['room-b-pedestal', 'room-b-reliquary', 'missing']);
    expect(store.activeDoc.nodes['room-b-reliquary']!.linkGroupId).toBe(group);
    store.unlinkNodes(['room-b-pedestal']);
    expect(store.activeDoc.nodes['room-b-pedestal']!.linkGroupId).toBeUndefined();
    store.setStageMeta({ pixelX: 100 });
    expect(store.currentStage.metadata.pixelX).toBe(100);
    expect(store.getHistoryEntries()).toHaveLength(3);
  });

  it('never mutates a stage already recorded in history', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const first: StageScene = store.currentStage;
    const frozen = JSON.stringify(first);
    store.addNode(marker('child', 'room-b-shrine'));
    store.duplicateNode('room-b-shrine');
    store.reparentNode('room-b-pedestal', null);
    store.deleteNode('room-a-entry');
    expect(JSON.stringify(first)).toBe(frozen);
    expect(store.currentStage.nodes['room-b-reliquary']).toBe(first.nodes['room-b-reliquary']);
  });
});

describe('ProjectStore views and listeners', () => {
  it('keeps the active document view stable until the store changes', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const view = store.activeDoc;
    expect(store.activeDoc).toBe(view);
    store.setAssetMode('arena2');
    expect(store.activeDoc).not.toBe(view);
    expect(store.activeDoc.assetMode).toBe('arena2');
  });

  it('passes edit tags to listeners and clears history on replaceProject', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const seen: Array<[string, string | undefined]> = [];
    store.subscribe((_p, _s, label, _o, tag) => seen.push([label, tag]));
    store.addNode(marker('tagged'), { tag: 'remote' });
    store.replaceProject(createTwoRoomCryptFixture(), 'Reload');
    expect(seen).toEqual([['Add tagged', 'remote'], ['Reload', undefined]]);
    expect(store.canUndo()).toBe(false);
    expect(store.activeDoc.nodes.tagged).toBeUndefined();
  });
});
