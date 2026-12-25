// @vitest-environment happy-dom
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBlankProjectV4,
  createFlatTerrainData,
  createTwoRoomCryptFixture,
  encodeTerrainBlob,
  ProjectStore,
  type DocNode,
  type StageScene,
} from '@astrolabe/core';
import { AstrolabeAgentEngine, AstrolabeLiveBridge } from '@astrolabe/mcp';
import { connectLiveBridge, type LiveClientHandle } from '../src/studio/liveClient.ts';

// The happy-dom environment would pick the browser stub of ws, so load the node build.
const WebSocket = createRequire(import.meta.url)('ws') as typeof import('ws').default;

let bridge: AstrolabeLiveBridge;
let engine: AstrolabeAgentEngine;
let store: ProjectStore;
let handle: LiveClientHandle;
let sent: Array<{ type: string }>;
let notices: string[];

/** The same forwarding the desktop main process does through window.astrolabeLive. */
function installLiveDesktop(): void {
  let ws: InstanceType<typeof WebSocket> | null = null;
  let emit: (ev: { type: string; data?: string }) => void = () => {};
  (window as unknown as Record<string, unknown>).astrolabeLive = {
    connect: async (url: string) => {
      ws = new WebSocket(url);
      ws.on('open', () => emit({ type: 'open' }));
      ws.on('message', (d) => emit({ type: 'message', data: String(d) }));
      return true;
    },
    disconnect: async () => (ws?.close(), true),
    send: async (d: string) => (sent.push(JSON.parse(d) as { type: string }), ws?.send(d), true),
    onEvent: (cb: typeof emit) => {
      emit = cb;
      return () => { emit = () => {}; };
    },
  };
}

beforeEach(async () => {
  sent = [];
  notices = [];
  installLiveDesktop();
  bridge = await AstrolabeLiveBridge.start(0);
  engine = new AstrolabeAgentEngine({ liveBridge: bridge });
  store = new ProjectStore(createBlankProjectV4({ title: 'Blank Dungeon' }));
  handle = connectLiveBridge(bridge.url, store, () => {}, undefined, undefined, undefined, undefined, {
    hasUnsaved: () => false,
    chooseProject: async () => 'agent',
    cancel: () => {},
    sentLocal: () => {},
    notify: (text) => notices.push(text),
  });
  await vi.waitFor(() => expect(bridge.clientCount).toBe(1));
  // One round trip each way, so both sides have settled before the test starts.
  await engine.callTool('add_light', { t: [0, 2, 0] });
  await vi.waitFor(() => expect(Object.keys(store.currentStage.nodes)).toHaveLength(1));
});
afterEach(async () => {
  handle.close();
  await bridge.close();
});

const room = (id: string): DocNode => ({ id, parentId: null, name: id, kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] });
const terrain = async (): Promise<(draft: StageScene) => void> => {
  const hash = await store.blobs.put(encodeTerrainBlob(createFlatTerrainData(9, 9, 2, 3)));
  return (draft) => {
    draft.environment.ground = { mode: 'land', config: { terrainFile: 't', gridX: 9, gridZ: 9, origin: [0, 0], cellSize: 2, baseY: 0, splatPalette: [] }, terrainBlobHash: hash };
  };
};
const ground = (s: ProjectStore): string => s.currentStage.environment.ground.mode;
const ids = (s: ProjectStore, stageId = 'stage-main'): string[] => Object.keys(s.snapshot.stages[stageId]!.nodes);
const humanSyncs = (): number => sent.filter((m) => m.type === 'human_sync').length;
/** Lets anything still in flight arrive, so a resend loop would show up in the send count. */
const quiet = async (): Promise<void> => {
  let last = -1;
  await vi.waitFor(() => {
    const now = sent.length;
    const same = now === last;
    last = now;
    expect(same).toBe(true);
  }, { interval: 60, timeout: 3000 });
};

describe('mcp-4 a peer that cleared its blob store is sent the bytes again', () => {
  it('delivers a human undo after the agent started a new document', async () => {
    store.transactStage('Sculpt', await terrain());
    await vi.waitFor(() => expect(ground(engine.projectStore)).toBe('land'));
    await engine.callTool('new_document', { title: 'Fresh' });
    await vi.waitFor(() => expect(ground(store)).toBe('grid'));
    store.undo();
    await vi.waitFor(() => expect(ground(engine.projectStore)).toBe('land'));
    store.addNode(room('later'));
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('later'));
    await quiet();
    expect(humanSyncs()).toBeLessThan(8);
  });

  it('delivers an agent undo after the editor cleared its store', async () => {
    await engine.callTool('sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 4, strength: 1 });
    await vi.waitFor(() => expect(ground(store)).toBe('land'));
    store.blobs.clear();
    store.replaceProject(createBlankProjectV4({ title: 'Exterior' }), 'Open exterior');
    await vi.waitFor(() => expect(ground(engine.projectStore)).toBe('grid'));
    await engine.callTool('undo');
    await vi.waitFor(() => expect(ground(store)).toBe('land'));
    store.addNode(room('later'));
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('later'));
  });
});

