import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const forkDetect = require('../src/forkDetect.cjs');
const { discoverNearbyForks, detectForkTexturePacks, inspectAnyForkDir, resolveInsideFork } = forkDetect;
const { buildExecutionPlan, createTrustGate, describePlan } = require('../src/trustStore.cjs');

const TEST_TMP = path.resolve(__dirname, '..', '..', '..', 'tmp');
const made: string[] = [];
function scratch(prefix: string): string {
  mkdirSync(TEST_TMP, { recursive: true });
  const dir = mkdtempSync(path.join(TEST_TMP, `${prefix}-`));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const FS = { existsSync, readFileSync: (p: string, enc?: 'utf8') => readFileSync(p, enc), platform: process.platform, realpathSync: realpathSync.native };
const PLAN_DEPS = { realpathSync: realpathSync.native, platform: process.platform, existsSync, readFileSync: (p: string) => readFileSync(p) };

function put(root: string, rel: string, text: string): void {
  const file = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

describe('C-P1-42 granting a discovered preset keeps its identity', () => {
  it('overlays the preset id onto the inspection of a manifest-less folder', () => {
    const dir = scratch('p142');
    put(dir, 'Textures/readme.txt', 'x');
    const discovered = discoverNearbyForks({ env: { ASTROLABE_TAMRIEL_UNBOUND_DIR: dir }, homeDir: '', ...FS });
    expect(discovered[0]).toMatchObject({ id: 'tamriel-unbound', source: 'detected' });
    const granted = forkDetect.applyDiscoveredIdentity(inspectAnyForkDir(dir, FS), discovered[0]);
    expect(granted).toMatchObject({ valid: true, id: 'tamriel-unbound', name: 'Tamriel Unbound', shortLabel: 'TU', baseRuntime: 'dfu' });
    expect(granted.profile.targetId).toBe('tamriel-unbound');
  });

  it('leaves manifest inspections alone', () => {
    const insp = { valid: true, source: 'manifest', id: 'mine', name: 'Mine', shortLabel: 'M', baseRuntime: 'dfu', profile: { targetId: 'mine' } };
    expect(forkDetect.applyDiscoveredIdentity(insp, { id: 'tamriel-unbound', source: 'detected' })).toBe(insp);
  });
});

describe('C-P2-32 drive and share roots', () => {
  it('resolves a hook inside a win32 drive root', () => {
    expect(resolveInsideFork('C:\\', 'hook.mjs', 'win32')).toBe('hook.mjs');
    expect(resolveInsideFork('\\\\host\\share\\', 'a/hook.mjs', 'win32')).toBe('a/hook.mjs');
    expect(resolveInsideFork('/', 'hook.mjs', 'linux')).toBe('hook.mjs');
  });
});

describe('C-P2-33 duplicate dfmod ids', () => {
  it('gives each dfmod with the same slug its own id', () => {
    const root = '/g';
    const names = ['My Mod.dfmod', 'MY_MOD.dfmod', 'my-mod.dfmod'];
    const files = new Set([`${root}/DaggerfallUnity_Data/StreamingAssets/Mods`]);
    const packs = detectForkTexturePacks('dfu', root, (p: string) => files.has(p), 'linux', {
      readdirSync: () => names.map((name) => ({ name, isFile: () => true })),
    });
    const ids = packs.filter((p: { kind: string }) => p.kind === 'dfmod').map((p: { id: string }) => p.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^dfmod-my-mod/);
  });
});

describe('C-P2-34 trust digest covers imports', () => {
  function forkWith(hook: string, extra: Record<string, string>): string {
    const fork = scratch('p234');
    put(fork, 'hook.mjs', hook);
    for (const [rel, text] of Object.entries(extra)) put(fork, rel, text);
    return fork;
  }
  const insp = { baseRuntime: 'dfu', hooks: { terrainAdapter: 'hook.mjs' } };

  it('changes the digest when a relatively imported file changes', () => {
    const fork = forkWith("import { h } from './lib/helper.mjs';\nexport const x = h;\n", { 'lib/helper.mjs': "export * from './deep.mjs';\n", 'lib/deep.mjs': 'export const h = 1;\n' });
    const before = buildExecutionPlan(fork, insp, PLAN_DEPS)!;
    put(fork, 'lib/deep.mjs', 'export const h = 2;\n');
    const after = buildExecutionPlan(fork, insp, PLAN_DEPS)!;
    expect(after.digest).not.toBe(before.digest);
    expect(describePlan(after)).toContain('lib/deep.mjs');
  });

  it('flags an import that leaves the fork root and refuses to trust it', async () => {
    const parent = scratch('p234esc');
    const fork = path.join(parent, 'fork');
    put(fork, 'hook.mjs', "import '../outside.js';\n");
    put(parent, 'outside.js', 'export {};\n');
    const plan = buildExecutionPlan(fork, insp, PLAN_DEPS)!;
    expect(plan.escapes.length).toBeGreaterThan(0);
    const res = await createTrustGate({ isTrusted: () => true } as never, null)(plan);
    expect(res.ok).toBe(false);
  });

  it('flags command arguments that escape the fork root', () => {
    const fork = forkWith('export {};\n', {});
    const plan = buildExecutionPlan(fork, { baseRuntime: 'dfu', hooks: { terrainCommand: ['$NODE', './hook.mjs', '../outside.js'] } }, PLAN_DEPS)!;
    expect(plan.escapes.length).toBeGreaterThan(0);
  });
});

class FakeWorker extends EventEmitter {
  posted: Array<{ id: number }> = [];
  terminated = false;
  postMessage(msg: { id: number }) { this.posted.push(msg); }
  terminate() { this.terminated = true; queueMicrotask(() => this.emit('exit', 1)); return Promise.resolve(1); }
}

describe('C-P2-24 and C-P2-25 fork worker lifecycle', () => {
  function host(timeoutMs = 20) {
    const workers: FakeWorker[] = [];
    const h = require('../src/forkWorkerHost.cjs').createForkWorkerHost({ createWorker: () => { const w = new FakeWorker(); workers.push(w); return w; }, timeoutMs });
    return { h, workers };
  }

  it('respawns the worker when the approved digest of a fork changes', async () => {
    const { h, workers } = host(1000);
    const first = h.request({ kind: 'terrain' }, { key: '/f', digest: 'a', timeoutError: 't' });
    workers[0].emit('message', { id: workers[0].posted[0].id, ok: true });
    await first;
    const same = h.request({ kind: 'terrain' }, { key: '/f', digest: 'a', timeoutError: 't' });
    expect(workers).toHaveLength(1);
    workers[0].emit('message', { id: workers[0].posted[1].id, ok: true });
    await same;
    const changed = h.request({ kind: 'terrain' }, { key: '/f', digest: 'b', timeoutError: 't' });
    expect(workers).toHaveLength(2);
    expect(workers[0].terminated).toBe(true);
    workers[1].emit('message', { id: workers[1].posted[0].id, ok: true });
    expect(await changed).toMatchObject({ ok: true });
  });

  it('terminates a wedged worker on timeout and fails its other requests', async () => {
    const { h, workers } = host(20);
    const slow = h.request({ kind: 'terrain' }, { key: '/f', digest: 'a', timeoutError: 'Timed out' });
    const other = h.request({ kind: 'terrain' }, { key: '/g', digest: 'a', timeoutError: 'Timed out' });
    expect(await slow).toEqual({ ok: false, error: 'Timed out' });
    expect(workers[0].terminated).toBe(true);
    const otherRes = await other;
    expect(otherRes.ok).toBe(false);
    expect(otherRes.error).toMatch(/restarted/);
    const next = h.request({ kind: 'terrain' }, { key: '/f', digest: 'a', timeoutError: 'Timed out' });
    expect(workers).toHaveLength(2);
    workers[1].emit('message', { id: workers[1].posted[0].id, ok: true });
    expect(await next).toMatchObject({ ok: true });
  });
});

describe('C-P2-31 live socket listeners', () => {
  it('ignores events from a socket that is no longer current', () => {
    const { bindLiveSocket } = require('../src/liveBridge.cjs');
    const old = new EventTarget();
    const next = new EventTarget();
    let current: EventTarget = old;
    const sent: unknown[] = [];
    bindLiveSocket(old, (m: unknown) => sent.push(m), () => current === old);
    bindLiveSocket(next, (m: unknown) => sent.push(m), () => current === next);
    current = next;
    next.dispatchEvent(new Event('open'));
    old.dispatchEvent(new Event('close'));
    expect(sent).toEqual([{ type: 'open' }]);
  });
});
