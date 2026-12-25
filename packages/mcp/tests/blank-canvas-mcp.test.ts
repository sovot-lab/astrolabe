import { describe, expect, it } from 'vitest';
import { degToFileRot } from '@astrolabe/core';
import { AstrolabeAgentEngine, handleJsonRpcRequest } from '../src/index.ts';

describe('MCP blank canvas and modular ARCH3D building tools', () => {
  it('registers new_document, add_arch_model, add_spawn, add_exit, add_light, and set_view_mode.libraryTab', async () => {
    const engine = new AstrolabeAgentEngine();
    const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (res?.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> }).tools;

    for (const expected of ['new_document', 'add_arch_model', 'add_spawn', 'add_exit', 'add_light']) {
      expect(tools.some((t) => t.name === expected)).toBe(true);
    }

    const svm = tools.find((t) => t.name === 'set_view_mode');
    expect(svm?.inputSchema.properties?.libraryTab).toBeDefined();
  });

  it('builds a playable scratch ARCH3D dungeon from a zero-node blank canvas and compiles cleanly', async () => {
    const engine = new AstrolabeAgentEngine();

    const blank = (await engine.callTool('new_document', {
      title: 'The Crypt of Broken Ash',
      author: 'Astrolabe Builder',
      assetMode: 'fallback',
      authoringMode: 'dungeonAndScenario',
    })) as { ok: boolean; nodeCount: number; title: string };

    expect(blank.ok).toBe(true);
    expect(blank.nodeCount).toBe(0);
    expect(engine.projectStore.activeDoc.rootOrder).toHaveLength(0);
    expect(engine.projectStore.activeDoc.stage.entranceBlock).toBe('NBF00001.RDB');

    const alcove = (await engine.callTool('add_arch_model', {
      modelId: 67014,
      name: 'Entrance Alcove',
      description: 'C08',
      t: [16, 0, 12.8],
      rDeg: [0, 0, 0],
    })) as { ok: boolean; nodeId: string };
    expect(alcove.ok).toBe(true);

    const turn = (await engine.callTool('add_arch_model', {
      modelId: 67009,
      name: 'Corner Turn',
      description: 'C0I',
      t: [16, 0, 19.2],
      rDeg: [0, -90, 0],
      parentId: alcove.nodeId,
    })) as { ok: boolean; nodeId: string };
    expect(turn.ok).toBe(true);
    expect(engine.projectStore.activeDoc.nodes[turn.nodeId]?.r).toEqual(degToFileRot([0, -90, 0]));

    const spawn = (await engine.callTool('add_spawn', {
      t: [16, 0.05, 11.6],
      parentId: alcove.nodeId,
    })) as { ok: boolean; nodeId: string };
    const exit = (await engine.callTool('add_exit', {
      t: [16, 0.05, 9.9],
      parentId: alcove.nodeId,
    })) as { ok: boolean; nodeId: string };
    const light = (await engine.callTool('add_light', {
      t: [16, 2.4, 12.8],
      radius: 360,
      color: '#ffa84c',
      parentId: alcove.nodeId,
    })) as { ok: boolean; nodeId: string };

    expect(spawn.ok && exit.ok && light.ok).toBe(true);
    expect(engine.projectStore.activeDoc.nodes[spawn.nodeId]?.components[0]).toEqual({
      kind: 'spawn',
      tag: 'start',
      isStarting: true,
    });
    expect(engine.projectStore.activeDoc.nodes[exit.nodeId]?.components[0]).toEqual({
      kind: 'exit',
      tag: 'exit',
    });

    const play = (await engine.callTool('check_playability', {})) as { ok: boolean; issues: string[] };
    expect(play.ok).toBe(true);
    expect(play.issues).toEqual([]);

    const sim = (await engine.callTool('simulate_playthrough', {})) as { ok: boolean };
    expect(sim.ok).toBe(true);

    for (const target of ['bunnyfall', 'dfu', 'dfo'] as const) {
      const lint = (await engine.callTool('target_lint', { target })) as {
        summary: { unsupportedCount: number };
      };
      expect(lint.summary.unsupportedCount).toBe(0);
    }
  });
});
