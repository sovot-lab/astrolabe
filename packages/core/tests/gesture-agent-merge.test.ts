import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '../src/index.ts';

const DRAGGED = 'room-b-pedestal';
const OTHER = 'room-a-exit';

/** Starts a drag, moves three ticks, lands an agent edit built by `edit`, then moves twice more. */
function dragAcrossAgentEdit(edit: (stage: ProjectStore['currentStage']) => void) {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const start = store.currentStage.nodes[DRAGGED]!.t;
  const move = (x: number): void => store.updateNodeCoalesced(DRAGGED, { t: [x, start[1], start[2]] });
  store.updateNode(OTHER, { name: 'Before the drag' });
  store.beginGesture('Move pedestal');
  for (const x of [34, 35, 36]) move(x);
  const agent = structuredClone(store.currentStage);
  edit(agent);
  store.applyStageSync(agent, 'Agent edit', { origin: 'agent' });
  for (const x of [37, 38]) move(x);
  store.commitGesture();
  return { store, start, node: (id: string) => store.currentStage.nodes[id] };
}

describe('core-2 an agent edit during a human drag', () => {
  it('keeps the drag as one undo step that leaves the agent edit in place', () => {
    const { store, start, node } = dragAcrossAgentEdit((s) => void (s.nodes[OTHER]!.name = 'Agent name'));
    expect(store.getHistoryEntries().map((e) => e.origin)).toEqual(['human', 'agent', 'human']);
    expect(node(DRAGGED)!.t[0]).toBe(38);

    store.undo();
    expect(node(DRAGGED)!.t).toEqual(start);
    expect(node(OTHER)!.name).toBe('Agent name');
    store.undo();
    expect(node(OTHER)!.name).toBe('Before the drag');
    expect(node(DRAGGED)!.t).toEqual(start);
    store.redo();
    store.redo();
    expect(node(DRAGGED)!.t[0]).toBe(38);
    expect(node(OTHER)!.name).toBe('Agent name');
  });

  it('keeps the dragged position when the agent holds an older one, and takes its other fields', () => {
    const { store, start, node } = dragAcrossAgentEdit((s) => {
      s.nodes[DRAGGED] = { ...s.nodes[DRAGGED]!, name: 'Agent pedestal', t: [35, s.nodes[DRAGGED]!.t[1], s.nodes[DRAGGED]!.t[2]] };
      s.nodes.added = { id: 'added', parentId: null, name: 'Added', kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] };
      s.rootOrder.push('added');
      s.children.added = [];
    });
    expect(node(DRAGGED)).toMatchObject({ name: 'Agent pedestal', t: [38, start[1], start[2]] });
    store.undo();
    expect(node(DRAGGED)).toMatchObject({ name: 'Agent pedestal', t: start });
    expect(node('added')).toBeDefined();
    expect(store.currentStage.rootOrder).toContain('added');
  });

  it('records nothing for a sync that only repeats an older drag position', () => {
    const { store, start, node } = dragAcrossAgentEdit((s) => void (s.nodes[DRAGGED] = { ...s.nodes[DRAGGED]!, t: [34, s.nodes[DRAGGED]!.t[1], s.nodes[DRAGGED]!.t[2]] }));
    expect(store.getHistoryEntries().map((e) => e.label)).toEqual([`Update ${OTHER}`, 'Move pedestal']);
    store.undo();
    expect(node(DRAGGED)!.t).toEqual(start);
  });

  it('still removes a Shift+Drag copy with the drag after an agent edit', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const copy = store.duplicateIntoGesture(DRAGGED, 'Clone pedestal')!;
    store.beginGesture('Move copy');
    store.updateNodeCoalesced(copy, { t: [30, 0, 12] });
    const agent = structuredClone(store.currentStage);
    agent.nodes[OTHER]!.name = 'Agent name';
    store.applyStageSync(agent, 'Agent edit', { origin: 'agent' });
    store.updateNodeCoalesced(copy, { t: [31, 0, 12] });
    store.commitGesture();
    store.undo();
    expect(store.currentStage.nodes[copy]).toBeUndefined();
    expect(store.currentStage.rootOrder).not.toContain(copy);
    expect(store.currentStage.nodes[OTHER]!.name).toBe('Agent name');
  });
});
