import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { ClassicBsa, createTwoRoomCryptFixture } from '@astrolabe/core';
import { createArch3dMeshLookup } from '@astrolabe/spatial';
import {
  AstrolabeAgentEngine,
  AstrolabeLiveBridge,
  handleJsonRpcRequest,
  MCP_TOOLS,
} from '../src/index.ts';

describe('Wave 3 spatial, transactional, and visual MCP tools', () => {
  it('exposes all 94 tools via MCP tools/list', async () => {
    const engine = new AstrolabeAgentEngine();
    const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (res?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);
    for (const expected of [
      'query_floors',
      'test_clearance',
      'list_doorway_portals',
      'stitch_classic_block',
      'place_on_floor',
      'batch_transact',
      'simulate_playthrough',
      'capture_view',
    ]) {
      expect(tools.some((t) => t.name === expected)).toBe(true);
    }
  });

  it('queries walkable floors, doorway portals, and rejects clipped floor placement', async () => {
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture() });

    const floors = (await engine.callTool('query_floors', { x: 17.6, z: 12.8 })) as {
      ok: boolean;
      floors: Array<{ y: number }>;
      bookmarks: Array<{ floorY: number }>;
    };
    expect(floors.ok).toBe(true);
    expect(floors.floors.length).toBeGreaterThan(0);
    expect(floors.bookmarks.length).toBeGreaterThanOrEqual(1);

    const portals = (await engine.callTool('list_doorway_portals', {})) as {
      ok: boolean;
      portalCount: number;
    };
    expect(portals.portalCount).toBeGreaterThanOrEqual(2);

    // Clear placement inside Room A succeeds and snaps onto the interior floor.
    const okPlace = (await engine.callTool('place_on_floor', {
      x: 16.0,
      z: 12.8,
      kind: 'encounter',
      enemyId: 134,
      enemyName: 'Floor Guard',
      hp: 95,
    })) as { ok: boolean; nodeId: string; floorY: number };
    expect(okPlace.ok).toBe(true);
    expect(okPlace.nodeId).toBeTruthy();

    // West wall at x=11.3 blocks capsule clearance and rejects unless forced.
    const clipped = (await engine.callTool('place_on_floor', {
      x: 11.4,
      z: 12.8,
      kind: 'loot',
      containerName: 'Clipped Chest',
    })) as { ok: boolean; error: string };
    expect(clipped.ok).toBe(false);
    expect(clipped.error).toBe('CLIPPED_PLACEMENT');
  });

  it('commits batch_transact atomically and rolls back cleanly on failure', async () => {
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture() });
    const startRev = engine.revision;
    const startCount = Object.keys(engine.projectStore.activeDoc.nodes).length;

    const failed = (await engine.callTool('batch_transact', {
      label: 'Failing batch',
      operations: [
        { tool: 'place_on_floor', args: { x: 18, z: 12.8, kind: 'loot', containerName: 'Temp Chest' } },
        { tool: 'place_on_floor', args: { x: 11.4, z: 12.8, kind: 'loot', containerName: 'Clipped' } },
      ],
    })) as { ok: boolean; error: string; revision: number };
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe('BATCH_ROLLBACK');
    expect(engine.revision).toBe(startRev);
    expect(Object.keys(engine.projectStore.activeDoc.nodes).length).toBe(startCount);

    const succeeded = (await engine.callTool('batch_transact', {
      label: 'Working batch',
      operations: [
        { tool: 'place_on_floor', args: { x: 18.2, z: 12.8, kind: 'loot', containerName: 'Vault Coffer', grantsKeyId: 'batch-key' } },
        { tool: 'place_on_floor', args: { x: 28.5, z: 12.8, kind: 'trigger', message: 'Sanctum breached.' } },
      ],
    })) as { ok: boolean; applied: number; revision: number };
    expect(succeeded.ok).toBe(true);
    expect(succeeded.applied).toBe(2);
    expect(succeeded.revision).toBe(startRev + 1);
    expect(Object.keys(engine.projectStore.activeDoc.nodes).length).toBe(startCount + 2);

    const play = (await engine.callTool('simulate_playthrough', {})) as { ok: boolean; keysCollected: string[] };
    expect(play.ok).toBe(true);
    expect(play.keysCollected).toContain('batch-key');
  });

  it('stitches a real BLOCKS.BSA .RDB block with zero generated prims when mounted', async () => {
    const arena2Dir = process.env.ASTROLABE_ARENA2 ?? '';
    const blocksPath = arena2Dir ? path.join(arena2Dir, 'BLOCKS.BSA') : '';
    if (!blocksPath || !existsSync(blocksPath)) return;
    const blocksBsa = ClassicBsa.fromBytes(new Uint8Array(readFileSync(blocksPath)));
    const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), blocksBsa });
    const startPrims = Object.values(engine.projectStore.activeDoc.nodes).filter((n) => n.kind === 'prim').length;

    const stitched = (await engine.callTool('stitch_classic_block', {
      anchorNodeId: 'room-b-shrine',
      edge: 'E',
    })) as { ok: boolean; nodeId: string; blockName: string; primNodesAdded: number; importedNodes: number };
    expect(stitched.ok).toBe(true);
    expect(stitched.blockName).toMatch(/\.RDB$/i);
    expect(stitched.primNodesAdded).toBe(0);
    expect(stitched.importedNodes).toBeGreaterThan(0);
    const endPrims = Object.values(engine.projectStore.activeDoc.nodes).filter((n) => n.kind === 'prim').length;
    expect(endPrims).toBe(startPrims);
  });

  it('supports headless fallback and live PNG capture_view round-trip over WebSocket', async () => {
    const bridge = await AstrolabeLiveBridge.start(0);
    try {
      const engine = new AstrolabeAgentEngine({ initialDoc: createTwoRoomCryptFixture(), liveBridge: bridge });

      const offline = (await engine.callTool('capture_view', {})) as { ok: boolean; mode: string };
      expect(offline.ok).toBe(false);
      expect(offline.mode).toBe('headless');

      const fakePngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const client = new WebSocket(bridge.url);
      await new Promise<void>((resolve) => client.once('open', () => resolve()));
      client.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { type?: string; requestId?: string };
        if (msg.type === 'capture_request' && msg.requestId) {
          client.send(JSON.stringify({
            format: 'astrolabe-live/2',
            type: 'capture_response',
            requestId: msg.requestId,
            ok: true,
            mime: 'image/png',
            dataBase64: fakePngB64,
            width: 1280,
            height: 720,
            drawCalls: 42,
          }));
        }
      });

      const live = (await engine.callTool('capture_view', { lightingMode: 'torchlight' })) as {
        ok: boolean;
        mode: string;
        mime: string;
        dataBase64: string;
        drawCalls: number;
      };
      expect(live.ok).toBe(true);
      expect(live.mode).toBe('live');
      expect(live.mime).toBe('image/png');
      expect(live.dataBase64).toBe(fakePngB64);
      expect(live.drawCalls).toBe(42);
      client.close();
    } finally {
      await bridge.close();
    }
  });

  it('places entities directly onto classic N0000001.RDB floors using headless ARCH3D.BSA parity', async () => {
    const arena2Dir = process.env.ASTROLABE_ARENA2 ?? '';
    const blocksPath = arena2Dir ? path.join(arena2Dir, 'BLOCKS.BSA') : '';
    const archPath = arena2Dir ? path.join(arena2Dir, 'ARCH3D.BSA') : '';
    if (!blocksPath || !archPath || !existsSync(blocksPath) || !existsSync(archPath)) return;
    const blocksBsa = ClassicBsa.fromBytes(new Uint8Array(readFileSync(blocksPath)));
    const getArch3dMesh = createArch3dMeshLookup(new Uint8Array(readFileSync(archPath)));
    const engine = new AstrolabeAgentEngine({ blocksBsa, getArch3dMesh });

    await engine.callTool('open_classic_block', { blockName: 'N0000001.RDB' });
    const nodes = (await engine.callTool('list_nodes', { kind: 'flat' })) as Array<{ name: string; t: [number, number, number] }>;
    const marker = nodes.find((n) => n.name.startsWith('Flat 199.') && n.t[1] > -5 && n.t[1] < 15);
    expect(marker).toBeDefined();

    const floors = (await engine.callTool('query_floors', { x: marker!.t[0], z: marker!.t[2] })) as {
      ok: boolean;
      floors: Array<{ y: number }>;
    };
    expect(floors.ok).toBe(true);
    expect(floors.floors.length).toBeGreaterThan(0);

    const placed = (await engine.callTool('place_on_floor', {
      x: marker!.t[0],
      z: marker!.t[2],
      maxY: marker!.t[1] + 2.0,
      kind: 'encounter',
      enemyId: 15,
      enemyName: 'Classic Hall Guard',
      hp: 110,
    })) as { ok: boolean; nodeId: string; floorY: number };
    expect(placed.ok, JSON.stringify(placed)).toBe(true);
    expect(placed.nodeId).toBeTruthy();
    expect(placed.floorY).toBeLessThanOrEqual(marker!.t[1] + 0.5);
  });
});
