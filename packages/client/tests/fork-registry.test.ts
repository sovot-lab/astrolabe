import { afterEach, describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { BUILTIN_FORK_REGISTRATIONS, getTargetProfile, type ForkHookCompileRequest } from '@astrolabe/targets';
import type { ForkDirProfile } from '../src/platform/types.ts';
import { ForkGroundSource } from '../src/studio/forkGroundSource.ts';
import { ForkRegistry } from '../src/studio/forkRegistry.ts';

describe('Extensible ForkRegistry and dynamic target profile compilation', () => {
  it('starts with DFU and DFO only, adds named custom/Bunnyfall forks, and removes them cleanly', async () => {
    const fg = new ForkGroundSource();
    const reg = new ForkRegistry(fg);

    expect(reg.listVisibleForks().map((f) => f.id)).toEqual(['dfu', 'dfo']);
    expect(reg.listVisibleForks().map((f) => f.shortLabel)).toEqual(['DFU', 'DFO']);

    await reg.addCustomFork(BUILTIN_FORK_REGISTRATIONS.bunnyfall);
    expect(reg.listVisibleForks().map((f) => f.id)).toEqual(['dfu', 'dfo', 'bunnyfall']);
    expect(getTargetProfile('bunnyfall').shortLabel).toBe('Bunnyfall');

    await reg.addCustomFork({
      id: 'ironreach',
      name: 'Ironreach Overhaul',
      shortLabel: 'Ironreach',
      baseRuntime: 'dfo',
      source: 'manifest',
      hooks: { exportSubdir: 'IronreachPack' },
    });

    const visible = reg.listVisibleForks();
    expect(visible.map((f) => f.shortLabel)).toEqual(['DFU', 'DFO', 'Bunnyfall', 'Ironreach']);

    const profile = getTargetProfile('ironreach');
    expect(profile.shortLabel).toBe('Ironreach');
    const doc = createTwoRoomCryptFixture();
    const compiled = await profile.compile(doc);
    expect(compiled.target).toBe('ironreach');
    expect(compiled.label).toBe('Ironreach Overhaul');
    expect(compiled.files.length).toBeGreaterThan(0);
    expect(compiled.files.every((f) => f.path.startsWith('IronreachPack/'))).toBe(true);

    expect(await reg.removeFork('dfu')).toBe(false);
    expect(await reg.removeFork('dfo')).toBe(false);
    expect(await reg.removeFork('ironreach')).toBe(true);
    expect(await reg.removeFork('bunnyfall')).toBe(true);
    expect(reg.listVisibleForks().map((f) => f.id)).toEqual(['dfu', 'dfo']);
  });

  it('surfaces FORK_HOOK_FAILED from a failing desktop compiler hook instead of base runtime files', async () => {
    const requests: Array<{ forkFolderId: string; request: ForkHookCompileRequest }> = [];
    installBridge({
      compileForkHook: async (opts: { forkFolderId: string; request: ForkHookCompileRequest }) => {
        requests.push(opts);
        return { ok: false, error: 'worker crashed' };
      },
    });
    const reg = new ForkRegistry(new ForkGroundSource());
    await reg.addCustomFork({
      id: 'hooked', name: 'Hooked Fork', shortLabel: 'Hooked', baseRuntime: 'dfu', source: 'manifest',
      folderId: 'grant-1', hooks: { compilerAdapter: 'hooks/compile.mjs' },
    });
    const res = await getTargetProfile('hooked').compile(createTwoRoomCryptFixture());
    expect(requests[0]!.forkFolderId).toBe('grant-1');
    expect(requests[0]!.request.schema).toBe('astrolabe-hook-compile/1');
    expect(requests[0]!.request.project.schema).toBe('astrolabe-doc/4');
    expect(res.files).toEqual([]);
    expect(res.summary.zeroSilentDrops).toBe(false);
    expect(res.diagnostics[0]).toMatchObject({ severity: 'error', code: 'FORK_HOOK_FAILED' });
    expect(res.diagnostics[0]!.message).toMatch(/worker crashed/);
    await reg.removeFork('hooked');
  });

  it('falls back to erosion and river files when live fork terrain sampling fails', async () => {
    const reads: string[] = [];
    let samples = 0;
    installBridge({
      sampleForkTerrain: async () => {
        samples++;
        return { ok: false, error: 'terrainGen threw' };
      },
      readFolderFile: async (_folderId: string, rel: string) => {
        reads.push(rel);
        return null;
      },
    });
    const fg = new ForkGroundSource();
    const profile: ForkDirProfile = {
      targetId: 'bunnyfall', valid: true, hasErosion: true, hasRivers: true, hasLandforms: true, hasTerrainGen: true,
      hasTextures: false, erosionRelDir: 'public/erosion', riversRelPath: 'public/rivers/rivers.bin', texturesRelDir: null, summary: 'test',
    };
    fg.attachGrantedFolder('bunnyfall', { id: 'grant-bf', name: 'Bunnyfall', path: 'grant-bf' }, profile, 'bunnyfall');
    await fg.ensurePixelReady('bunnyfall', 100, 200, { arena2FolderId: 'grant-a2' });
    expect(samples).toBe(1);
    expect(reads.some((p) => p.startsWith('public/erosion/'))).toBe(true);
    expect(reads).toContain('public/rivers/rivers.bin');
  });
});

afterEach(() => {
  delete (globalThis as Record<string, unknown>).window;
});

function installBridge(overrides: Record<string, unknown>): void {
  (globalThis as Record<string, unknown>).window = {
    astrolabePlatform: {
      kind: 'desktop',
      readSettings: async () => ({}),
      writeSettings: async () => undefined,
      ...overrides,
    },
  };
}
