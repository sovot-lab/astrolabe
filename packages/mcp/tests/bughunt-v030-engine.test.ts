import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';
import { createSerialDispatcher } from '../src/requestQueue.ts';

type Json = Record<string, any>;

async function call(engine: AstrolabeAgentEngine, name: string, args: Record<string, unknown> = {}): Promise<Json> {
  return (await engine.callTool(name, args)) as Json;
}

const prim = (name: string) => ({ name, shape: 'box', size: [1, 1, 1], t: [0, 0, 0] });

async function twoStageEngine(): Promise<AstrolabeAgentEngine> {
  const engine = new AstrolabeAgentEngine();
  await call(engine, 'create_stage', { id: 'b', name: 'Stage B', kind: 'dungeon', includeSpawn: false, switchTo: true });
  return engine;
}

const nodeNames = (engine: AstrolabeAgentEngine, stageId: string) =>
  Object.values(engine.projectStore.snapshot.stages[stageId]!.nodes).map((n) => n.name);

describe('C-P0-04 pipelined requests are serialized', () => {
  it('rejects the second of two pipelined writes made against the same revision', async () => {
    const engine = new AstrolabeAgentEngine();
    const dispatch = createSerialDispatcher(engine);
    const rev = engine.revision;
    const rpc = (id: number, name: string, args: Record<string, unknown>) =>
      dispatch(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }));
    const [a, b] = await Promise.all([
      rpc(1, 'batch_transact', { expectedRevision: rev, operations: [{ tool: 'add_prim', args: prim('A') }] }),
      rpc(2, 'add_prim', { expectedRevision: rev, ...prim('B') }),
    ]);
    const parse = (s: string | null) => JSON.parse(JSON.parse(s!).result.content[0].text) as Json;
    expect(parse(a).ok).toBe(true);
    expect(parse(b).error).toBe('REVISION_CONFLICT');
    expect(nodeNames(engine, engine.projectStore.currentStageId)).toEqual(['A']);
  });

  it('refuses to commit a batch when the host moved while it was staged', async () => {
    const engine = new AstrolabeAgentEngine();
    const rev = engine.revision;
    const batch = call(engine, 'batch_transact', { expectedRevision: rev, operations: [{ tool: 'add_prim', args: prim('A') }] });
    engine.projectStore.addNode({ id: 'human-1', parentId: null, name: 'Human', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] });
    const res = await batch;
    expect(res.error).toBe('REVISION_CONFLICT');
    expect(nodeNames(engine, engine.projectStore.currentStageId)).toEqual(['Human']);
  });
});

describe('C-P1-02 batch_transact keeps the active stage', () => {
  it('edits the active stage and leaves undo intact', async () => {
    const engine = await twoStageEngine();
    await call(engine, 'add_prim', prim('Seed'));
    const res = await call(engine, 'batch_transact', { operations: [{ tool: 'add_prim', args: prim('B2') }] });
    expect(res.ok).toBe(true);
    expect(engine.projectStore.currentStageId).toBe('b');
    expect(nodeNames(engine, 'b')).toEqual(['Seed', 'B2']);
    expect(nodeNames(engine, engine.projectStore.snapshot.entryStageId)).toEqual([]);
    expect(engine.projectStore.undo()).toBe(true);
    expect(nodeNames(engine, 'b')).toEqual(['Seed']);
  });
});

describe('C-P1-35 cross-stage batch_transact records history', () => {
  it('commits each changed stage with undo and broadcasts without replaceProject', async () => {
    const engine = await twoStageEngine();
    const entry = engine.projectStore.snapshot.entryStageId;
    const seen: string[] = [];
    engine.projectStore.subscribe((_p, _a, _l, _o, _t, stageId) => seen.push(String(stageId)));
    const res = await call(engine, 'batch_transact', {
      operations: [
        { tool: 'add_prim', args: prim('InB') },
        { tool: 'switch_stage', args: { stageId: entry } },
        { tool: 'add_prim', args: prim('InEntry') },
      ],
    });
    expect(res.ok).toBe(true);
    expect(nodeNames(engine, 'b')).toEqual(['InB']);
    expect(nodeNames(engine, entry)).toEqual(['InEntry']);
    expect(seen).toContain('b');
    expect(seen).toContain(entry);
    expect(engine.projectStore.undo(entry)).toBe(true);
    expect(engine.projectStore.undo('b')).toBe(true);
    expect(nodeNames(engine, 'b')).toEqual([]);
    expect(nodeNames(engine, entry)).toEqual([]);
  });
});

