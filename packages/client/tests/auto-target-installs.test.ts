import path from 'node:path';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { unregisterDynamicTargetProfile } from '@astrolabe/targets';
import { AssetSource } from '../src/studio/assetSource.ts';
import { DocumentController, type DocumentControllerHost } from '../src/studio/app/documentController.ts';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { renderArena2OnboardingBanner } from '../src/studio/panels/onboardingBanner.ts';
import { renderTopbarPanel } from '../src/studio/panels/topbarPanel.ts';
import { createPanelHost } from './support/panelHost.ts';
import { bootDesktop, cleanupDesktopApps, put, scratch } from './support/desktopApp.ts';

function writeArena2(dir: string): void {
  for (const name of ['BLOCKS.BSA', 'ARCH3D.BSA', 'MAPS.BSA']) {
    put(path.join(dir, name), new Uint8Array([0, 0, 0, 2]));
  }
}

function writeBunnyfall(dir: string): void {
  put(path.join(dir, 'src', 'world', 'terrainGen.js'), 'export {};\n');
  put(path.join(dir, 'src', 'formats', 'woodsFile.js'), 'export {};\n');
}

function writeDfuSettings(home: string, arena2Path: string): void {
  const settingsPath =
    process.platform === 'win32'
      ? path.join(home, 'AppData', 'LocalLow', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini')
      : process.platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini')
        : path.join(home, '.config', 'unity3d', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini');
  put(settingsPath, `[Daggerfall]\nMyDaggerfallPath = "${arena2Path}"\n`);
}

function makeDocController(assets: AssetSource) {
  const toasts: string[] = [];
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const host: DocumentControllerHost = {
    store,
    assets,
    renderer: { invalidateScene: vi.fn(), render: vi.fn() } as unknown as DocumentControllerHost['renderer'],
    autosave: {} as DocumentControllerHost['autosave'],
    session,
    compileResult: null,
    libraryOpen: false,
    minimapOpen: false,
    missingPopoverOpen: false,
    recoverySnapshot: null,
    setLastDocId: vi.fn(),
    replaceProjectState: vi.fn(),
    cancelPlacement: vi.fn(),
    syncUi: vi.fn(),
    showToast: (msg) => { toasts.push(msg); },
  };
  return { controller: new DocumentController(host), toasts, session };
}

afterEach(() => {
  unregisterDynamicTargetProfile('bunnyfall');
  cleanupDesktopApps();
});

describe('auto-targeting ARENA2 and Bunnyfall installs', () => {
  it('auto-targets ARENA2 via DFU settings.ini and sibling Bunnyfall through desktop IPC', async () => {
    const home = scratch('auto-bundle');
    const arena2 = path.join(home, 'Bundle', 'DaggerfallGameFiles', 'ARENA2');
    const bunnyfall = path.join(home, 'Bundle', 'Bunnyfall');
    writeArena2(arena2);
    writeBunnyfall(bunnyfall);
    writeDfuSettings(home, path.join(home, 'Bundle', 'DaggerfallGameFiles'));

    await bootDesktop(home);
    vi.stubEnv('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
    const assets = new AssetSource();
    const { controller, toasts } = makeDocController(assets);

    expect(await controller.connectArena2Auto()).toBe(true);
    expect(assets.folder?.path).toBe(arena2);
    expect(assets.forks.listAddedForks().map((f) => f.id)).toContain('bunnyfall');
    expect(assets.forkGround.getState('bunnyfall').folder?.path).toBe(bunnyfall);
    expect(toasts.join(' ')).toContain('Auto-linked Bunnyfall (Bunnyfall)');
  });

  it('unwraps a 1-level Bunnyfall container folder and respects dismissal across restarts', async () => {
    const home = scratch('auto-unwrap');
    const inner = path.join(home, 'Games', 'Bunnyfall', 'release-build');
    writeBunnyfall(inner);

    await bootDesktop(home);
    vi.stubEnv('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
    vi.stubEnv('ASTROLABE_ARENA2', path.join(home, 'missing-arena2'));
    let assets = new AssetSource();
    let { controller, toasts } = makeDocController(assets);

    await controller.connectArena2Auto();
    expect(assets.forkGround.getState('bunnyfall').folder?.path).toBe(inner);
    expect(toasts.join(' ')).toContain('Bunnyfall (release-build)');

    expect(await assets.forks.removeFork('bunnyfall')).toBe(true);

    // Relaunch: dismissal keeps Bunnyfall out until the user triggers Auto-Detect.
    await bootDesktop(home);
    vi.stubEnv('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
    assets = new AssetSource();
    ({ controller, toasts } = makeDocController(assets));
    await controller.connectArena2Auto();
    expect(assets.forks.listAddedForks().some((f) => f.id === 'bunnyfall')).toBe(false);

    const res = await controller.autoDetectInstalls();
    expect(res.bunnyfall).toBe(true);
    expect(assets.forkGround.getState('bunnyfall').folder?.path).toBe(inner);
    expect(toasts.join(' ')).toContain('Bunnyfall (release-build)');
  });

  it('disables both ARENA2 and Bunnyfall auto-targeting when ASTROLABE_DISABLE_AUTODETECT=1', async () => {
    const home = scratch('auto-disabled');
    const arena2 = path.join(home, 'Games', 'Daggerfall', 'ARENA2');
    const bunnyfall = path.join(home, 'Games', 'Bunnyfall');
    writeArena2(arena2);
    writeBunnyfall(bunnyfall);
    writeDfuSettings(home, path.join(home, 'Games', 'Daggerfall'));

    await bootDesktop(home);
    vi.stubEnv('LOCALAPPDATA', path.join(home, 'AppData', 'Local'));
    vi.stubEnv('ASTROLABE_DISABLE_AUTODETECT', '1');
    const assets = new AssetSource();
    const { controller } = makeDocController(assets);

    expect(await controller.connectArena2Auto()).toBe(false);
    expect(assets.connected).toBe(false);
    expect(assets.forks.listAddedForks()).toEqual([]);
  });

  it('renders Auto-Detect buttons in onboarding banner and fork menu', async () => {
    const win = new Window();
    const prevDoc = globalThis.document;
    globalThis.document = win.document as unknown as Document;
    try {
      const { host } = createPanelHost();
      const autoDetect = vi.fn(async () => ({ arena2: false, bunnyfall: false }));
      host.autoDetectInstalls = autoDetect;
      host.arena2AutoChecked = true;
      host.arena2BannerDismissed = false;

      const banner = win.document.createElement('div') as unknown as HTMLElement;
      renderArena2OnboardingBanner(host, banner);
      const onbBtn = banner.querySelector('#onboarding-autodetect-btn') as HTMLButtonElement | null;
      expect(onbBtn).not.toBeNull();
      onbBtn!.click();
      expect(autoDetect).toHaveBeenCalledTimes(1);

      const topbar = win.document.createElement('div') as unknown as HTMLElement;
      renderTopbarPanel(host, topbar);
      (topbar.querySelector('#add-fork-btn') as HTMLButtonElement).click();
      renderTopbarPanel(host, topbar);
      const forkBtn = topbar.querySelector('#fork-autodetect-btn') as HTMLButtonElement | null;
      expect(forkBtn).not.toBeNull();
      forkBtn!.click();
      await Promise.resolve();
      expect(autoDetect).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.document = prevDoc;
      void win.close();
    }
  });
});