describe('mcp-5 human edits that cross an agent edit', () => {
  it('accepts an edit on a stage the agent did not touch', async () => {
    store.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
    await vi.waitFor(() => expect(engine.projectStore.snapshot.stageOrder).toContain('yard'));
    const agent = engine.callTool('add_light', { t: [1, 2, 0] });
    store.addNode(room('y1'), { stageId: 'yard' });
    await agent;
    await vi.waitFor(() => expect(ids(engine.projectStore, 'yard')).toContain('y1'));
    expect(notices).toEqual([]);
  });

  it('keeps a refused edit, says so, and applies it on top of the agent edit on both sides', async () => {
    const agent = engine.callTool('add_light', { t: [1, 2, 0] });
    store.addNode(room('mine'));
    await agent;
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('mine'));
    await quiet();
    expect(ids(engine.projectStore)).toHaveLength(3);
    expect(ids(store).sort()).toEqual(ids(engine.projectStore).sort());
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatch(/agent made a change/);
    expect(humanSyncs()).toBeLessThan(4);
  });

  it('delivers an edit that crosses an agent change to the project title', async () => {
    store.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
    await vi.waitFor(() => expect(engine.projectStore.snapshot.stageOrder).toContain('yard'));
    const agent = engine.callTool('set_document_metadata', { title: 'Renamed' });
    store.addNode(room('y1'), { stageId: 'yard' });
    await agent;
    await vi.waitFor(() => expect(ids(engine.projectStore, 'yard')).toContain('y1'));
    await quiet();
    expect(store.snapshot.title).toBe('Renamed');
    expect(engine.projectStore.snapshot.title).toBe('Renamed');
  });

  it('keeps a drag as one undo step on both sides when the agent edits the stage mid-drag', async () => {
    store.addNode(room('mine'));
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('mine'));
    store.beginGesture('Move mine');
    store.updateNodeCoalesced('mine', { t: [1, 0, 0] });
    const agent = engine.callTool('add_light', { t: [1, 2, 0] });
    store.updateNodeCoalesced('mine', { t: [2, 0, 0] });
    await agent;
    await vi.waitFor(() => expect(ids(store)).toHaveLength(3));
    store.updateNodeCoalesced('mine', { t: [3, 0, 0] });
    store.commitGesture();
    await quiet();
    expect(engine.projectStore.currentStage.nodes.mine!.t).toEqual([3, 0, 0]);
    expect(ids(engine.projectStore)).toHaveLength(3);
    store.undo();
    expect(store.currentStage.nodes.mine!.t).toEqual([0, 0, 0]);
    expect(ids(store)).toHaveLength(3);
  });

  it('accepts later edits from the first client after a second one connects', async () => {
    // The agent applies this without sending anything back, so its revision moves past the one the editor knows.
    store.addNode(room('one'));
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('one'));
    const second = new WebSocket(bridge.url);
    await vi.waitFor(() => expect(bridge.clientCount).toBe(2));
    store.addNode(room('two'));
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('two'));
    expect(notices).toEqual([]);
    second.close();
  });

  it('never takes an unconfirmed edit off the screen while the agent keeps editing', async () => {
    const missing: string[] = [];
    const mine: string[] = [];
    store.subscribe((_p, _a, label) => {
      for (const id of mine) if (!ids(store).includes(id)) missing.push(`${id} after ${label}`);
    });
    for (let i = 0; i < 5; i++) {
      const agent = engine.callTool('add_light', { t: [i, 2, 0] });
      store.addNode(room(`mine-${i}`));
      mine.push(`mine-${i}`);
      await agent;
    }
    await quiet();
    expect(missing).toEqual([]);
    expect(ids(engine.projectStore)).toEqual(expect.arrayContaining(mine));
    expect(ids(store).sort()).toEqual(ids(engine.projectStore).sort());
  });

  it('still takes a node the agent removes after it received the edit', async () => {
    store.addNode(room('mine'));
    await vi.waitFor(() => expect(ids(engine.projectStore)).toContain('mine'));
    await engine.callTool('delete_nodes', { nodeIds: ['mine'] });
    await vi.waitFor(() => expect(ids(store)).not.toContain('mine'));
    await quiet();
    expect(ids(engine.projectStore)).not.toContain('mine');
  });

  it('reports the refusal in doc_summary', async () => {
    const agent = engine.callTool('add_light', { t: [1, 2, 0] });
    bridge.lastRejectedSync = 'human_sync is for another project';
    await agent;
    expect(await engine.callTool('doc_summary')).toMatchObject({ lastRejectedSync: 'human_sync is for another project' });
  });
});

describe('mcp-6 opening a project while connected', () => {
  it('sends every stage of it to the agent', async () => {
    const other = new ProjectStore(createTwoRoomCryptFixture());
    other.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
    other.addNode(room('well'), { stageId: 'yard' });
    store.replaceProject(structuredClone(other.snapshot), 'Open project');
    await vi.waitFor(() => expect(engine.projectStore.snapshot.stageOrder).toEqual(['stage-main', 'yard']));
    await vi.waitFor(() => expect(ids(engine.projectStore, 'yard')).toEqual(['well']));
    expect(ids(engine.projectStore)).toEqual(ids(store));
  });
});