describe('C-P2-27 per-op expectedRevision inside batches', () => {
  it('rejects a per-op expectedRevision with a clear error and applies nothing', async () => {
    const engine = new AstrolabeAgentEngine();
    const res = await call(engine, 'batch_transact', {
      operations: [{ tool: 'add_prim', args: { ...prim('A'), expectedRevision: engine.revision } }],
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe('INVALID_BATCH_OP');
    expect(String(res.message)).toContain('expectedRevision');
    expect(nodeNames(engine, engine.projectStore.currentStageId)).toEqual([]);
  });
});

describe('C-P1-03 link_stage_portal is atomic', () => {
  it('rejects a bad returnPos before changing anything', async () => {
    const engine = await twoStageEngine();
    const entry = engine.projectStore.snapshot.entryStageId;
    const rev = engine.revision;
    await expect(
      call(engine, 'link_stage_portal', { sourceStageId: entry, targetStageId: 'b', returnPos: [1, 2] }),
    ).rejects.toThrow(/returnPos/);
    expect(engine.revision).toBe(rev);
    expect(nodeNames(engine, entry).filter((n) => n.startsWith('Portal') || n.startsWith('Arrival'))).toEqual([]);
  });
});

describe('Follow-up fixes for staged uid and snapshot toast labels', () => {
  it('advances host uid across batch_transact instead of restarting at 1', async () => {
    const engine = new AstrolabeAgentEngine();
    await call(engine, 'add_prim', prim('First'));
    const beforeUid = engine.uid;
    const batch = await call(engine, 'batch_transact', { operations: [{ tool: 'add_prim', args: prim('Second') }, { tool: 'add_prim', args: prim('Third') }] });
    expect(batch.ok).toBe(true);
    expect(engine.uid).toBeGreaterThanOrEqual(beforeUid + 2);
  });

  it('labels only the final active stage in liveSnapshot so connect emits one toast', async () => {
    const engine = await twoStageEngine();
    let captured: Array<{ stageId: string; label: string }> = [];
    engine.attachLiveBridge({
      blobs: null,
      snapshot: null,
      onHumanSync: () => () => undefined,
      broadcastSync: () => 0,
      lastRejectedSync: null,
    } as never);
    const bridge = engine.liveBridge as unknown as { snapshot: () => Array<{ stageId: string; label: string }> };
    captured = bridge.snapshot();
    expect(captured.length).toBe(2);
    expect(captured[0]!.label).toBe('');
    expect(captured[1]!.label).toBe('Agent snapshot');
    expect(captured[1]!.stageId).toBe(engine.projectStore.currentStageId);
  });
});

describe('Follow-up regressions: MCP replaceProject clears stale blobs and assets', () => {
  const blocksPath = process.env.ASTROLABE_ARENA2 ? path.join(process.env.ASTROLABE_ARENA2, 'BLOCKS.BSA') : '';

  it('clears projectStore.blobs on new_document and import_worlddata_json mode=new', async () => {
    const engine = new AstrolabeAgentEngine();
    await call(engine, 'sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 4, strength: 1 });
    expect(engine.projectStore.blobs.keys().length).toBeGreaterThan(0);

    await call(engine, 'new_document', { title: 'Fresh Blank' });
    expect(engine.projectStore.blobs.keys()).toEqual([]);
    expect(engine.projectStore.snapshot.assets).toEqual({});

    await call(engine, 'sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 4, strength: 1 });
    expect(engine.projectStore.blobs.keys().length).toBeGreaterThan(0);

    const sampleRdb = {
      Name: 'FRESH001.RDB',
      Index: 1,
      Position: 100,
      RdbBlock: { ModelReferenceList: [], ObjectRootList: [{ RdbObjects: [] }] },
    };
    const res = await call(engine, 'import_worlddata_json', { json: sampleRdb, filename: 'FRESH001.RDB.json', mode: 'new' });
    expect(res.ok).toBe(true);
    expect(engine.projectStore.blobs.keys()).toEqual([]);
    expect(engine.projectStore.snapshot.assets).toEqual({});
  });

  it.skipIf(!blocksPath || !fs.existsSync(blocksPath))('clears blobs and assets on load_classic_rmb_block with replaceProject=true', async () => {
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));
    const firstRmb = bsa.entries.find((e) => e.name.toUpperCase().endsWith('.RMB'))!.name;
    const engine = new AstrolabeAgentEngine({ blocksBsa: bsa });
    const sculpted = await call(engine, 'sculpt_terrain', { mode: 'raise', x: 0, z: 0, radiusM: 4, strength: 1 });
    const hash = String(sculpted.terrainBlobHash);
    const seeded = structuredClone(engine.projectStore.snapshot);
    seeded.assets[hash] = { hash, kind: 'land', byteLength: engine.projectStore.blobs.get(hash)!.byteLength, label: 'old-land' };
    engine.projectStore.replaceProject(seeded, 'Seed asset manifest');
    expect(engine.projectStore.blobs.keys().length).toBeGreaterThan(0);
    expect(Object.keys(engine.projectStore.snapshot.assets).length).toBeGreaterThan(0);

    const res = await call(engine, 'load_classic_rmb_block', { blockName: firstRmb, replaceProject: true });
    expect(res.ok).toBe(true);
    expect(engine.projectStore.blobs.keys()).toEqual([]);
    expect(engine.projectStore.snapshot.assets).toEqual({});
    expect(engine.projectStore.snapshot.id).toBe(`rmb-${firstRmb.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
  });
});
