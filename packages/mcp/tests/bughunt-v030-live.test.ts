import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildLiveSync, createFlatTerrainData, createTwoRoomCryptFixture, encodeTerrainBlob, type StageScene } from '@astrolabe/core';
import { attachBlobs } from '@astrolabe/spatial';
import { AstrolabeAgentEngine, AstrolabeLiveBridge, type LiveStageSync } from '../src/index.ts';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function connect(bridge: AstrolabeLiveBridge) {
  const ws = new WebSocket(bridge.url);
  const inbox: LiveStageSync[] = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as LiveStageSync;
    if (msg.type === 'doc_replace' || msg.type === 'doc_transact') inbox.push(msg);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  cleanups.push(() => void ws.close());
  return { ws, inbox };
}

async function landSession() {
  const bridge = await AstrolabeLiveBridge.start(0);
  cleanups.push(() => bridge.close());
  const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });
  const land = createFlatTerrainData(9, 9, 2, 0);
  const bytes = encodeTerrainBlob(land);
  const hash = await engine.projectStore.blobs.put(bytes);
  engine.projectStore.transactStage('seed land', (draft: StageScene) => {
    draft.environment.ground = {
      mode: 'land',
      config: { terrainFile: 'terrain/main.alnd', gridX: 9, gridZ: 9, origin: [-8, -8], cellSize: 2, baseY: 0, splatPalette: [] },
      terrainBlobHash: hash,
    };
  }, { origin: 'agent' });
  return { bridge, engine, hash, bytes };
}

describe('C-P1-01 live blob transfer', () => {
  it('sends terrain bytes with the stage and ingests verified human blobs', async () => {
    const { bridge, engine, hash, bytes } = await landSession();
    const { ws, inbox } = await connect(bridge);
    await waitFor(() => inbox.length > 0, 'the connect snapshot');
    const landMsg = inbox.find((m) => m.blobRefs?.includes(hash))!;
    expect(Buffer.from(landMsg.blobs![hash]!, 'base64').equals(Buffer.from(bytes))).toBe(true);

    const mainId = engine.projectStore.currentStageId;
    const edited = createFlatTerrainData(9, 9, 2, 3);
    const humanBlobs = new (engine.projectStore.blobs.constructor as new () => typeof engine.projectStore.blobs)();
    const newHash = await humanBlobs.put(encodeTerrainBlob(edited));
    const project = structuredClone(engine.projectStore.snapshot);
    const ground = project.stages[mainId]!.environment.ground;
    if (ground.mode !== 'land') throw new Error('expected land ground');
    ground.terrainBlobHash = newHash;
    const base = buildLiveSync(project, { type: 'human_sync', label: 'Sculpt', origin: 'human', revision: bridge.lastSentRevision, activeStageId: mainId, stageId: mainId });
    ws.send(JSON.stringify(attachBlobs(base, humanBlobs, new Set())));
    await waitFor(() => engine.projectStore.blobs.has(newHash), 'the human blob');
    const g = engine.projectStore.snapshot.stages[mainId]!.environment.ground;
    expect(g.mode === 'land' && g.terrainBlobHash).toBe(newHash);
  });

  it('rejects a human stage whose blob bytes fail the hash check', async () => {
    const { bridge, engine, hash } = await landSession();
    const { ws } = await connect(bridge);
    const mainId = engine.projectStore.currentStageId;
    const project = structuredClone(engine.projectStore.snapshot);
    const fake = 'ab'.repeat(32);
    const ground = project.stages[mainId]!.environment.ground;
    if (ground.mode !== 'land') throw new Error('expected land ground');
    ground.terrainBlobHash = fake;
    const msg = { ...buildLiveSync(project, { type: 'human_sync', label: 'Forged', origin: 'human', revision: bridge.lastSentRevision, activeStageId: mainId, stageId: mainId }), blobRefs: [fake], blobs: { [fake]: Buffer.from('not the right bytes').toString('base64') } };
    ws.send(JSON.stringify(msg));
    await waitFor(() => bridge.lastRejectedSync !== null, 'the rejection');
    expect(bridge.lastRejectedSync).toMatch(/SHA-256/);
    const g = engine.projectStore.snapshot.stages[mainId]!.environment.ground;
    expect(g.mode === 'land' && g.terrainBlobHash).toBe(hash);
  });

  it('rejects a human stage that references a blob nobody sent', async () => {
    const { bridge, engine } = await landSession();
    const { ws } = await connect(bridge);
    const mainId = engine.projectStore.currentStageId;
    const project = structuredClone(engine.projectStore.snapshot);
    const ghost = 'cd'.repeat(32);
    const msg = { ...buildLiveSync(project, { type: 'human_sync', label: 'Ghost', origin: 'human', revision: bridge.lastSentRevision, activeStageId: mainId, stageId: mainId }), blobRefs: [ghost] };
    ws.send(JSON.stringify(msg));
    await waitFor(() => bridge.lastRejectedSync !== null, 'the rejection');
    expect(bridge.lastRejectedSync).toMatch(/missing/);
  });
});

