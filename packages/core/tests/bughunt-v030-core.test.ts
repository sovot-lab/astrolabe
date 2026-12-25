import { describe, expect, it } from 'vitest';
import {
  cloneClipboardIntoStage,
  createTwoRoomCryptFixture,
  migrateDocumentToV4,
  ProjectStore,
  serializeClipboardSubtrees,
  validateProjectV4,
  type ClassicObjectSnapshot,
  type DocComponent,
  type DocNode,
} from '../src/index.ts';

function node(id: string, parentId: string | null = null, components: DocComponent[] = [], t: [number, number, number] = [0, 0, 0]): DocNode {
  return { id, parentId, name: id, kind: 'spawn', t, r: [0, 0, 0], s: [1, 1, 1], components };
}

function twoStages(): { store: ProjectStore; a: string; b: string } {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const a = store.currentStageId;
  const b = store.createStage({ id: 'stage-b', name: 'Stage B', kind: 'outdoor_parcel', switchTo: false }).id;
  return { store, a, b };
}

function otherMode(store: ProjectStore): 'dungeonOnly' | 'dungeonAndScenario' {
  return store.snapshot.authoringMode === 'dungeonOnly' ? 'dungeonAndScenario' : 'dungeonOnly';
}

describe('C-P1-04 metadata and rename history', () => {
  it('undoes and redoes a project title edit without rewinding it on an unrelated undo', () => {
    const { store } = twoStages();
    const original = store.snapshot.title;
    store.setAuthoringMode(otherMode(store));
    store.setProjectMeta({ title: 'Renamed' });
    expect(store.undo()).toBe(true);
    expect(store.snapshot.title).toBe(original);
    expect(store.redo()).toBe(true);
    expect(store.snapshot.title).toBe('Renamed');
  });

  it('keeps a title set on one stage when another stage undoes its mode change', () => {
    const { store, a, b } = twoStages();
    store.setAuthoringMode(otherMode(store));
    store.switchStage(b);
    store.setProjectMeta({ title: 'Kept' });
    expect(store.undo(a)).toBe(true);
    expect(store.snapshot.title).toBe('Kept');
  });

  it('records a stage rename so undo and redo restore it', () => {
    const { store, a } = twoStages();
    const before = store.snapshot.stages[a]!.name;
    store.updateNode('room-b-pedestal', { t: [30, 0, 10] }, 'Move pedestal');
    store.renameStage(a, 'Renamed Crypt');
    store.undo();
    expect(store.snapshot.stages[a]!.name).toBe(before);
    expect(store.currentStage.nodes['room-b-pedestal']!.t).toEqual([30, 0, 10]);
    store.redo();
    expect(store.snapshot.stages[a]!.name).toBe('Renamed Crypt');
  });
});

describe('C-P1-05 replace clears absent optional fields', () => {
  it('drops a stale qrcOverride when the replacement has none', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.setQrcOverride('Old quest');
    const incoming = structuredClone(store.activeDoc);
    delete incoming.qrcOverride;
    store.replace(incoming);
    expect(store.currentStage.qrcOverride).toBeUndefined();
  });
});

describe('C-P1-06 node ownership validation', () => {
  it('rejects a node listed as a root and inside another node children', () => {
    const project = structuredClone(migrateDocumentToV4(createTwoRoomCryptFixture()));
    const stage = project.stages[project.entryStageId]!;
    stage.nodes.a = node('a');
    stage.nodes.b = node('b');
    stage.rootOrder.push('a', 'b');
    stage.children.a = ['b'];
    expect(() => validateProjectV4(project)).toThrow(/b/);
  });

  it('rejects a node missing from every list and a parent cycle', () => {
    const project = structuredClone(migrateDocumentToV4(createTwoRoomCryptFixture()));
    const stage = project.stages[project.entryStageId]!;
    stage.nodes.x = node('x');
    expect(() => validateProjectV4(project)).toThrow(/neither a root/);
    delete stage.nodes.x;
    stage.nodes.p = node('p', 'q');
    stage.nodes.q = node('q', 'p');
    stage.children.p = ['q'];
    stage.children.q = ['p'];
    expect(() => validateProjectV4(project)).toThrow(/cycle/);
  });
});

describe('C-P1-07 and C-P2-05 clipboard', () => {
  const snapshot: ClassicObjectSnapshot = { modelRefs: [], roots: [], width: 1, height: 1 };
  const pin: DocComponent = { kind: 'classicPin', bsaIndex: 0, blockName: 'BLOCK.RDB', rootIndex: 0, objectIndex: 0, mode: 'set' };

  it('carries classic snapshots across stages and records the real source stage', () => {
    const { store, a, b } = twoStages();
    store.addNode(node('pinned', null, [pin]), { stageId: a });
    store.transactStage('snap', (d) => {
      d.blockSnapshots = { 'BLOCK.RDB': snapshot };
    }, { stageId: a });
    const doc = store.activeDoc;
    const payload = serializeClipboardSubtrees(doc, ['pinned'], a);
    expect(payload.sourceStageId).toBe(a);
    expect(payload.blockSnapshots).toEqual({ 'BLOCK.RDB': snapshot });
    cloneClipboardIntoStage(store, payload, { targetStageId: b });
    expect(store.snapshot.stages[b]!.blockSnapshots?.['BLOCK.RDB']).toEqual(snapshot);
  });
});

