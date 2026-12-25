import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  BUNNYFALL_TEXTURE_PACKS,
  detectForkTexturePacks,
  inspectAnyForkDir,
  inspectForkDir,
  readForkManifest,
  validateManifestTexturePacks,
} = require('../src/forkDetect.cjs');

type Entry = { name: string; isFile: () => boolean };

/** In-memory POSIX filesystem: files with contents and bare directories. Records every readdir call. */
function memFs(files: Record<string, string>, dirs: string[] = []) {
  const all = new Set<string>([...dirs]);
  for (const f of Object.keys(files)) {
    all.add(f);
    let p = f;
    while (p.lastIndexOf('/') > 0) {
      p = p.slice(0, p.lastIndexOf('/'));
      all.add(p);
    }
  }
  const readdirCalls: string[] = [];
  return {
    readdirCalls,
    existsSync: (p: string) => all.has(p),
    readFileSync: (p: string) => {
      if (!Object.hasOwn(files, p)) throw new Error(`ENOENT ${p}`);
      return files[p]!;
    },
    readdirSync: (p: string): Entry[] => {
      readdirCalls.push(p);
      const prefix = `${p}/`;
      const names = new Set<string>();
      for (const x of all) if (x.startsWith(prefix)) names.add(x.slice(prefix.length).split('/')[0]!);
      return [...names].map((name) => ({ name, isFile: () => Object.hasOwn(files, `${prefix}${name}`) }));
    },
  };
}

const BF = '/forks/bf';
const bunnyfallFiles = (withIndex: boolean): Record<string, string> => {
  const files: Record<string, string> = {
    [`${BF}/public/art/vanilla-enhanced/base/002_0-0.png`]: 'png',
    [`${BF}/public/art/vanilla-enhanced/masked-roads/102-TexArray_46.png`]: 'png',
    [`${BF}/public/art/sands-of-the-alikr/002_0-0.png`]: 'png',
    [`${BF}/public/art/snowfall/302_0-0.png`]: 'png',
  };
  if (withIndex) {
    files[`${BF}/vendor/vanilla-enhanced/vanilla-enhanced.index.json`] = '{}';
    files[`${BF}/vendor/sands-of-the-alikr/sands-of-the-alikr.index.json`] = '{}';
    files[`${BF}/vendor/snowfall/snowfall.index.json`] = '{}';
  }
  return files;
};

describe('P1.4 Bunnyfall texture pack auto-detect', () => {
  it('finds base, sands, and snowfall on and masked roads off', () => {
    const fs = memFs(bunnyfallFiles(true));
    const info = inspectForkDir('bunnyfall', BF, fs.existsSync, 'linux');
    expect(info.valid).toBe(true);
    expect(info.hasTextures).toBe(true);
    const byId = Object.fromEntries(info.texturePacks.map((p: { id: string }) => [p.id, p]));
    expect(Object.keys(byId).sort()).toEqual(['sands-of-the-alikr', 'snowfall', 'vanilla-enhanced-base', 'vanilla-enhanced-masked-roads']);
    expect(byId['vanilla-enhanced-base']).toMatchObject({ kind: 'index-json', enabledByDefault: true, path: 'public/art/vanilla-enhanced/base', subDir: 'base', source: 'fork' });
    expect(byId['sands-of-the-alikr']).toMatchObject({ enabledByDefault: true, subDir: '.' });
    expect(byId['snowfall']).toMatchObject({ enabledByDefault: true });
    expect(byId['vanilla-enhanced-masked-roads']).toMatchObject({ enabledByDefault: false, subDir: 'masked-roads' });
    expect(byId['snowfall'].priority).toBeGreaterThan(byId['vanilla-enhanced-base'].priority);
    expect(info.summary).toContain('4 Texture Packs');
  });

  it('falls back to loose folders when the pack index files are absent', () => {
    const fs = memFs(bunnyfallFiles(false));
    const packs = detectForkTexturePacks('bunnyfall', BF, fs.existsSync, 'linux');
    expect(packs).toHaveLength(BUNNYFALL_TEXTURE_PACKS.length);
    expect(packs.every((p: { kind: string; indexPath?: string }) => p.kind === 'loose-dir' && p.indexPath === undefined)).toBe(true);
  });

  it('reports packs from the detected branch of inspectAnyForkDir', () => {
    const fs = memFs({ ...bunnyfallFiles(true), [`${BF}/src/world/terrainGen.js`]: '', [`${BF}/src/formats/woodsFile.js`]: '' });
    const res = inspectAnyForkDir(BF, { ...fs, platform: 'linux' });
    expect(res.id).toBe('bunnyfall');
    expect(res.texturePacks).toHaveLength(4);
    expect(res.profile.texturePacks).toHaveLength(4);
  });
});

