import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  candidateForkPaths,
  detectLocalFork,
  discoverNearbyForks,
  inspectForkDir,
  resolveBunnyfallCandidate,
} = require('../src/forkDetect.cjs') as typeof import('../src/forkDetect.cjs');

function fakeExists(paths: string[]) {
  const set = new Set(paths);
  const checked: string[] = [];
  const existsSync = (p: string) => {
    checked.push(p);
    return set.has(p);
  };
  return { existsSync, checked };
}

describe('fork install detection', () => {
  it('inspects a valid Bunnyfall checkout with live terrainGen, erosion, and rivers', () => {
    const fs = fakeExists([
      'C:\\Games\\Bunnyfall\\public\\erosion\\horizon.bin',
      'C:\\Games\\Bunnyfall\\public\\rivers\\rivers.bin',
      'C:\\Games\\Bunnyfall\\src\\world\\terrainGen.js',
      'C:\\Games\\Bunnyfall\\src\\formats\\woodsFile.js',
    ]);
    const info = inspectForkDir('bunnyfall', 'C:\\Games\\Bunnyfall', fs.existsSync, 'win32');
    expect(info.valid).toBe(true);
    expect(info.hasErosion).toBe(true);
    expect(info.hasRivers).toBe(true);
    expect(info.hasTerrainGen).toBe(true);
    expect(info.erosionRelDir).toBe('public/erosion');
    expect(info.riversRelPath).toBe('public/rivers/rivers.bin');
  });

  it('rejects cross-fork selection between Bunnyfall, DFO, and plain ARENA2', () => {
    const bfFs = fakeExists([
      'C:\\Games\\Bunnyfall\\src\\world\\landforms.js',
      'C:\\Games\\Bunnyfall\\src\\world\\terrainGen.js',
      'C:\\Games\\Bunnyfall\\src\\formats\\woodsFile.js',
      'C:\\Games\\Bunnyfall\\public\\erosion\\horizon.bin',
    ]);
    expect(inspectForkDir('dfo', 'C:\\Games\\Bunnyfall', bfFs.existsSync, 'win32').valid).toBe(false);
    expect(inspectForkDir('dfu', 'C:\\Games\\Bunnyfall', bfFs.existsSync, 'win32').valid).toBe(false);

    const dfoFs = fakeExists([
      'C:\\Games\\DaggerfallOnline\\src\\world\\landforms.js',
      'C:\\Games\\DaggerfallOnline\\src\\world\\terrain\\terrainGen.js',
      'C:\\Games\\DaggerfallOnline\\src\\formats\\woodsFile.js',
      'C:\\Games\\DaggerfallOnline\\WORLD_2.0.md',
    ]);
    const dfoOk = inspectForkDir('dfo', 'C:\\Games\\DaggerfallOnline', dfoFs.existsSync, 'win32');
    expect(dfoOk.valid).toBe(true);
    expect(dfoOk.hasTerrainGen).toBe(true);
    expect(inspectForkDir('bunnyfall', 'C:\\Games\\DaggerfallOnline', dfoFs.existsSync, 'win32').valid).toBe(false);

    const plainArena2 = fakeExists(['C:\\Daggerfall\\ARENA2\\WOODS.WLD']);
    expect(inspectForkDir('dfu', 'C:\\Daggerfall', plainArena2.existsSync, 'win32').valid).toBe(false);
  });

  it('inspects a valid DFU install with StreamingAssets textures', () => {
    const fs = fakeExists([
      'C:\\Games\\DaggerfallUnity\\DaggerfallUnity_Data\\StreamingAssets\\Textures',
      'C:\\Games\\DaggerfallUnity\\DaggerfallUnity.exe',
    ]);
    const info = inspectForkDir('dfu', 'C:\\Games\\DaggerfallUnity', fs.existsSync, 'win32');
    expect(info.valid).toBe(true);
    expect(info.hasTextures).toBe(true);
    expect(info.texturesRelDir).toBe('DaggerfallUnity_Data/StreamingAssets/Textures');
  });

  it('honors savedDir, env overrides, and ASTROLABE_DISABLE_AUTODETECT=1', () => {
    const fs = fakeExists([
      '/custom/bf/src/world/terrainGen.js',
      '/custom/bf/src/formats/woodsFile.js',
      '/saved/dfo/WORLD_2.0.md',
    ]);
    const envHit = detectLocalFork('bunnyfall', {
      env: { ASTROLABE_BUNNYFALL_DIR: '/custom/bf' },
      homeDir: '/home/u',
      platform: 'linux',
      existsSync: fs.existsSync,
    });
    expect(envHit?.dir).toBe('/custom/bf');

    const savedHit = detectLocalFork('dfo', {
      env: {},
      savedDir: '/saved/dfo',
      homeDir: '/home/u',
      platform: 'linux',
      existsSync: fs.existsSync,
    });
    expect(savedHit?.dir).toBe('/saved/dfo');

    const disabled = detectLocalFork('bunnyfall', {
      env: { ASTROLABE_DISABLE_AUTODETECT: '1', ASTROLABE_BUNNYFALL_DIR: '/custom/bf' },
      homeDir: '/home/u',
      platform: 'linux',
      existsSync: fs.existsSync,
    });
    expect(disabled).toBeNull();
  });

  it('has no built-in personal install paths and only probes generic per-user folders', () => {
    for (const target of ['bunnyfall', 'dfu', 'dfo'] as const) {
      const folder = target === 'bunnyfall' ? 'Bunnyfall' : target === 'dfo' ? 'DaggerfallOnline' : 'DaggerfallUnity';
      expect(candidateForkPaths(target, 'win32', 'C:\\Users\\u')).toEqual([
        `C:\\Users\\u\\Games\\${folder}`,
        `C:\\Users\\u\\${folder}`,
      ]);
      expect(candidateForkPaths(target, 'win32', '')).toEqual([]);
    }
    const fs = fakeExists([]);
    expect(detectLocalFork('bunnyfall', { env: {}, homeDir: 'C:\\Users\\u', platform: 'win32', existsSync: fs.existsSync })).toBeNull();
    expect(fs.checked.some((p) => p.toLowerCase().startsWith('c:\\daggerfall'))).toBe(false);

    const scanned: string[] = [];
    discoverNearbyForks({
      env: {}, homeDir: 'C:\\Users\\u', platform: 'win32',
      existsSync: (p: string) => { scanned.push(p); return false; },
      readFileSync: () => '', readdirSync: () => [],
    });
    expect(scanned.some((p) => p.toLowerCase().startsWith('c:\\daggerfall'))).toBe(false);
  });

  it('checks LOCALAPPDATA, secondary Windows Games drives, and hintDirs', () => {
    expect(
      candidateForkPaths('bunnyfall', 'win32', 'C:\\Users\\someone', { LOCALAPPDATA: 'C:\\Users\\someone\\AppData\\Local' }),
    ).toEqual([
      'C:\\Users\\someone\\Games\\Bunnyfall',
      'C:\\Users\\someone\\Bunnyfall',
      'C:\\Users\\someone\\AppData\\Local\\Programs\\Bunnyfall',
      'C:\\Users\\someone\\AppData\\Local\\Bunnyfall',
    ]);

    const driveFs = fakeExists(['D:\\Games\\Bunnyfall\\src\\world\\terrainGen.js', 'D:\\Games\\Bunnyfall\\src\\formats\\woodsFile.js']);
    expect(detectLocalFork('bunnyfall', { env: {}, homeDir: 'C:\\Users\\someone', platform: 'win32', existsSync: driveFs.existsSync })?.dir).toBe(
      'D:\\Games\\Bunnyfall',
    );

    const hintFs = fakeExists(['/bundle/Bunnyfall/src/world/terrainGen.js', '/bundle/Bunnyfall/src/formats/woodsFile.js']);
    expect(detectLocalFork('bunnyfall', { env: {}, homeDir: '/home/u', platform: 'linux', hintDirs: ['/bundle'], existsSync: hintFs.existsSync })?.dir).toBe(
      '/bundle/Bunnyfall',
    );
  });

  it('unwraps a 1-level Bunnyfall container by highest capability, name tiebreak, and realpath safety', () => {
    const files = new Set([
      '/wrap/alpha/public/erosion/horizon.bin',
      '/wrap/alpha/public/rivers/rivers.bin',
      '/wrap/bunnyfall-rel/src/world/terrainGen.js',
      '/wrap/bunnyfall-rel/src/formats/woodsFile.js',
      '/wrap/z-copy/src/world/terrainGen.js',
      '/wrap/z-copy/src/formats/woodsFile.js',
      '/wrap/escaped/src/world/terrainGen.js',
      '/wrap/escaped/src/formats/woodsFile.js',
      '/wrap/nested/deep/src/world/terrainGen.js',
      '/wrap/nested/deep/src/formats/woodsFile.js',
      '/wrap',
    ]);
    const dirs: Record<string, string[]> = {
      '/wrap': ['alpha', 'z-copy', 'bunnyfall-rel', 'escaped', 'nested'],
      '/wrap/nested': ['deep'],
    };
    const hit = resolveBunnyfallCandidate('/wrap', (p: string) => files.has(p), 'linux', {
      readdirSync: (p: string) => (dirs[p] ?? []).map((name) => ({ name, isDirectory: () => true })),
      realpathSync: (p: string) => (p === '/wrap/escaped' ? '/outside/escaped' : p),
    });
    expect(hit?.dir).toBe('/wrap/bunnyfall-rel');

    const tooDeep = resolveBunnyfallCandidate('/wrap', (p: string) => p === '/wrap' || p.startsWith('/wrap/nested/deep/'), 'linux', {
      readdirSync: (p: string) => (dirs[p] ?? []).map((name) => ({ name, isDirectory: () => true })),
    });
    expect(tooDeep).toBeNull();
  });

  it('discovers manifest-less Bunnyfall checkouts inside Games and hintDirs', () => {
    const files = new Set([
      '/home/u/Games',
      '/home/u/Games/Bunnyfall-main/src/world/terrainGen.js',
      '/home/u/Games/Bunnyfall-main/src/formats/woodsFile.js',
    ]);
    const found = discoverNearbyForks({
      env: {},
      homeDir: '/home/u',
      platform: 'linux',
      existsSync: (p: string) => files.has(p),
      readFileSync: () => { throw new Error('ENOENT'); },
      readdirSync: (p: string) => (p === '/home/u/Games' ? [{ name: 'Bunnyfall-main', isDirectory: () => true }] : []),
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: 'bunnyfall', folderName: 'Bunnyfall-main', dir: '/home/u/Games/Bunnyfall-main' });

    const hinted = new Set([
      '/bundle',
      '/bundle/Bunnyfall-v2/public/erosion/horizon.bin',
    ]);
    const foundHint = discoverNearbyForks({
      env: {},
      homeDir: '/home/u',
      platform: 'linux',
      hintDirs: ['/bundle'],
      existsSync: (p: string) => hinted.has(p),
      readFileSync: () => { throw new Error('ENOENT'); },
      readdirSync: (p: string) => (p === '/bundle' ? [{ name: 'Bunnyfall-v2', isDirectory: () => true }] : []),
    });
    expect(foundHint).toHaveLength(1);
    expect(foundHint[0]).toMatchObject({ id: 'bunnyfall', folderName: 'Bunnyfall-v2' });
  });

  it('ignores unrelated folder names without a manifest and prefers exact bunnyfall over Bunnyfall-2', () => {
    const files = new Set([
      '/scan',
      '/scan/bf-deep-sweep/src/world/terrainGen.js',
      '/scan/bf-deep-sweep/src/formats/woodsFile.js',
      '/scan/Bunnyfall-2/src/world/terrainGen.js',
      '/scan/Bunnyfall-2/src/formats/woodsFile.js',
      '/scan/bunnyfall/src/world/terrainGen.js',
      '/scan/bunnyfall/src/formats/woodsFile.js',
    ]);
    const onlyUnrelated = discoverNearbyForks({
      env: {},
      homeDir: '/home/u',
      platform: 'linux',
      hintDirs: ['/scan'],
      existsSync: (p: string) => p === '/scan' || p.startsWith('/scan/bf-deep-sweep/'),
      readFileSync: () => { throw new Error('ENOENT'); },
      readdirSync: (p: string) => (p === '/scan' ? [{ name: 'bf-deep-sweep', isDirectory: () => true }] : []),
    });
    expect(onlyUnrelated).toEqual([]);

    const ordered = discoverNearbyForks({
      env: {},
      homeDir: '/home/u',
      platform: 'linux',
      hintDirs: ['/scan'],
      existsSync: (p: string) => files.has(p),
      readFileSync: () => { throw new Error('ENOENT'); },
      readdirSync: (p: string) =>
        p === '/scan'
          ? [
              { name: 'bf-deep-sweep', isDirectory: () => true },
              { name: 'Bunnyfall-2', isDirectory: () => true },
              { name: 'bunnyfall', isDirectory: () => true },
            ]
          : [],
    });
    expect(ordered[0]).toMatchObject({ id: 'bunnyfall', folderName: 'bunnyfall', dir: '/scan/bunnyfall' });
    expect(ordered.some((f: { folderName: string }) => f.folderName === 'bf-deep-sweep')).toBe(false);
  });

  it('keeps env overrides working and rejects an env folder that is empty', () => {
    const fs = fakeExists(['/forks/dfo/WORLD_2.0.md']);
    expect(detectLocalFork('dfo', { env: { ASTROLABE_DFO_DIR: '/forks/dfo' }, platform: 'linux', existsSync: fs.existsSync })?.dir).toBe('/forks/dfo');
    expect(detectLocalFork('bunnyfall', { env: { ASTROLABE_BUNNYFALL_DIR: '/forks/empty' }, platform: 'linux', existsSync: fs.existsSync })).toBeNull();
    expect(detectLocalFork('bunnyfall', { env: { ASTROLABE_BUNNYFALL_DIR: '   ' }, platform: 'linux', existsSync: fs.existsSync })).toBeNull();
  });
});
