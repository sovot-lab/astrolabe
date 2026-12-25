import path from 'node:path';
import { renameSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { getTargetProfile, unregisterDynamicTargetProfile } from '@astrolabe/targets';
import { ForkGroundSource } from '../src/studio/forkGroundSource.ts';
import { ForkRegistry } from '../src/studio/forkRegistry.ts';
import { bootDesktop, cleanupDesktopApps, put, scratch } from './support/desktopApp.ts';

const COMPILE = `export function compileDocument() {
  return { files: [{ path: 'from-hook.txt', contentText: 'HOOKED' }], diagnostics: [], ledger: [],
    summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: 'x' } };
}
`;

const manifest = (hooks: Record<string, unknown>, name = 'Iron') =>
  JSON.stringify({ schema: 'astrolabe-fork/1', id: 'iron', name, baseRuntime: 'dfu', hooks });

async function launch(home: string) {
  const app = await bootDesktop(home);
  const ground = new ForkGroundSource();
  const registry = new ForkRegistry(ground);
  await registry.init();
  return { ...app, ground, registry };
}

const compile = () => getTargetProfile('iron').compile(createTwoRoomCryptFixture());

afterEach(() => {
  unregisterDynamicTargetProfile('iron');
  cleanupDesktopApps();
});

describe('linked fork registration follows the folder', () => {
  it('picks up a compiler hook added to the manifest, and asks for trust before running it', async () => {
    const home = scratch('fork-update');
    const fork = path.join(home, 'Iron');
    put(path.join(fork, 'astrolabe-fork.json'), manifest({}));
    let app = await launch(home);
    app.dialog.next = fork;
    await app.registry.addForkFromPicker();

    put(path.join(fork, 'astrolabe-fork.json'), manifest({ compilerAdapter: 'c.mjs' }, 'Iron Two'));
    put(path.join(fork, 'c.mjs'), COMPILE);
    app = await launch(home);
    expect(app.registry.getRegistration('iron')).toMatchObject({ name: 'Iron Two', hooks: { compilerAdapter: 'c.mjs' } });
    expect((await app.bridge.readSettings()).registeredForks[0].hooks).toEqual({ compilerAdapter: 'c.mjs' });

    app.dialog.answer = 0;
    const refused = await compile();
    expect(app.dialog.boxes).toHaveLength(1);
    expect(refused.files).toEqual([]);
    expect(refused.diagnostics[0]).toMatchObject({ code: 'FORK_HOOK_FAILED' });

    app = await launch(home);
    const trusted = await compile();
    expect(app.dialog.boxes).toHaveLength(1);
    expect(trusted.files.map((f) => f.path)).toEqual(['from-hook.txt']);
  }, 30000);

  it('drops a compiler hook the manifest no longer declares', async () => {
    const home = scratch('fork-drop');
    const fork = path.join(home, 'Iron');
    put(path.join(fork, 'astrolabe-fork.json'), manifest({ compilerAdapter: 'c.mjs' }));
    put(path.join(fork, 'c.mjs'), COMPILE);
    let app = await launch(home);
    app.dialog.next = fork;
    await app.registry.addForkFromPicker();

    put(path.join(fork, 'astrolabe-fork.json'), manifest({}));
    app = await launch(home);
    const res = await compile();
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(res.files.length).toBeGreaterThan(0);
  }, 30000);

  it('relinks a moved custom fork for compiles and restarts, asking for trust again', async () => {
    const home = scratch('fork-move');
    const before = path.join(home, 'Iron');
    const after = path.join(home, 'moved', 'Iron');
    put(path.join(before, 'astrolabe-fork.json'), manifest({ compilerAdapter: 'c.mjs' }));
    put(path.join(before, 'c.mjs'), COMPILE);
    let app = await launch(home);
    app.dialog.next = before;
    await app.registry.addForkFromPicker();
    expect((await compile()).files).toHaveLength(1);
    expect(app.dialog.boxes).toHaveLength(1);

    put(path.join(home, 'moved', 'keep'));
    renameSync(before, after);
    app = await launch(home);
    app.dialog.next = after;
    app.dialog.answer = 0;
    expect(await app.ground.connectInteractive('iron')).toBe(true);
    expect(app.registry.getRegistration('iron')?.folderId).toBe(after);
    expect((await compile()).files).toEqual([]);
    expect(app.dialog.boxes).toHaveLength(1);
    expect(app.dialog.boxes[0]!.detail).toContain('moved');

    app = await launch(home);
    expect(app.ground.getState('iron').connected).toBe(true);
    expect((await compile()).files.map((f) => f.path)).toEqual(['from-hook.txt']);
  }, 30000);

  it('refuses to relink to a folder whose manifest names another fork', async () => {
    const home = scratch('fork-other');
    const iron = path.join(home, 'Iron');
    const other = path.join(home, 'Other');
    put(path.join(iron, 'astrolabe-fork.json'), manifest({}));
    put(path.join(other, 'astrolabe-fork.json'), JSON.stringify({ schema: 'astrolabe-fork/1', id: 'other', name: 'Other', baseRuntime: 'dfu' }));
    const app = await launch(home);
    app.dialog.next = iron;
    await app.registry.addForkFromPicker();
    app.dialog.next = other;
    expect(await app.ground.connectInteractive('iron')).toBe(false);
    expect(app.registry.getRegistration('iron')?.folderId).toBe(iron);
  });
});