describe('P1.4 DFU and Tamriel Unbound texture pack detection', () => {
  const layouts = [
    { label: 'player build', root: 'DaggerfallUnity_Data/StreamingAssets' },
    { label: 'flat install', root: 'StreamingAssets' },
  ];
  for (const { label, root } of layouts) {
    it(`finds loose Textures and top-level Mods/*.dfmod in a ${label}`, () => {
      const DIR = '/games/dfu';
      const fs = memFs({
        [`${DIR}/DaggerfallUnity.exe`]: '',
        [`${DIR}/${root}/Textures/002_0-0.png`]: 'png',
        [`${DIR}/${root}/Mods/Vanilla Enhanced.dfmod`]: 'bundle',
        [`${DIR}/${root}/Mods/b-roads.DFMOD`]: 'bundle',
        [`${DIR}/${root}/Mods/readme.txt`]: '',
        [`${DIR}/${root}/Mods/nested/deep.dfmod`]: 'bundle',
      }, [`${DIR}/${root}/Mods/folder.dfmod`]);
      const info = inspectForkDir('dfu', DIR, fs.existsSync, 'linux', { readdirSync: fs.readdirSync });
      expect(info.valid).toBe(true);
      expect(info.hasTextures).toBe(true);
      const loose = info.texturePacks.find((p: { id: string }) => p.id === 'streaming-textures');
      expect(loose).toMatchObject({ kind: 'loose-dir', path: `${root}/Textures`, enabledByDefault: true });
      const mods = info.texturePacks.filter((p: { kind: string }) => p.kind === 'dfmod');
      expect(mods.map((p: { path: string }) => p.path)).toEqual([`${root}/Mods/b-roads.DFMOD`, `${root}/Mods/Vanilla Enhanced.dfmod`]);
      expect(mods.map((p: { id: string }) => p.id)).toEqual(['dfmod-b-roads', 'dfmod-vanilla-enhanced']);
      expect(mods.every((p: { enabledByDefault: boolean }) => p.enabledByDefault === false)).toBe(true);
      // One directory listing of Mods; nothing recursive.
      expect(fs.readdirCalls).toEqual([`${DIR}/${root}/Mods`]);
    });
  }

  it('detects packs under a Tamriel Unbound manifest with a DFU base', () => {
    const DIR = '/forks/tu';
    const manifest = { schema: 'astrolabe-fork/1', id: 'tamriel-unbound', name: 'Tamriel Unbound', shortLabel: 'TU', baseRuntime: 'dfu' };
    const fs = memFs({
      [`${DIR}/astrolabe-fork.json`]: JSON.stringify(manifest),
      [`${DIR}/StreamingAssets/Textures/002_0-0.png`]: 'png',
      [`${DIR}/StreamingAssets/Mods/tu-terrain.dfmod`]: 'bundle',
    });
    const res = inspectAnyForkDir(DIR, { ...fs, platform: 'linux' });
    expect(res.valid).toBe(true);
    expect(res.id).toBe('tamriel-unbound');
    expect(res.texturePacks.map((p: { id: string }) => p.id)).toEqual(['streaming-textures', 'dfmod-tu-terrain']);
    expect(res.profile.hasTextures).toBe(true);
  });
});

