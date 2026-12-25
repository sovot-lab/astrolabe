// @vitest-environment happy-dom
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalJson, createTwoRoomCryptFixture, type ProjectStore } from '@astrolabe/core';
import { AstrolabeAgentEngine, AstrolabeLiveBridge } from '@astrolabe/mcp';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { click, dialogOpen, firstNodeId, makeShell } from './support/shellHarness.ts';

// The happy-dom environment would pick the browser stub of ws, so load the node build.
const WebSocket = createRequire(import.meta.url)('ws') as typeof import('ws').default;

/** The same forwarding the desktop main process does through window.astrolabeLive. */
function installLiveDesktop(): void {
  let ws: InstanceType<typeof WebSocket> | null = null;
  let emit: (ev: { type: string; data?: string }) => void = () => {};
  (window as unknown as Record<string, unknown>).astrolabeLive = {
    connect: async (url: string) => {
      ws = new WebSocket(url);
      ws.on('open', () => emit({ type: 'open' }));
      ws.on('close', () => emit({ type: 'close' }));
      ws.on('message', (d) => emit({ type: 'message', data: String(d) }));
      return true;
    },
    disconnect: async () => (ws?.close(), true),
    send: async (d: string) => (ws?.send(d), true),
    onEvent: (cb: typeof emit) => {
      emit = cb;
      return () => { emit = () => {}; };
    },
  };
}

const shape = (store: ProjectStore): string[] =>
  store.snapshot.stageOrder.map((id) => {
    const s = store.snapshot.stages[id]!;
    return `${id}:${Object.values(s.nodes).map((n) => n.name).sort().join(',')}`;
  }).sort();

let bridge: AstrolabeLiveBridge;
let shell: AstrolabeV2Shell;

beforeEach(async () => {
  localStorage.clear();
  installLiveDesktop();
  bridge = await AstrolabeLiveBridge.start(0);
  shell = await makeShell();
});
afterEach(async () => {
  shell.liveHandle?.close();
  await bridge.close();
});

const connected = (): Promise<void> => vi.waitFor(() => expect(bridge.clientCount).toBe(1));
const blankAgent = (): AstrolabeAgentEngine => new AstrolabeAgentEngine({ liveBridge: bridge });
const cryptAgent = (): AstrolabeAgentEngine => new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });
const reconnect = async (): Promise<void> => {
  shell.disconnectLiveBridge();
  await vi.waitFor(() => expect(bridge.clientCount).toBe(0));
  shell.connectLiveBridge(bridge.url);
  await connected();
};
const noDialog = (): boolean => document.querySelector('.ask-dialog-overlay') === null;

/** A project of its own: a different id, one named node in the main stage, and a second stage. */
function buildLocalProject(): void {
  shell.createNewBlankDungeon();
  shell.createNewStage('dungeon', 'Annex');
  shell.switchStage('stage-main');
  shell.store.addNode({ id: 'mine', parentId: null, name: 'Mine', kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] });
}

describe('mcp-1 connecting never replaces local work without consent', () => {
  it('keeps the local project and sends it to an untouched blank agent', async () => {
    const agent = blankAgent();
    buildLocalProject();
    const before = shape(shell.store);
    shell.connectLiveBridge(bridge.url);
    await vi.waitFor(() => expect(shape(agent.projectStore)).toEqual(before));
    expect(shape(shell.store)).toEqual(before);
    expect(noDialog()).toBe(true);

    await agent.callTool('add_light', { t: [0, 2, 0] });
    await vi.waitFor(() => expect(Object.keys(shell.store.snapshot.stages['stage-main']!.nodes)).toHaveLength(2));
    shell.store.updateNode('mine', { name: 'Renamed here' });
    await vi.waitFor(() => expect(agent.projectStore.snapshot.stages['stage-main']!.nodes.mine?.name).toBe('Renamed here'));

    await reconnect();
    await agent.callTool('add_light', { t: [1, 2, 0] });
    await vi.waitFor(() => expect(Object.keys(shell.store.snapshot.stages['stage-main']!.nodes)).toHaveLength(3));
    expect(noDialog()).toBe(true);
  });

  it('asks when both hold different projects, and keeps either side on request', async () => {
    const agent = cryptAgent();
    buildLocalProject();
    const before = shape(shell.store);
    shell.connectLiveBridge(bridge.url);
    await dialogOpen();
    expect(shape(shell.store)).toEqual(before);
    click('ask-dialog-cancel');
    await vi.waitFor(() => expect(bridge.clientCount).toBe(0));
    expect(shape(shell.store)).toEqual(before);
    expect(shell.liveStatus).toBe('disconnected');

    shell.connectLiveBridge(bridge.url);
    await dialogOpen();
    click('ask-dialog-local');
    await vi.waitFor(() => expect(shape(agent.projectStore)).toEqual(before));
    expect(shape(shell.store)).toEqual(before);
  });

  it('takes the agent project when chosen', async () => {
    const agent = cryptAgent();
    buildLocalProject();
    shell.connectLiveBridge(bridge.url);
    await dialogOpen();
    click('ask-dialog-agent');
    await vi.waitFor(() => expect(shell.store.snapshot.stages['stage-main']!.nodes).toHaveProperty('room-b-shrine'));
    expect(canonicalJson(shell.store.snapshot.stages['stage-main'])).toBe(canonicalJson(agent.projectStore.snapshot.stages['stage-main']));
  });

  it('takes the agent project without asking when the local one is blank', async () => {
    cryptAgent();
    shell.createNewBlankDungeon();
    shell.connectLiveBridge(bridge.url);
    await vi.waitFor(() => expect(shell.store.activeDoc.nodes).toHaveProperty('room-b-shrine'));
    expect(noDialog()).toBe(true);
  });

  it('reconnects to the same project without asking, in both directions', async () => {
    const agent = cryptAgent();
    shell.connectLiveBridge(bridge.url);
    await connected();
    const id = firstNodeId(shell);
    shell.store.updateNode(id, { name: 'Shared edit' });
    await vi.waitFor(() => expect(agent.projectStore.activeDoc.nodes[id]!.name).toBe('Shared edit'));

    shell.disconnectLiveBridge();
    await vi.waitFor(() => expect(bridge.clientCount).toBe(0));
    shell.store.updateNode(id, { name: 'Offline here' });
    shell.connectLiveBridge(bridge.url);
    await vi.waitFor(() => expect(agent.projectStore.activeDoc.nodes[id]!.name).toBe('Offline here'));

    shell.disconnectLiveBridge();
    await vi.waitFor(() => expect(bridge.clientCount).toBe(0));
    await agent.callTool('add_light', { t: [1, 2, 0] });
    const count = Object.keys(agent.projectStore.activeDoc.nodes).length;
    shell.connectLiveBridge(bridge.url);
    await vi.waitFor(() => expect(Object.keys(shell.store.activeDoc.nodes)).toHaveLength(count));
    expect(noDialog()).toBe(true);
  });
});
