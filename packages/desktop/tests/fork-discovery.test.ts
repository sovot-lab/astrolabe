import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { discoverNearbyForks, inspectAnyForkDir } = require('../src/forkDetect.cjs');
const TEST_TMP = path.resolve(__dirname, '..', '..', '..', 'tmp');
const made: string[] = [];

function scratch(): string {
  mkdirSync(TEST_TMP, { recursive: true });
  const dir = mkdtempSync(path.join(TEST_TMP, 'forks-'));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FS = { existsSync, readdirSync, readFileSync: (p: string, enc?: 'utf8') => readFileSync(p, enc), platform: process.platform, realpathSync: realpathSync.native };
const manifest = (hooks: Record<string, unknown>) => JSON.stringify({ schema: 'astrolabe-fork/1', name: 'Iron', baseRuntime: 'dfu', hooks });

describe('fork discovery in a crowded Games folder', () => {
  it('finds a manifest fork listed after many other entries', () => {
    const home = scratch();
    const games = path.join(home, 'Games');
    for (let i = 0; i < 40; i++) {
      mkdirSync(path.join(games, `a${String(i).padStart(2, '0')}`), { recursive: true });
    }
    mkdirSync(path.join(games, 'zz-iron'));
    writeFileSync(path.join(games, 'zz-iron', 'astrolabe-fork.json'), manifest({}));
    const found = discoverNearbyForks({ env: {}, homeDir: home, ...FS, readdirSync: (p: string, o: object) => (readdirSync(p, o as { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name)) });
    expect(found.map((f: { folderName: string }) => f.folderName)).toContain('zz-iron');
  });
});

describe('a manifest texturesDir', () => {
  const inspect = (hooks: Record<string, unknown>) => {
    const dir = scratch();
    for (const rel of ['MyTex', 'StreamingAssets/Textures']) mkdirSync(path.join(dir, rel), { recursive: true });
    writeFileSync(path.join(dir, 'astrolabe-fork.json'), manifest(hooks));
    return inspectAnyForkDir(dir, FS).profile.texturePacks as Array<{ path: string }>;
  };

  it('is offered as a pack beside the detected ones', () => {
    expect(inspect({ texturesDir: 'MyTex' }).map((p) => p.path)).toEqual(['MyTex', 'StreamingAssets/Textures']);
  });

  it('is not repeated when a pack already covers it', () => {
    expect(inspect({ texturesDir: 'StreamingAssets/Textures' }).map((p) => p.path)).toEqual(['StreamingAssets/Textures']);
  });
});