describe('P1.4 manifest texturePacks validation', () => {
  const DIR = '/forks/custom';
  const fs = memFs({
    [`${DIR}/packs/hd/002_0-0.png`]: 'png',
    [`${DIR}/packs/index.json`]: '{}',
    [`${DIR}/Mods/hd.dfmod`]: 'bundle',
    [`${DIR}/Mods/notmod.zip`]: 'zip',
  });
  const validate = (raw: unknown) => validateManifestTexturePacks(DIR, raw, { existsSync: fs.existsSync, platform: 'linux' });

  it('accepts valid loose, index, and dfmod entries with defaults filled in', () => {
    const { packs, errors } = validate([
      { id: 'hd', label: 'HD Pack', kind: 'loose-dir', path: 'packs/hd', priority: 50 },
      { id: 'idx', kind: 'index-json', path: 'packs/hd', indexPath: 'packs/index.json', subDir: '.' },
      { id: 'mod', kind: 'dfmod', path: 'Mods/hd.dfmod', enabledByDefault: false },
    ]);
    expect(errors).toEqual([]);
    expect(packs).toEqual([
      { id: 'hd', label: 'HD Pack', kind: 'loose-dir', path: 'packs/hd', source: 'fork', enabledByDefault: true, priority: 50 },
      { id: 'idx', label: 'idx', kind: 'index-json', path: 'packs/hd', indexPath: 'packs/index.json', subDir: '.', source: 'fork', enabledByDefault: true, priority: 20 },
      { id: 'mod', label: 'mod', kind: 'dfmod', path: 'Mods/hd.dfmod', source: 'fork', enabledByDefault: false, priority: 30 },
    ]);
  });

  it('rejects traversal, absolute paths, escapes, and duplicate ids', () => {
    const { packs, errors } = validate([
      { id: 'ok', kind: 'loose-dir', path: 'packs/hd' },
      { id: 'up', kind: 'loose-dir', path: '../outside' },
      { id: 'deep', kind: 'loose-dir', path: 'packs/../../etc' },
      { id: 'abs', kind: 'loose-dir', path: '/etc/textures' },
      { id: 'win', kind: 'loose-dir', path: 'C:\\Windows' },
      { id: 'idx-escape', kind: 'index-json', path: 'packs/hd', indexPath: '../index.json' },
      { id: 'sub-escape', kind: 'loose-dir', path: 'packs/hd', subDir: '../x' },
      { id: 'OK', kind: 'loose-dir', path: 'packs/hd' },
      { id: 'bad id?', kind: 'loose-dir', path: 'packs/hd' },
      { id: 'zip', kind: 'dfmod', path: 'Mods/notmod.zip' },
      { id: 'missing', kind: 'loose-dir', path: 'packs/none' },
      { id: 'user', kind: 'loose-dir', path: 'packs/hd', source: 'user' },
      { id: 'kind', kind: 'zip', path: 'packs/hd' },
    ]);
    expect(packs.map((p: { id: string }) => p.id)).toEqual(['ok']);
    expect(errors).toHaveLength(12);
    expect(errors.join('\n')).toMatch(/texturePacks\[1\]\.path escapes/);
    expect(errors.join('\n')).toMatch(/texturePacks\[7\]\.id 'OK' is a duplicate/);
    expect(validate('nope').errors).toEqual(['texturePacks must be an array']);
  });

  it('keeps the manifest valid and surfaces pack errors from astrolabe-fork.json', () => {
    const manifest = {
      schema: 'astrolabe-fork/1',
      name: 'Custom',
      baseRuntime: 'dfu',
      hooks: { texturePacks: [{ id: 'hd', kind: 'loose-dir', path: 'packs/hd' }, { id: 'esc', kind: 'loose-dir', path: '../../x' }] },
    };
    const mfs = memFs({ [`${DIR}/packs/hd/002_0-0.png`]: 'png', [`${DIR}/astrolabe-fork.json`]: JSON.stringify(manifest) });
    const res = readForkManifest(DIR, { ...mfs, platform: 'linux' });
    expect(res.valid).toBe(true);
    expect(res.manifest.hooks.texturePacks.map((p: { id: string }) => p.id)).toEqual(['hd']);
    expect(res.manifest.texturePackErrors).toHaveLength(1);
  });
});
