import path from 'node:path';
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { AssetSource } from '../src/studio/assetSource.ts';
import { ForkGroundSource } from '../src/studio/forkGroundSource.ts';
import { ForkRegistry } from '../src/studio/forkRegistry.ts';
import { detectArena2Folder } from '../src/studio/desktopBridge.ts';
import { bootDesktop, cleanupDesktopApps, put, scratch } from './support/desktopApp.ts';

/** An ARENA2 folder outside the standard places, with archives that hold no records. */
function writeArena2(dir: string): void {
  for (const name of ['BLOCKS.BSA', 'ARCH3D.BSA']) put(path.join(dir, name), new Uint8Array([0, 0, 0, 2]));
}

async function launch(home: string) {
  const app = await bootDesktop(home);
  const ground = new ForkGroundSource();
  const registry = new ForkRegistry(ground);
  await registry.init();
  await ground.detectAllAuto();
  return { ...app, ground, registry };
}

afterEach(cleanupDesktopApps);

describe('folders chosen by hand are remembered', () => {
  it('reopens a chosen ARENA2 folder after a restart, only while it still holds the archives', async () => {
    const home = scratch('arena2-memory');
    const arena2 = path.join(home, 'custom', 'ARENA2');
    writeArena2(arena2);
    let app = await bootDesktop(home);
    app.dialog.next = arena2;
    expect(await new AssetSource().connectInteractive()).toBe(true);

    app = await bootDesktop(home);
    expect((await detectArena2Folder())?.path).toBe(arena2);

    rmSync(path.join(arena2, 'BLOCKS.BSA'));
    app = await bootDesktop(home);
    expect((await detectArena2Folder())?.path).not.toBe(arena2);
  });

  it('keeps a DFU folder linked through the fork menu', async () => {
    const home = scratch('dfu-memory');
    const dfu = path.join(home, 'elsewhere', 'DFU');
    put(path.join(dfu, 'DaggerfallUnity.exe'));
    let app = await launch(home);
    app.dialog.next = dfu;
    expect((await app.registry.addForkFromPicker()).ok).toBe(true);

    app = await launch(home);
    expect(app.ground.getState('dfu').folder?.path).toBe(dfu);
  });

  it('never opens a folder that the page only names', async () => {
    const home = scratch('named-memory');
    const arena2 = path.join(home, 'private', 'ARENA2');
    const dfu = path.join(home, 'private', 'DFU');
    writeArena2(arena2);
    put(path.join(dfu, 'DaggerfallUnity.exe'));
    let app = await bootDesktop(home);
    await app.bridge.writeSettings({ arena2Dir: arena2, forkGameDirs: { dfu } });
    await expect(app.bridge.rememberFolder('arena2', arena2)).rejects.toThrow(/cannot access/);

    app = await bootDesktop(home);
    expect((await app.bridge.detectArena2())?.path).not.toBe(arena2);
    expect((await app.bridge.detectForkDir('dfu'))?.folder.path).not.toBe(dfu);
    expect(await app.bridge.folderAvailable(dfu)).toBe(false);
  });

  it('still opens a fork folder saved by an earlier version that was chosen in the dialog', async () => {
    const home = scratch('legacy-memory');
    const dfu = path.join(home, 'elsewhere', 'DFU');
    put(path.join(dfu, 'DaggerfallUnity.exe'));
    let app = await bootDesktop(home);
    app.dialog.next = dfu;
    await app.bridge.openFolder('DFU', 'read');
    await app.bridge.writeSettings({ forkGameDirs: { dfu } });

    app = await bootDesktop(home);
    expect((await app.bridge.detectForkDir('dfu'))?.folder.path).toBe(dfu);
  });
});
