import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  detectLocalArena2,
  isValidArena2Dir,
  parseDfuSettingsArena2,
  parseSteamLibraryFolders,
  relatedParentDirs,
} = require('../src/arena2Detect.cjs') as typeof import('../src/arena2Detect.cjs');

const FILES = ['BLOCKS.BSA', 'ARCH3D.BSA', 'MAPS.BSA'];

/** A fake file system: folder path to the file names it holds. */
function fakeFs(folders: Record<string, string[]>) {
  const checked: string[] = [];
  const existsSync = (p: string) => {
    checked.push(p);
    return Object.entries(folders).some(([dir, names]) => names.some((n) => `${dir}${dir.includes('\\') ? '\\' : '/'}${n}` === p));
  };
  const readdirSync = (p: string) => {
    checked.push(p);
    const names = folders[p];
    if (!names) throw new Error('missing');
    return names;
  };
  return { existsSync, readdirSync, checked };
}

describe('arena2 detection', () => {
  it('returns the first valid Windows candidate in list order', () => {
    const fs = fakeFs({
      'C:\\Daggerfall\\DaggerfallGameFiles\\ARENA2': FILES,
      'C:\\GOG Games\\Daggerfall\\DF\\DAGGER\\ARENA2': FILES,
    });
    const found = detectLocalArena2({ env: {}, homeDir: 'C:\\Users\\someone', platform: 'win32', ...fs });
    expect(found).toBe('C:\\Daggerfall\\DaggerfallGameFiles\\ARENA2');
  });

  it('finds the home games folder on Windows and Linux', () => {
    const win = fakeFs({ 'C:\\Users\\someone\\Games\\Daggerfall\\ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: 'C:\\Users\\someone', platform: 'win32', ...win })).toBe(
      'C:\\Users\\someone\\Games\\Daggerfall\\ARENA2',
    );
    const unix = fakeFs({ '/home/u/Games/Daggerfall/ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: '/home/u', platform: 'linux', ...unix })).toBe('/home/u/Games/Daggerfall/ARENA2');
  });

  it('matches archive names case-insensitively on Unix', () => {
    const fs = fakeFs({ '/home/u/Applications/Daggerfall/ARENA2': ['blocks.bsa', 'Arch3d.Bsa', 'maps.bsa', 'extra.txt'] });
    expect(detectLocalArena2({ env: {}, homeDir: '/home/u', platform: 'darwin', ...fs })).toBe('/home/u/Applications/Daggerfall/ARENA2');
  });

  it('refuses a folder missing any of the three archives', () => {
    for (const missing of FILES) {
      const fs = fakeFs({ '/home/u/Games/Daggerfall/ARENA2': FILES.filter((f) => f !== missing) });
      expect(detectLocalArena2({ env: {}, homeDir: '/home/u', platform: 'linux', ...fs })).toBeNull();
    }
    const win = fakeFs({ 'C:\\Daggerfall\\ARENA2': ['BLOCKS.BSA', 'MAPS.BSA'] });
    expect(isValidArena2Dir('C:\\Daggerfall\\ARENA2', win.existsSync, undefined, 'win32')).toBe(false);
  });

  it('tries the environment path first', () => {
    const fs = fakeFs({ '/data/arena': FILES, '/home/u/Games/Daggerfall/ARENA2': FILES });
    expect(detectLocalArena2({ env: { ASTROLABE_ARENA2: '/data/arena' }, homeDir: '/home/u', platform: 'linux', ...fs })).toBe('/data/arena');
  });

  it('falls through when the environment path is invalid', () => {
    const fs = fakeFs({ '/data/arena': ['BLOCKS.BSA'], '/home/u/Games/Daggerfall/ARENA2': FILES });
    expect(detectLocalArena2({ env: { ASTROLABE_ARENA2: '/data/arena' }, homeDir: '/home/u', platform: 'linux', ...fs })).toBe(
      '/home/u/Games/Daggerfall/ARENA2',
    );
  });

  it('checks nothing when auto-detect is disabled', () => {
    const fs = fakeFs({ '/data/arena': FILES });
    const found = detectLocalArena2({ env: { ASTROLABE_DISABLE_AUTODETECT: '1', ASTROLABE_ARENA2: '/data/arena' }, homeDir: '/home/u', platform: 'linux', ...fs });
    expect(found).toBeNull();
    expect(fs.checked).toEqual([]);
  });

  it('only inspects the fixed candidate folders and never recurses', () => {
    const fs = fakeFs({ '/home/u/Games/Daggerfall/ARENA2/nested/ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: '/home/u', platform: 'linux', ...fs })).toBeNull();
    expect(fs.checked).toEqual([
      '/home/u/Games/Daggerfall/ARENA2',
      '/home/u/.local/share/Steam/steamapps/common/The Elder Scrolls Daggerfall/DF/DAGGER/ARENA2',
      '/home/u/Applications/Daggerfall/ARENA2',
      '/home/u/Daggerfall/ARENA2',
      '/home/u/Games/DaggerfallGameFiles/ARENA2',
    ]);
  });

  it('parses Daggerfall Unity settings.ini MyDaggerfallPath on Windows, Linux, and macOS', () => {
    expect(parseDfuSettingsArena2('; comment\n[Daggerfall]\nMyDaggerfallPath = "D:\\DFU\\Files"\n', 'win32')).toEqual([
      'D:\\DFU\\Files',
      'D:\\DFU\\Files\\ARENA2',
    ]);
    expect(parseDfuSettingsArena2('MyDaggerfallPath = None\n', 'linux')).toEqual([]);
    expect(parseDfuSettingsArena2('MyDaggerfallPath = \'\'\n', 'darwin')).toEqual([]);

    const filesRead: string[] = [];
    const readFileSync = (p: string) => {
      filesRead.push(p);
      if (p.endsWith('settings.ini')) return "MyDaggerfallPath = 'E:\\CustomDF'\n";
      throw new Error('ENOENT');
    };
    const winFs = fakeFs({ 'E:\\CustomDF\\ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: 'C:\\Users\\someone', platform: 'win32', ...winFs, readFileSync })).toBe(
      'E:\\CustomDF\\ARENA2',
    );
    expect(filesRead[0]).toBe(
      'C:\\Users\\someone\\AppData\\LocalLow\\Daggerfall Workshop\\Daggerfall Unity\\settings.ini',
    );

    const linuxFs = fakeFs({ '/opt/df/ARENA2': FILES });
    const linuxFound = detectLocalArena2({
      env: {},
      homeDir: '/home/u',
      platform: 'linux',
      ...linuxFs,
      readFileSync: (p: string) => {
        if (p === '/home/u/.config/unity3d/Daggerfall Workshop/Daggerfall Unity/settings.ini') {
          return 'MyDaggerfallPath = /opt/df/ARENA2\n';
        }
        throw new Error('ENOENT');
      },
    });
    expect(linuxFound).toBe('/opt/df/ARENA2');

    const macFs = fakeFs({ '/Volumes/Game/DF/ARENA2': FILES });
    const macFound = detectLocalArena2({
      env: {},
      homeDir: '/home/u',
      platform: 'darwin',
      ...macFs,
      readFileSync: (p: string) => {
        if (p === '/home/u/Library/Application Support/Daggerfall Workshop/Daggerfall Unity/settings.ini') {
          return 'MyDaggerfallPath = /Volumes/Game/DF\n';
        }
        throw new Error('ENOENT');
      },
    });
    expect(macFound).toBe('/Volumes/Game/DF/ARENA2');
  });

  it('parses Steam libraryfolders.vdf (v1 and v2) and caps entries at 32', () => {
    const vdfV2 = `"libraryfolders"\n{\n  "0"\n  {\n    "path" "D:\\\\SteamLibrary"\n  }\n}\n`;
    const parsed = parseSteamLibraryFolders(vdfV2, 'win32');
    expect(parsed).toContain('D:\\SteamLibrary\\steamapps\\common\\The Elder Scrolls Daggerfall\\DF\\DAGGER\\ARENA2');
    expect(parsed).toContain('D:\\SteamLibrary\\steamapps\\common\\The Elder Scrolls II Daggerfall\\DF\\DAGGER\\ARENA2');

    const vdfV1 = Array.from({ length: 40 }, (_, i) => `  "${i + 1}" "/mnt/lib${i + 1}"`).join('\n');
    const capped = parseSteamLibraryFolders(vdfV1, 'linux');
    expect(capped).toHaveLength(32 * 3);

    const fs = fakeFs({
      'D:\\SteamLibrary\\steamapps\\common\\The Elder Scrolls Daggerfall\\DF\\DAGGER\\ARENA2': FILES,
    });
    const hit = detectLocalArena2({
      env: {},
      homeDir: 'C:\\Users\\someone',
      platform: 'win32',
      ...fs,
      readFileSync: (p: string) => {
        if (p === 'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf') return vdfV2;
        throw new Error('ENOENT');
      },
    });
    expect(hit).toBe('D:\\SteamLibrary\\steamapps\\common\\The Elder Scrolls Daggerfall\\DF\\DAGGER\\ARENA2');
  });

  it('finds ARENA2 on secondary Windows drives and via hintDirs', () => {
    const driveFs = fakeFs({ 'D:\\Games\\Daggerfall\\ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: 'C:\\Users\\someone', platform: 'win32', ...driveFs })).toBe(
      'D:\\Games\\Daggerfall\\ARENA2',
    );
    const gogFs = fakeFs({ 'D:\\GOG Games\\Daggerfall\\DF\\DAGGER\\ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: 'C:\\Users\\someone', platform: 'win32', ...gogFs })).toBe(
      'D:\\GOG Games\\Daggerfall\\DF\\DAGGER\\ARENA2',
    );
    const forkEmbedded = fakeFs({ '/work/myfork/public/ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: '/home/u', platform: 'linux', hintDirs: ['/work/myfork'], ...forkEmbedded })).toBe(
      '/work/myfork/public/ARENA2',
    );
    const forkSibling = fakeFs({ '/work/ARENA2': FILES });
    expect(detectLocalArena2({ env: {}, homeDir: '/home/u', platform: 'linux', hintDirs: ['/work/myfork'], ...forkSibling })).toBe(
      '/work/ARENA2',
    );
  });

  it('climbs ARENA2 parents without returning an extra parent or filesystem root', () => {
    expect(relatedParentDirs('C:\\GOG Games\\Daggerfall\\DF\\DAGGER\\ARENA2', 'win32')).toEqual([
      'C:\\GOG Games\\Daggerfall',
    ]);
    expect(relatedParentDirs('C:\\Daggerfall\\DaggerfallGameFiles\\ARENA2', 'win32')).toEqual([
      'C:\\Daggerfall',
    ]);
    expect(relatedParentDirs('/home/u/bf-work/ARENA2', 'linux')).toEqual([
      '/home/u/bf-work',
    ]);
    expect(relatedParentDirs('D:\\ARENA2', 'win32')).toEqual([]);
    expect(relatedParentDirs('/ARENA2', 'linux')).toEqual([]);
  });

  it('skips reading settings.ini and libraryfolders.vdf when auto-detect is disabled', () => {
    const fs = fakeFs({ '/data/arena': FILES });
    let reads = 0;
    const found = detectLocalArena2({
      env: { ASTROLABE_DISABLE_AUTODETECT: '1' },
      homeDir: '/home/u',
      platform: 'linux',
      ...fs,
      readFileSync: () => {
        reads++;
        return 'MyDaggerfallPath = /data/arena\n';
      },
    });
    expect(found).toBeNull();
    expect(reads).toBe(0);
    expect(fs.checked).toEqual([]);
  });
});
