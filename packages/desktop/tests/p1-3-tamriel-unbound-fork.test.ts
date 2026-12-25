import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { discoverNearbyForks, FORK_PRESETS, readForkManifest, validateWorldMap } = require('../src/forkDetect.cjs');

const ENV_KEY = 'ASTROLABE_TAMRIEL_UNBOUND_DIR';
const DIR = '/forks/tu';

const TU_MANIFEST = {
  schema: 'astrolabe-fork/1',
  id: 'tamriel-unbound',
  name: 'Tamriel Unbound',
  shortLabel: 'TU',
  baseRuntime: 'dfu',
  worldMap: { width: 1000, height: 500, regionCount: 3, regionNames: ['Alik\'r Desert', 'Dragontail Mountains', 'Glenpoint Foothills'] },
};

/** In-memory filesystem; nothing touches disk. */
function fakeFs(files: Record<string, string>, dirs: string[]) {
  return {
    existsSync: (p: string) => Object.hasOwn(files, p) || dirs.includes(p),
    readFileSync: (p: string) => {
      if (!Object.hasOwn(files, p)) throw new Error(`ENOENT ${p}`);
      return files[p]!;
    },
    readdirSync: () => [],
  };
}

describe('P1.3 Tamriel Unbound desktop fork detection', () => {
  it('declares the Tamriel Unbound preset on its environment key', () => {
    expect(FORK_PRESETS['tamriel-unbound']).toMatchObject({ id: 'tamriel-unbound', name: 'Tamriel Unbound', shortLabel: 'TU', baseRuntime: 'dfu', envKey: ENV_KEY });
  });

  it('validates worldMap fields and rejects bad values cleanly', () => {
    expect(validateWorldMap(TU_MANIFEST.worldMap)).toEqual({ ok: true, worldMap: TU_MANIFEST.worldMap });
    for (const raw of [{ width: -1 }, { height: 2.5 }, { regionCount: 1, regionNames: ['A', 'B'] }, { regionNames: [''] }, { width: 99999 }, null, 'map', [1]]) {
      const res = validateWorldMap(raw);
      expect(res.ok, JSON.stringify(raw)).toBe(false);
      expect(typeof res.error).toBe('string');
    }
  });

  it('reads worldMap from astrolabe-fork.json and rejects an invalid one', () => {
    const ok = readForkManifest(DIR, { ...fakeFs({ [`${DIR}/astrolabe-fork.json`]: JSON.stringify(TU_MANIFEST) }, [DIR]), platform: 'linux' });
    expect(ok.valid).toBe(true);
    expect(ok.manifest).toMatchObject({ id: 'tamriel-unbound', baseRuntime: 'dfu', worldMap: { width: 1000, height: 500, regionCount: 3 } });

    const bad = { ...TU_MANIFEST, worldMap: { width: 'wide' } };
    const res = readForkManifest(DIR, { ...fakeFs({ [`${DIR}/astrolabe-fork.json`]: JSON.stringify(bad) }, [DIR]), platform: 'linux' });
    expect(res.valid).toBe(false);
    expect(res.error).toContain('worldMap');

    const plain = { schema: 'astrolabe-fork/1', name: 'Plain', baseRuntime: 'dfu' };
    const plainRes = readForkManifest(DIR, { ...fakeFs({ [`${DIR}/astrolabe-fork.json`]: JSON.stringify(plain) }, [DIR]), platform: 'linux' });
    expect(plainRes.valid).toBe(true);
    expect('worldMap' in plainRes.manifest).toBe(false);
  });

  it('discovers a Tamriel Unbound folder from ASTROLABE_TAMRIEL_UNBOUND_DIR', () => {
    const bare = fakeFs({}, [DIR]);
    const found = discoverNearbyForks({ env: { [ENV_KEY]: DIR }, homeDir: '', platform: 'linux', ...bare });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: 'tamriel-unbound', shortLabel: 'TU', baseRuntime: 'dfu', dir: DIR, source: 'detected' });

    const withManifest = fakeFs({ [`${DIR}/astrolabe-fork.json`]: JSON.stringify(TU_MANIFEST) }, [DIR]);
    const found2 = discoverNearbyForks({ env: { [ENV_KEY]: DIR }, homeDir: '', platform: 'linux', ...withManifest });
    expect(found2).toHaveLength(1);
    expect(found2[0]).toMatchObject({ id: 'tamriel-unbound', source: 'manifest', worldMap: { width: 1000 } });

    expect(discoverNearbyForks({ env: { [ENV_KEY]: '/forks/missing' }, homeDir: '', platform: 'linux', ...bare })).toEqual([]);
    expect(discoverNearbyForks({ env: { [ENV_KEY]: DIR, ASTROLABE_DISABLE_AUTODETECT: '1' }, homeDir: '', platform: 'linux', ...bare })).toEqual([]);
  });
});