describe('C-P1-34 malformed frames', () => {
  it('survives an unmasked frame from an authenticated socket and keeps serving', async () => {
    const bridge = await AstrolabeLiveBridge.start(0);
    cleanups.push(() => bridge.close());
    const sock = net.connect(bridge.port, '127.0.0.1');
    cleanups.push(() => void sock.destroy());
    await new Promise<void>((r) => sock.once('connect', () => r()));
    sock.write(`GET /?token=${encodeURIComponent(bridge.token)} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    await new Promise<void>((r) => sock.once('data', () => r()));
    sock.write(Buffer.from([0x81, 0x02, 0x68, 0x69]));
    await new Promise((r) => setTimeout(r, 100));
    const { ws } = await connect(bridge);
    expect(ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe('C-P1-36 connect snapshot and stale or foreign syncs', () => {
  it('pushes every stage on connect', async () => {
    const { bridge, engine } = await landSession();
    engine.projectStore.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
    const { inbox } = await connect(bridge);
    await waitFor(() => inbox.length >= 2, 'the snapshot');
    expect(new Set(inbox.map((m) => m.stageId))).toEqual(new Set(engine.projectStore.snapshot.stageOrder));
    expect(inbox.every((m) => m.revision === engine.revision)).toBe(true);
  });

  it('refuses a foreign project id and a stale base revision, and records why', async () => {
    const { bridge, engine } = await landSession();
    const { ws } = await connect(bridge);
    const mainId = engine.projectStore.currentStageId;
    const project = structuredClone(engine.projectStore.snapshot);
    project.stages[mainId]!.name = 'Hijacked';
    const send = (over: object) => ws.send(JSON.stringify({ ...buildLiveSync(project, { type: 'human_sync', label: 'Probe', origin: 'human', revision: bridge.lastSentRevision, activeStageId: mainId, stageId: mainId }), ...over }));
    send({ projectId: 'foreign-project-id' });
    await waitFor(() => bridge.lastRejectedSync !== null, 'the foreign rejection');
    expect(bridge.lastRejectedSync).toMatch(/foreign-project-id/);
    bridge.lastRejectedSync = null;
    send({ revision: 0 });
    await waitFor(() => bridge.lastRejectedSync !== null, 'the stale rejection');
    expect(bridge.lastRejectedSync).toMatch(/revision/);
    expect(engine.projectStore.snapshot.stages[mainId]!.name).not.toBe('Hijacked');
  });

  it('reconciles stages deleted on either side', async () => {
    const { bridge, engine } = await landSession();
    engine.projectStore.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
    const { ws, inbox } = await connect(bridge);
    await waitFor(() => inbox.length >= 2, 'the snapshot');
    const mainId = engine.projectStore.currentStageId;
    inbox.length = 0;

    engine.projectStore.deleteStage('yard', { origin: 'agent' });
    await waitFor(() => inbox.length > 0, 'the deletion broadcast');
    expect(inbox.at(-1)!.removedStageIds).toEqual(['yard']);

    engine.projectStore.createStage({ id: 'cellar', name: 'Cellar', kind: 'dungeon', switchTo: false });
    await waitFor(() => inbox.length > 1, 'the create broadcast');
    const project = structuredClone(engine.projectStore.snapshot);
    delete project.stages.cellar;
    project.stageOrder = project.stageOrder.filter((id) => id !== 'cellar');
    const msg = { ...buildLiveSync(project, { type: 'human_sync', label: 'Delete stage cellar', origin: 'human', revision: bridge.lastSentRevision, activeStageId: mainId, stageId: mainId }), removedStageIds: ['cellar'] };
    ws.send(JSON.stringify(msg));
    await waitFor(() => !engine.projectStore.snapshot.stages.cellar, 'the human deletion');
    expect(engine.projectStore.snapshot.stageOrder).toEqual([mainId]);
  });
});
