// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DESKTOP_BRIDGE_NAME, type AppSettings } from '../src/platform/types.ts';
import { readDisplayPrefsSync, saveDisplayPrefs } from '../src/studio/app/displayPrefs.ts';
import { TexturePackManager, type TexturePackIo } from '../src/studio/texturePackManager.ts';

const page = window as unknown as Record<string, unknown>;
afterEach(() => {
  delete page[DESKTOP_BRIDGE_NAME];
});

/** A settings file whose reads and writes take a turn of the event loop, as over IPC. */
function settingsBridge(initial: AppSettings) {
  const file = { value: initial, failReads: false };
  const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
  page[DESKTOP_BRIDGE_NAME] = {
    kind: 'desktop',
    readSettings: async () => {
      const value = file.value;
      await turn();
      if (file.failReads) throw new Error('EBUSY');
      return value;
    },
    writeSettings: async (s: AppSettings) => {
      await turn();
      file.value = s;
    },
  };
  return file;
}

describe('settings updates from different modules', () => {
  it('all survive when they overlap, and unknown keys stay', async () => {
    const file = settingsBridge({ somethingElse: 1 });
    const packs = new TexturePackManager();
    await packs.load();
    saveDisplayPrefs({ ...readDisplayPrefsSync(), highContrast: true });
    packs.setMode('classic');
    await vi.waitFor(() => expect(Object.keys(file.value).sort()).toEqual(['displayPrefs', 'somethingElse', 'texturePacks']));
  });

  it('write nothing when the file cannot be read', async () => {
    const file = settingsBridge({ somethingElse: 1 });
    const packs = new TexturePackManager();
    await packs.load();
    file.failReads = true;
    const write = vi.spyOn(page[DESKTOP_BRIDGE_NAME] as { writeSettings(s: AppSettings): Promise<void> }, 'writeSettings');
    packs.setMode('classic');
    saveDisplayPrefs(readDisplayPrefsSync());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(write).not.toHaveBeenCalled();
  });
});

describe('adding the same texture pack twice', () => {
  function io(forgotten: string[], settings: AppSettings = {}): TexturePackIo {
    return {
      readFile: async () => null,
      statFile: async () => null,
      readRange: async () => new Uint8Array(0),
      decodePng: async () => null,
      readSettings: async () => settings,
      writeSettings: async () => {},
      openFolder: async () => ({ id: 'dir', name: 'Dir', path: null }),
      openDfmod: async () => ({ id: 'pack-1', name: 'Mod.dfmod', size: 1 }),
      forgetFile: async (id) => {
        forgotten.push(id);
        return true;
      },
    };
  }

  it('returns the pack already there', async () => {
    const packs = new TexturePackManager(undefined, io([]));
    const first = await packs.addUserDfmod();
    expect((await packs.addUserDfmod())!.id).toBe(first!.id);
    const folder = await packs.addUserFolder();
    expect((await packs.addUserFolder())!.id).toBe(folder!.id);
    expect(packs.getState().packs).toHaveLength(2);
  });

  it('keeps the file permission while a saved duplicate still uses it', async () => {
    const forgotten: string[] = [];
    const entry = { label: 'Mod', kind: 'dfmod', fileId: 'pack-1', priority: 1000 };
    const packs = new TexturePackManager(undefined, io(forgotten, { texturePacks: { userPacks: [{ ...entry, id: 'user-mod' }, { ...entry, id: 'user-mod-2' }] } }));
    await packs.load();
    await packs.removeUserPack('user-mod');
    expect(forgotten).toEqual([]);
    await packs.removeUserPack('user-mod-2');
    expect(forgotten).toEqual(['pack-1']);
  });
});
