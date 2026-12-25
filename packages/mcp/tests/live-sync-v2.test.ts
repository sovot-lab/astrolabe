import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  buildLiveSync,
  canonicalJson,
  createTwoRoomCryptFixture,
  ProjectStore,
  type StageScene,
} from '@astrolabe/core';
import { AstrolabeAgentEngine, AstrolabeLiveBridge, LIVE_FORMAT, parseStageSync, type LiveStageSync } from '../src/index.ts';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function waitFor(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** An engine holding a two-stage project, plus a connected human client socket that records broadcasts. */
async function twoStageSession() {
  const bridge = await AstrolabeLiveBridge.start(0);
  const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });
  engine.projectStore.createStage({ id: 'yard', name: 'Yard', kind: 'outdoor_parcel', switchTo: false });
  const ws = new WebSocket(bridge.url);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const inbox: LiveStageSync[] = [];
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as { type?: string };
    if (msg.type === 'doc_replace' || msg.type === 'doc_transact') inbox.push(msg as LiveStageSync);
  });
  cleanups.push(async () => {
    ws.close();
    await bridge.close();
  });
  return { bridge, engine, ws, inbox, mainId: engine.projectStore.currentStageId };
}

describe('astrolabe-live/2 stage-scoped sync', () => {
  it('syncs a human edit on Stage B and an agent edit on Stage A without losing either stage', async () => {
    const { engine, ws, inbox, mainId } = await twoStageSession();
    const human = new ProjectStore(structuredClone(engine.projectStore.snapshot));
    const mainNodesBefore = Object.keys(engine.projectStore.snapshot.stages[mainId]!.nodes);

    human.switchStage('yard');
    human.transactStage('Human well', (draft: StageScene) => {
      draft.nodes['yard-well'] = {
        id: 'yard-well',
        parentId: null,
        name: 'Yard Well',
        kind: 'flat',
        t: [2, 0, 2],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'flat', textureArchive: 210, textureRecord: 1 }],
      };
      draft.rootOrder.push('yard-well');
      draft.children['yard-well'] = [];
    });
    const humanSync = buildLiveSync(human.snapshot, {
      type: 'human_sync',
      label: 'Human well',
      origin: 'human',
      revision: human.version,
      activeStageId: 'yard',
      stageId: 'yard',
    });
    expect(humanSync.format).toBe(LIVE_FORMAT);
    ws.send(JSON.stringify(humanSync));
    await waitFor(() => Boolean(engine.projectStore.snapshot.stages.yard?.nodes['yard-well']), 'the human sync to land');
    expect(engine.projectStore.currentStageId).toBe(mainId);
    expect(engine.projectStore.getHistoryEntries('yard').at(-1)).toEqual({ label: 'Human well', origin: 'human' });
    expect(inbox).toHaveLength(0);

    await engine.callTool('add_prim', { name: 'Agent Pillar', expectedRevision: engine.revision });
    await waitFor(() => inbox.length > 0, 'the agent broadcast');
    const agentSync = inbox.at(-1)!;
    const parsed = parseStageSync(agentSync);
    expect(parsed.ok).toBe(true);
    expect(agentSync.stageId).toBe(mainId);
    expect(agentSync.stages.map((s) => s.id)).toEqual([mainId, 'yard']);
    expect(Object.keys(agentSync.stage.nodes)).not.toContain('yard-well');
    expect(human.applyStageSync(agentSync.stage, agentSync.label, { origin: 'agent', meta: agentSync.projectMeta })).toBe(true);

    for (const project of [engine.projectStore.snapshot, human.snapshot]) {
      expect(project.stages.yard!.nodes['yard-well']?.name).toBe('Yard Well');
      const mainNodes = Object.values(project.stages[mainId]!.nodes);
      expect(mainNodes.some((n) => n.name === 'Agent Pillar')).toBe(true);
      for (const id of mainNodesBefore) expect(project.stages[mainId]!.nodes[id]).toBeDefined();
    }
    expect(canonicalJson(human.snapshot.stages)).toBe(canonicalJson(engine.projectStore.snapshot.stages));
    expect(human.currentStageId).toBe('yard');
  });

  it('broadcasts the stage an agent edits even when it is not the active stage', async () => {
    const { engine, inbox, mainId } = await twoStageSession();
    engine.projectStore.transactStage('Agent yard rename', (draft) => {
      draft.name = 'Agent Yard';
    }, { origin: 'agent', stageId: 'yard' });
    await waitFor(() => inbox.length > 0, 'the agent broadcast');
    expect(inbox.at(-1)!.stageId).toBe('yard');
    expect(inbox.at(-1)!.activeStageId).toBe(mainId);
    expect(inbox.at(-1)!.stage.name).toBe('Agent Yard');
  });

  it('rejects unknown stage kinds and malformed syncs without mutating the engine or closing the bridge', async () => {
    const { bridge, engine, ws } = await twoStageSession();
    const before = canonicalJson(engine.projectStore.snapshot);
    const version = engine.revision;
    const valid = buildLiveSync(engine.projectStore.snapshot, {
      type: 'human_sync',
      label: 'Human probe',
      origin: 'human',
      revision: engine.revision,
      activeStageId: 'yard',
      stageId: 'yard',
    });
    const bad: Array<[unknown, RegExp | null]> = [
      [{ ...valid, stage: { ...valid.stage, kind: 'moon_base' }, stages: valid.stages.map((s) => (s.id === 'yard' ? { ...s, kind: 'moon_base' } : s)) }, /unknown kind 'moon_base'/],
      [{ ...valid, stage: { ...valid.stage, kind: 'moon_base' } }, /moon_base/],
      [{ ...valid, stageId: 'nowhere' }, /listed in stages/],
      [{ ...valid, stage: { ...valid.stage, id: 'other' } }, /stage.id must equal stageId/],
      [{ ...valid, format: 'astrolabe-live/1' }, null],
      [{ ...valid, origin: 'robot' }, /unknown origin/],
    ];
    for (const [msg, why] of bad) {
      bridge.lastRejectedSync = null;
      ws.send(JSON.stringify(msg));
      if (why) {
        await waitFor(() => bridge.lastRejectedSync !== null, `rejection matching ${why}`);
        expect(bridge.lastRejectedSync).toMatch(why);
      } else {
        await new Promise((r) => setTimeout(r, 30));
        expect(bridge.lastRejectedSync).toBeNull();
      }
    }
    ws.send('{not json');
    await new Promise((r) => setTimeout(r, 30));
    expect(canonicalJson(engine.projectStore.snapshot)).toBe(before);
    expect(engine.revision).toBe(version);
    expect(bridge.clientCount).toBe(1);

    const renamed = { ...valid, label: 'Human rename', stage: { ...valid.stage, name: 'Renamed Yard' } };
    ws.send(JSON.stringify(renamed));
    await waitFor(() => engine.projectStore.snapshot.stages.yard?.name === 'Renamed Yard', 'the valid sync after rejections');
  });
});
