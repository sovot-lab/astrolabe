import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildLiveSync, type StageScene } from '@astrolabe/core';
import { AstrolabeAgentEngine, AstrolabeLiveBridge } from '@astrolabe/mcp';

const CLI_PATH = path.resolve(__dirname, '../dist/cli.js');

describe('Wave 1 MCP CLI, optimistic revision locks, and two-way human sync', () => {
  it('spawns built packages/mcp/dist/cli.js from an external cwd with auto live bridge', async () => {
    expect(fs.existsSync(CLI_PATH)).toBe(true);
    const externalCwd = path.resolve(__dirname, '../../../exports');

    const child = spawn(process.execPath, [CLI_PATH], {
      cwd: externalCwd,
      env: { ...process.env, ASTROLABE_LIVE_PORT: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    try {
      const wsUrl = await new Promise<string>((resolve, reject) => {
        let stderr = '';
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for live bridge stderr: ${stderr}`)), 8000);
        child.stderr.on('data', (chunk) => {
          stderr += String(chunk);
          const match = /listening on (ws:\/\/127\.0\.0\.1:\d+\S*)\r?\n/.exec(stderr);
          if (match) {
            clearTimeout(timer);
            resolve(match[1]!);
          }
        });
        child.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const rl = readline.createInterface({ input: child.stdout });
      const nextJson = () =>
        new Promise<Record<string, unknown>>((resolve) => {
          rl.once('line', (line) => resolve(JSON.parse(line) as Record<string, unknown>));
        });

      // Verify clean stdout JSON-RPC initialize and tools/list from outside repo root.
      const p1 = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
      const initRes = await p1;
      expect((initRes.result as { serverInfo: { name: string } }).serverInfo.name).toBe('astrolabe-mcp');
      expect((initRes.result as { serverInfo: { version: string } }).serverInfo.version).toBe('0.1.0');
      expect(new URL(wsUrl).searchParams.get('token')).toMatch(/^[0-9a-f]{64}$/);

      const p2 = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
      const listRes = await p2;
      const tools = (listRes.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> }).tools;
      expect(tools.length).toBeGreaterThanOrEqual(29);
      expect(tools.find((t) => t.name === 'add_prim')?.inputSchema.properties?.expectedRevision).toBeDefined();

      // Test optimistic revision conflict and human_sync survival over the live bridge.
      const p3 = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'doc_summary', arguments: {} } })}\n`);
      const sumRes = await p3;
      const summary = JSON.parse((sumRes.result as { content: Array<{ text: string }> }).content[0]!.text);
      expect(typeof summary.revision).toBe('number');

      const p4 = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'add_prim', arguments: { name: 'Stale', expectedRevision: summary.revision - 1 } } })}\n`);
      const conflictRes = await p4;
      const conflictPayload = JSON.parse((conflictRes.result as { content: Array<{ text: string }> }).content[0]!.text);
      expect(conflictPayload.ok).toBe(false);
      expect(conflictPayload.error).toBe('REVISION_CONFLICT');

      const ws = new WebSocket(wsUrl);
      const inbox: Array<Record<string, unknown>> = [];
      // The bridge sends an 'Agent snapshot' on connect; only later broadcasts count here.
      ws.on('message', (data) => {
        const msg = JSON.parse(String(data)) as Record<string, unknown>;
        if (msg.label !== 'Agent snapshot') inbox.push(msg);
      });
      await new Promise<void>((resolve) => ws.once('open', () => resolve()));
      const nextBroadcast = async (count: number) => {
        for (let i = 0; i < 100 && inbox.length < count; i++) await new Promise((r) => setTimeout(r, 20));
        return inbox[count - 1]!;
      };

      // Pull the agent's stage over the wire, edit it as the human, and send it back as live/2 human_sync.
      const pSeed = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 40, method: 'tools/call', params: { name: 'add_prim', arguments: { name: 'Agent Seed' } } })}\n`);
      await pSeed;
      const seed = await nextBroadcast(1);
      expect(seed.format).toBe('astrolabe-live/2');
      expect(seed.origin).toBe('agent');
      const humanStage = structuredClone(seed.stage) as StageScene;
      humanStage.nodes['human-altar-note'] = {
        id: 'human-altar-note',
        parentId: null,
        name: 'Human Placed Note',
        kind: 'flat',
        t: [10, 0, 10],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'flat', textureArchive: 210, textureRecord: 1 }],
      };
      humanStage.rootOrder.push('human-altar-note');
      humanStage.children['human-altar-note'] = [];
      ws.send(JSON.stringify({ ...seed, type: 'human_sync', origin: 'human', label: 'Human note', revision: 99, stage: humanStage }));

      // Wait briefly for human_sync processing then issue an agent tool call and verify human edit survives.
      await new Promise((r) => setTimeout(r, 80));
      const p5 = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'add_prim', arguments: { name: 'Agent Post-Human Pillar' } } })}\n`);
      await p5;

      const p6 = nextJson();
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'list_nodes', arguments: {} } })}\n`);
      const listNodesRes = await p6;
      const nodes = JSON.parse((listNodesRes.result as { content: Array<{ text: string }> }).content[0]!.text) as Array<{ id: string }>;
      expect(nodes.some((n) => n.id === 'human-altar-note')).toBe(true);

      const broadcastPayload = await nextBroadcast(2);
      expect(broadcastPayload.origin).toBe('agent');
      expect(Object.keys((broadcastPayload.stage as StageScene).nodes)).toContain('human-altar-note');
      ws.close();
      rl.close();
    } finally {
      child.kill();
    }
  });

  it('tracks human vs agent origin in engine history during two-way sync', async () => {
    const bridge = await AstrolabeLiveBridge.start(0);
    const engine = new AstrolabeAgentEngine({ liveBridge: bridge });
    const project = { ...engine.projectStore.snapshot, title: 'Human Renamed Crypt' };
    const stageId = engine.projectStore.currentStageId;
    engine.syncFromHuman(
      buildLiveSync(project, { type: 'human_sync', label: 'Human rename', origin: 'human', revision: 0, activeStageId: stageId, stageId }),
    );
    expect(engine.projectStore.snapshot.title).toBe('Human Renamed Crypt');
    await engine.callTool('add_prim', { name: 'Agent Stone', expectedRevision: engine.revision });

    const history = engine.projectStore.getHistoryEntries();
    expect(history.at(-2)).toEqual({ label: 'Human rename', origin: 'human' });
    expect(history.at(-1)?.origin).toBe('agent');
    await bridge.close();
  });
});