describe('C-P1-18 beat reference remap', () => {
  it('remaps beat ids in rules and dialogue when a subtree is duplicated', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.addNode(node('grp'));
    store.addNode(node('beat', 'grp'));
    store.addNode(node('npc', 'grp', [
      { kind: 'scriptRule', triggerEvent: 'onInteract', actions: [{ type: 'completeBeat', value: 'beat' }] },
      {
        kind: 'flat', textureArchive: 1, textureRecord: 1,
        npcProfile: { name: 'N', lines: [], dialogueNodes: [{ id: 'd', text: 't', choices: [{ label: 'c', whenBeatId: 'beat', completeBeatId: 'beat' }] }] },
      },
    ]));
    const copy = store.duplicateNode('grp')!;
    const kids = store.activeDoc.children[copy]!;
    const beatCopy = kids[0]!;
    const npc = store.activeDoc.nodes[kids[1]!]!;
    const rule = npc.components[0]!;
    const flat = npc.components[1]!;
    expect(rule.kind === 'scriptRule' && rule.actions[0]!.value).toBe(beatCopy);
    const choice = flat.kind === 'flat' ? flat.npcProfile!.dialogueNodes![0]!.choices[0]! : undefined;
    expect(choice?.whenBeatId).toBe(beatCopy);
    expect(choice?.completeBeatId).toBe(beatCopy);
  });
});

describe('C-P2-06 to C-P2-08 store edits', () => {
  it('clears a deleted focus node and syncs the stage name in transact', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.transact('edit', (d) => {
      d.focusNodeId = 'gone';
      d.stage = { ...d.stage, name: 'New Name' };
    });
    expect(store.currentStage.focusNodeId).toBeUndefined();
    expect(store.currentStage.name).toBe('New Name');
  });

  it('ignores setAuthoringMode with the current mode and keeps redo', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.updateNode('room-b-pedestal', { t: [30, 0, 10] });
    store.undo();
    expect(store.canRedo()).toBe(true);
    store.setAuthoringMode(store.snapshot.authoringMode!);
    expect(store.canRedo()).toBe(true);
    expect(store.getHistoryEntries()).toHaveLength(0);
  });

  it('keeps a gesture on stage A as one undo step across an edit on stage B', () => {
    const { store, a, b } = twoStages();
    const start = store.currentStage.nodes['room-b-pedestal']!.t;
    store.beginGesture('drag');
    store.updateNodeCoalesced('room-b-pedestal', { t: [1, 0, 0] });
    store.addNode(node('b1'), { stageId: b });
    store.updateNodeCoalesced('room-b-pedestal', { t: [2, 0, 0] });
    store.commitGesture();
    expect(store.getHistoryEntries(a)).toHaveLength(1);
    store.undo(a);
    expect(store.currentStage.nodes['room-b-pedestal']!.t).toEqual(start);
  });

  it('cancels a gesture on stage A after an edit on stage B', () => {
    const { store, b } = twoStages();
    const start = store.currentStage.nodes['room-b-pedestal']!.t;
    store.beginGesture('drag');
    store.updateNodeCoalesced('room-b-pedestal', { t: [2, 0, 0] });
    store.addNode(node('b1'), { stageId: b });
    store.cancelGesture();
    expect(store.currentStage.nodes['room-b-pedestal']!.t).toEqual(start);
  });
});

describe('C-P2-39 duplicate in place', () => {
  it('stamps a zero-offset copy with children unshifted', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.addNode(node('root', null, [], [2, 0, 2]));
    store.addNode(node('kid', 'root', [], [4, 0, 2]));
    const copy = store.duplicateNode('root', { offset: 0 })!;
    expect(store.activeDoc.nodes[copy]!.t).toEqual([2, 0, 2]);
    expect(store.activeDoc.nodes[store.activeDoc.children[copy]![0]!]!.t).toEqual([4, 0, 2]);
  });

  it('undoes an in-gesture duplicate and the following drag as one step', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.addNode(node('root', null, [], [2, 0, 2]));
    const count = Object.keys(store.activeDoc.nodes).length;
    const steps = store.getHistoryEntries().length;
    const dup = store.duplicateIntoGesture('root', 'Shift+Drag clone')!;
    store.beginGesture('move X');
    store.updateNodeCoalesced(dup, { t: [5, 0, 2] });
    store.commitGesture();
    expect(store.getHistoryEntries()).toHaveLength(steps + 1);
    store.undo();
    expect(Object.keys(store.activeDoc.nodes)).toHaveLength(count);
  });
});
