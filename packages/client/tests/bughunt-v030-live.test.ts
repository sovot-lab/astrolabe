import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLiveSync, createFlatTerrainData, createTwoRoomCryptFixture, encodeTerrainBlob, ProjectStore, type StageScene } from '@astrolabe/core';
import { attachBlobs } from '@astrolabe/spatial';
import { connectLiveBridge } from '../src/studio/liveClient.ts';

type Listener = (ev: { type: string; data?: string }) => void;

function installDesktopBridge() {
  const sent: Array<Record<string, any>> = [];
  let listener: Listener = () => undefined;
  (globalThis as unknown as { window: unknown }).window = {
    astrolabeLive: {
      connect: async () => true,
      disconnect: async () => true,
      send: async (data: string) => void sent.push(JSON.parse(data)),
      onEvent: (cb: Listener) => {
        listener = cb;
        return () => undefined;
      },
    },
  };
  return { sent, emit: (msg: unknown) => listener({ type: 'message', data: JSON.stringify(msg) }) };
}

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

const URL_WITH_TOKEN = 'ws://127.0.0.1:1/?token=t';

function landStage(store: ProjectStore, hash: string): StageScene {
  const stage = structuredClone(store.currentStage);
  stage.environment.ground = {
    mode: 'land',
    config: { terrainFile: 'terrain/main.alnd', gridX: 9, gridZ: 9, origin: [-8, -8], cellSize: 2, baseY: 0, splatPalette: [] },
    terrainBlobHash: hash,
  };
  return stage;
}

describe('C-P1-01 client blob intake', () => {
  it('stores verified blobs before applying the stage, and refuses a tampered blob', async () => {
    const bridge = installDesktopBridge();
    const client = new ProjectStore(createTwoRoomCryptFixture());
    const agent = new ProjectStore(structuredClone(client.snapshot));
    const rejected: string[] = [];
    connectLiveBridge(URL_WITH_TOKEN, client, () => undefined, undefined, undefined, undefined, (e) => void rejected.push(e));
    const agentBlobs = agent.blobs;
    const hash = await agentBlobs.put(encodeTerrainBlob(createFlatTerrainData(9, 9, 2, 1)));
    agent.applyStageSync(landStage(agent, hash), 'Agent land', { origin: 'agent' });
    const msg = attachBlobs(buildLiveSync(agent.snapshot, { type: 'doc_transact', label: 'Agent land', origin: 'agent', revision: 4, activeStageId: agent.currentStageId, stageId: agent.currentStageId }), agentBlobs, new Set());
    bridge.emit(msg);
    await vi.waitFor(() => expect(client.blobs.has(hash)).toBe(true));
    const g = client.currentStage.environment.ground;
    expect(g.mode === 'land' && g.terrainBlobHash).toBe(hash);

    const clean = new ProjectStore(createTwoRoomCryptFixture());
    const fresh = installDesktopBridge();
    connectLiveBridge(URL_WITH_TOKEN, clean, () => undefined, undefined, undefined, undefined, (e) => void rejected.push(e));
    const tampered = { ...msg, blobs: { [hash]: Buffer.from('tampered').toString('base64') } };
    fresh.emit(tampered);
    await vi.waitFor(() => expect(rejected.length).toBe(1));
    expect(rejected[0]).toMatch(/SHA-256/);
    expect(clean.blobs.has(hash)).toBe(false);
    expect(clean.currentStage.environment.ground.mode).not.toBe('land');
  });
});

describe('C-P1-36 and C-P1-01 outgoing human syncs', () => {
  it('carries the agent project id and revision, new blobs once, and stage deletions', async () => {
    const bridge = installDesktopBridge();
    const client = new ProjectStore(createTwoRoomCryptFixture());
    const agent = new ProjectStore(structuredClone(client.snapshot));
    agent.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
    const agentId = 'agent-project-id';
    const agentProject = { ...agent.snapshot, id: agentId };
    connectLiveBridge(URL_WITH_TOKEN, client, () => undefined);
    for (const stageId of agent.snapshot.stageOrder) {
      bridge.emit(buildLiveSync(agentProject, { type: 'doc_replace', label: 'Agent snapshot', origin: 'agent', revision: 7, activeStageId: agent.currentStageId, stageId }));
    }
    await vi.waitFor(() => expect(client.snapshot.stageOrder).toContain('yard'));

    const hash = await client.blobs.put(encodeTerrainBlob(createFlatTerrainData(9, 9, 2, 2)));
    client.applyStageSync(landStage(client, hash), 'Sculpt', { origin: 'human' });
    const first = bridge.sent.at(-1)!;
    expect(first.type).toBe('human_sync');
    expect(first.projectId).toBe(agentId);
    expect(first.revision).toBe(7);
    expect(Object.keys(first.blobs)).toEqual([hash]);

    client.transactStage('Nudge', (d: StageScene) => void (d.name = 'Renamed'), { origin: 'human' });
    expect(bridge.sent.at(-1)!.blobs).toBeUndefined();
    expect(bridge.sent.at(-1)!.blobRefs).toEqual([hash]);

    client.deleteStage('yard');
    expect(bridge.sent.at(-1)!.removedStageIds).toEqual(['yard']);
  });
});

describe('C-P1-39 undo of an agent edit reaches the agent', () => {
  it('forwards the undo as a human sync that restores the agent state', async () => {
    const bridge = installDesktopBridge();
    const client = new ProjectStore(createTwoRoomCryptFixture());
    const agent = new ProjectStore(structuredClone(client.snapshot));
    const stageId = agent.currentStageId;
    connectLiveBridge(URL_WITH_TOKEN, client, () => undefined);
    const before = agent.currentStage.name;
    agent.transactStage('Agent rename', (d: StageScene) => void (d.name = 'Agent Name'), { origin: 'agent' });
    bridge.emit(buildLiveSync(agent.snapshot, { type: 'doc_transact', label: 'Agent rename', origin: 'agent', revision: 2, activeStageId: stageId, stageId }));
    await vi.waitFor(() => expect(client.currentStage.name).toBe('Agent Name'));
    expect(bridge.sent).toHaveLength(0);

    expect(client.undo()).toBe(true);
    const sync = bridge.sent.at(-1)!;
    expect(sync.type).toBe('human_sync');
    expect(sync.stage.name).toBe(before);
    agent.applyStageSync(sync.stage, sync.label, { origin: 'human' });
    expect(agent.currentStage.name).toBe(before);
  });
});
