import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ForkDirProfile } from '../src/platform/types.ts';
import { ForkGroundSource } from '../src/studio/forkGroundSource.ts';

const PROFILE: ForkDirProfile = {
  targetId: 'bunnyfall', valid: true, hasErosion: false, hasRivers: false, hasLandforms: true, hasTerrainGen: true,
  hasTextures: false, erosionRelDir: null, riversRelPath: null, texturesRelDir: null, summary: 'Live TerrainGen',
};
const SAMPLE = { ok: true, samples: new Float32Array(4), tilemap: new Uint8Array(4) };

function linked(reply: () => unknown) {
  const calls: Array<{ arena2FolderId: string }> = [];
  (globalThis as Record<string, unknown>).window = {
    astrolabePlatform: {
      kind: 'desktop',
      sampleForkTerrain: async (opts: { arena2FolderId: string }) => {
        calls.push(opts);
        return reply();
      },
    },
  };
  const ground = new ForkGroundSource();
  ground.attachGrantedFolder('bunnyfall', { id: 'bf', name: 'Bunnyfall', path: 'bf' }, PROFILE, 'bunnyfall');
  const sample = () => ground.getLiveTerrainSample('bunnyfall', 5, 6, 'none');
  return { ground, calls, sample };
}

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as Record<string, unknown>).window;
});

describe('live fork terrain failures', () => {
  it('waits for ARENA2 before asking a built-in runtime, then samples the same pixel', async () => {
    const { ground, calls, sample } = linked(() => SAMPLE);
    await ground.ensurePixelReady('bunnyfall', 5, 6, { arena2FolderId: null });
    expect(calls).toHaveLength(0);
    await ground.ensurePixelReady('bunnyfall', 5, 6, { arena2FolderId: 'a2' });
    expect(calls.map((c) => c.arena2FolderId)).toEqual(['a2']);
    expect(sample()?.ok).toBe(true);
    await ground.ensurePixelReady('bunnyfall', 5, 6);
    expect(calls).toHaveLength(1);
    await ground.ensurePixelReady('bunnyfall', 5, 6, { arena2FolderId: 'other' });
    expect(calls.map((c) => c.arena2FolderId)).toEqual(['a2', 'other']);
  });

  it('shows the reason and retries the pixel after a pause', async () => {
    vi.useFakeTimers();
    let reply: unknown = { ok: false, error: 'Timed out sampling live fork terrain' };
    const { ground, calls, sample } = linked(() => reply);
    const request = () => ground.ensurePixelReady('bunnyfall', 5, 6, { arena2FolderId: 'a2' });
    await request();
    expect(ground.getState('bunnyfall').statusLabel).toContain('Timed out sampling live fork terrain');
    reply = SAMPLE;
    await request();
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(10_000);
    await request();
    expect(calls).toHaveLength(2);
    expect(sample()?.ok).toBe(true);
    expect(ground.getState('bunnyfall').statusLabel).not.toContain('Timed out');
  });
});
