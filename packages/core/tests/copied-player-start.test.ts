import { describe, expect, it } from 'vitest';
import { cloneClipboardIntoStage, createBlankDungeonDocument, ProjectStore, serializeClipboardSubtrees, type DocNode } from '@astrolabe/core';

const start = (id: string, isStarting = true): DocNode => ({ id, parentId: null, name: id, kind: 'spawn', t: [2, 0, 2], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'spawn', tag: 'player-start', isStarting }] });

function storeWithStart(): ProjectStore {
  const doc = createBlankDungeonDocument({ title: 'Starts' });
  doc.nodes = {};
  doc.rootOrder = [];
  doc.children = {};
  const store = new ProjectStore(doc);
  store.addNode(start('home'));
  return store;
}

const active = (store: ProjectStore): string[] =>
  Object.values(store.activeDoc.nodes).filter((n) => n.components.some((c) => c.kind === 'spawn' && c.isStarting)).map((n) => n.id);

describe('copies of the player start', () => {
  it('leave one active start after a duplicate', () => {
    const store = storeWithStart();
    const copy = store.duplicateNode('home')!;
    expect(active(store)).toEqual(['home']);
    expect(store.activeDoc.nodes[copy]!.components[0]).toMatchObject({ kind: 'spawn', tag: 'player-start' });
  });

  it('leave one active start after a copy and paste', () => {
    const store = storeWithStart();
    cloneClipboardIntoStage(store, serializeClipboardSubtrees(store.activeDoc, ['home'], store.currentStageId));
    expect(active(store)).toEqual(['home']);
  });

  it('keep the mark when the pasted start is the only one', () => {
    const store = storeWithStart();
    const cut = serializeClipboardSubtrees(store.activeDoc, ['home'], store.currentStageId);
    store.deleteNode('home');
    const [pasted] = cloneClipboardIntoStage(store, cut);
    expect(active(store)).toEqual([pasted]);
  });
});

describe('copying several nodes at once', () => {
  it('wires links between the copies and gives a linked set its own group', () => {
    const store = storeWithStart();
    const at = (id: string, components: DocNode['components']): void => store.addNode({ ...start(id), kind: 'prim', components });
    at('door', [{ kind: 'archRef', modelId: 55000 }]);
    at('lever', [{ kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis: 0, duration: 1, magnitude: 1, targetNodeId: 'door' }]);
    const group = store.linkNodes(['door', 'lever']);
    const steps = store.getHistoryEntries().length;
    const [door, lever] = store.duplicateNodes(['door', 'lever']) as [string, string];
    const nodes = store.activeDoc.nodes;
    expect(nodes[lever]!.components[0]).toMatchObject({ targetNodeId: door });
    expect(nodes[door]!.linkGroupId).toBeTruthy();
    expect(nodes[door]!.linkGroupId).toBe(nodes[lever]!.linkGroupId);
    expect(nodes[door]!.linkGroupId).not.toBe(group);
    expect(store.getHistoryEntries()).toHaveLength(steps + 1);
  });

  it('copies a child once when its parent is copied too', () => {
    const store = storeWithStart();
    store.addNode({ ...start('kid'), parentId: 'home', kind: 'prim', components: [] });
    const before = Object.keys(store.activeDoc.nodes).length;
    expect(store.duplicateNodes(['home', 'kid'])).toHaveLength(1);
    expect(Object.keys(store.activeDoc.nodes)).toHaveLength(before + 2);
  });
});
