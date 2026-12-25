import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import {
  AstrolabeAgentEngine,
  AstrolabeLiveBridge,
  handleJsonRpcRequest,
} from '../src/index.ts';

describe('MCP studio camera, view-mode, anchor projection, and metadata tools', () => {
  it('lists all studio control tools and capture_view.fullWindow schema property', async () => {
    const engine = new AstrolabeAgentEngine();
    const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (res?.result as { tools: Array<{ name: string; inputSchema: { properties?: Record<string, unknown> } }> }).tools;

    for (const expected of [
      'set_document_metadata',
      'set_camera',
      'set_view_mode',
      'select_nodes',
      'project_anchors',
    ]) {
      expect(tools.some((t) => t.name === expected)).toBe(true);
    }

    const cap = tools.find((t) => t.name === 'capture_view');
    expect(cap?.inputSchema.properties?.fullWindow).toBeDefined();
  });

  it('updates document metadata and supports undo cleanly', async () => {
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture() });
    const beforeTitle = engine.projectStore.activeDoc.title;

    const updated = (await engine.callTool('set_document_metadata', {
      title: 'The Sunken Ossuary of Sentinel',
      author: 'Astrolabe Agent',
      description: 'Walkthrough dungeon metadata verification.',
    })) as { ok: boolean; title: string; author: string; revision: number };

    expect(updated.ok).toBe(true);
    expect(updated.title).toBe('The Sunken Ossuary of Sentinel');
    expect(updated.author).toBe('Astrolabe Agent');
    expect(engine.projectStore.activeDoc.description).toBe('Walkthrough dungeon metadata verification.');

    const undone = (await engine.callTool('undo', {})) as { ok: boolean };
    expect(undone.ok).toBe(true);
    expect(engine.projectStore.activeDoc.title).toBe(beforeTitle);
  });

  it('returns headless fallback when no live client is connected and round-trips studio commands over WebSocket', async () => {
    const bridge = await AstrolabeLiveBridge.start(0);
    try {
      const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });

      for (const tool of ['set_camera', 'set_view_mode', 'select_nodes', 'project_anchors']) {
        const offline = (await engine.callTool(tool, { nodeIds: [] })) as { ok: boolean; mode: string };
        expect(offline.ok).toBe(false);
        expect(offline.mode).toBe('headless');
      }

      const receivedActions: string[] = [];
      let receivedFullWindow = false;
      const client = new WebSocket(bridge.url);
      await new Promise<void>((resolve) => client.once('open', () => resolve()));

      client.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as {
          type?: string;
          requestId?: string;
          action?: string;
          payload?: Record<string, unknown>;
          fullWindow?: boolean;
        };
        if (msg.type === 'studio_command' && msg.requestId && msg.action) {
          receivedActions.push(msg.action);
          client.send(JSON.stringify({
            format: 'astrolabe-live/2',
            type: 'studio_response',
            requestId: msg.requestId,
            ok: true,
            data: { action: msg.action, echoed: msg.payload ?? {} },
          }));
        } else if (msg.type === 'capture_request' && msg.requestId) {
          receivedFullWindow = Boolean(msg.fullWindow);
          client.send(JSON.stringify({
            format: 'astrolabe-live/2',
            type: 'capture_response',
            requestId: msg.requestId,
            ok: true,
            mime: 'image/png',
            dataBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            width: 1280,
            height: 760,
          }));
        }
      });

      const camRes = (await engine.callTool('set_camera', { yaw: 0.7, pitch: 0.6, dist: 22 })) as { ok: boolean; mode: string };
      const viewRes = (await engine.callTool('set_view_mode', { lightingMode: 'torchlight', minimapOpen: true })) as { ok: boolean; mode: string };
      const selRes = (await engine.callTool('select_nodes', { nodeIds: ['room-a-entry'], focus: true })) as { ok: boolean; mode: string };
      const projRes = (await engine.callTool('project_anchors', { selectors: ['#minimap-widget'] })) as { ok: boolean; mode: string };
      const capRes = (await engine.callTool('capture_view', { fullWindow: true })) as { ok: boolean; width: number };

      expect(camRes.ok).toBe(true);
      expect(viewRes.ok).toBe(true);
      expect(selRes.ok).toBe(true);
      expect(projRes.ok).toBe(true);
      expect(capRes.ok).toBe(true);
      expect(capRes.width).toBe(1280);
      expect(receivedFullWindow).toBe(true);
      expect(receivedActions).toEqual(['set_camera', 'set_view_mode', 'select_nodes', 'project_anchors']);

      client.close();
    } finally {
      await bridge.close();
    }
  });
});
