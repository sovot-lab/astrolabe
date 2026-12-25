import { describe, expect, it } from 'vitest';
import { AstrolabeAgentEngine } from '../src/index.ts';

describe('@astrolabe/mcp Easy Build tools', () => {
  it('supports list_open_sockets, snap_arch_piece chaining, autoLight, collision blocking, and seal_open_ends', async () => {
    const engine = new AstrolabeAgentEngine();

    await engine.callTool('new_document', {
      title: 'Easy Build Spec',
      assetMode: 'fallback',
      authoringMode: 'dungeonAndScenario',
    });

    const initialSockets = (await engine.callTool('list_open_sockets', {})) as {
      ok: boolean;
      count: number;
    };
    expect(initialSockets.ok).toBe(true);
    expect(initialSockets.count).toBe(0);

    // 1. Starter piece on empty canvas
    const alcove = (await engine.callTool('snap_arch_piece', {
      modelId: 67014,
      name: 'Entrance Alcove',
      autoLight: true,
    })) as {
      ok: boolean;
      nodeId: string;
      t: [number, number, number];
      nextSocketId: string;
      openSocketCount: number;
      lightNodeId: string | null;
    };
    expect(alcove.ok).toBe(true);
    expect(alcove.t).toEqual([16, 0, 12.8]);
    expect(alcove.openSocketCount).toBe(1);
    expect(alcove.lightNodeId).toBeTruthy();

    // 2. Snap Crypt T-Junction onto South socket
    const tjunc = (await engine.callTool('snap_arch_piece', {
      modelId: 67005,
      targetSocketId: alcove.nextSocketId,
      autoLight: true,
    })) as {
      ok: boolean;
      nodeId: string;
      t: [number, number, number];
      openSocketCount: number;
      openSockets: Array<{ socketId: string; facing: string }>;
    };
    expect(tjunc.ok).toBe(true);
    expect(tjunc.t).toEqual([16, 0, 19.2]);
    expect(tjunc.openSocketCount).toBe(2);

    const eastSock = tjunc.openSockets.find((s) => s.facing === 'E')!;
    const southSock = tjunc.openSockets.find((s) => s.facing === 'S')!;

    // 3. Snap Boss Sanctum onto East socket
    const room1 = (await engine.callTool('snap_arch_piece', {
      modelId: 68001,
      targetSocketId: eastSock.socketId,
    })) as { ok: boolean };
    expect(room1.ok).toBe(true);

    // Place a rotated obstacle right across the South corridor path (Z=25.6), then try snapping onto South socket
    await engine.callTool('add_arch_model', {
      modelId: 67014,
      t: [16, 0, 26.0],
      rDeg: [0, 90, 0],
    });

    const blocked = (await engine.callTool('snap_arch_piece', {
      modelId: 67016,
      targetSocketId: southSock.socketId,
      allowOverlap: false,
    })) as { ok: boolean; error?: string; collidingNodeIds?: string[] };
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toBe('SNAP_COLLISION');
    expect((blocked.collidingNodeIds ?? []).length).toBeGreaterThanOrEqual(1);

    const forced = (await engine.callTool('snap_arch_piece', {
      modelId: 67016,
      targetSocketId: southSock.socketId,
      allowOverlap: true,
    })) as { ok: boolean };
    expect(forced.ok).toBe(true);

    // 4. Seal all remaining open doorway sockets cleanly
    const sealed = (await engine.callTool('seal_open_ends', { allowOverlap: true })) as {
      ok: boolean;
      sealedCount: number;
      remainingSockets: number;
    };
    expect(sealed.ok).toBe(true);
    expect(sealed.sealedCount).toBeGreaterThanOrEqual(1);
    expect(sealed.remainingSockets).toBe(0);
  });
});
