import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const policy = require('../src/policy.cjs');
const { inspectAnyForkDir, readForkManifest, resolveInsideFork } = require('../src/forkDetect.cjs');
const { TrustedForkExecution, buildExecutionPlan, createTrustGate, describePlan } = require('../src/trustStore.cjs');

const TEST_TMP = path.resolve(__dirname, '..', '..', '..', 'tmp');
const WORKER_PATH = path.resolve(__dirname, '../src/forkTerrainWorker.mjs');
const REAL = { realpathSync: realpathSync.native, platform: process.platform };
const FS = { existsSync, readFileSync: (p: string, enc?: 'utf8') => readFileSync(p, enc), platform: process.platform, realpathSync: realpathSync.native };
const PLAN_DEPS = { ...REAL, existsSync, readFileSync: (p: string) => readFileSync(p) };
const STORE_FS = { readFileSync: (p: string, enc: 'utf8') => readFileSync(p, enc), writeFileSync, renameSync, mkdirSync, rmSync };
const made: string[] = [];
const links: string[] = [];

function scratch(prefix: string): string {
  mkdirSync(TEST_TMP, { recursive: true });
  const dir = mkdtempSync(path.join(TEST_TMP, `${prefix}-`));
  made.push(dir);
  return dir;
}

/** Directory link that leaves its parent: a junction on Windows (no admin rights needed), a symlink elsewhere. */
function linkDir(target: string, link: string): void {
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  links.push(link);
}

function writeManifestFork(dir: string, name = 'Ironreach'): void {
  mkdirSync(path.join(dir, 'hooks'), { recursive: true });
  writeFileSync(path.join(dir, 'hooks', 'compile.mjs'), 'export function compileDocument() { return null; }\n');
  writeFileSync(
    path.join(dir, 'astrolabe-fork.json'),
    JSON.stringify({ schema: 'astrolabe-fork/1', id: 'ironreach', name, baseRuntime: 'dfu', hooks: { compilerAdapter: 'hooks/compile.mjs', compilerCommand: ['$NODE', './hooks/compile.mjs'] } }),
  );
}

function callWorker(msg: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_PATH);
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Worker timed out'));
    }, 10000);
    worker.on('message', (reply) => {
      if (reply.type) return;
      clearTimeout(timer);
      void worker.terminate();
      resolve(reply);
    });
    worker.once('error', (err) => {
      clearTimeout(timer);
      void worker.terminate();
      reject(err);
    });
    worker.postMessage(msg);
  });
}

const HOOK_PROJECT = { schema: 'astrolabe-doc/4', id: 'p', title: 'P', entryStageId: 's', stageOrder: ['s'], stages: { s: { id: 's' } }, assets: {} };

afterEach(() => {
  // Remove links first so cleanup never walks through them.
  while (links.length) unlinkSync(links.pop()!);
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true });
});

describe('fork execution trust is separate from folder read grants', () => {
  it('fails closed without approval, persists explicit approval, and invalidates trust when the manifest changes', async () => {
    const fork = scratch('trust-fork');
    const userData = scratch('trust-userdata');
    writeManifestFork(fork);
    const insp = inspectAnyForkDir(fork, FS);
    const plan = buildExecutionPlan(fork, insp, PLAN_DEPS);
    expect(plan.scripts).toEqual(['hooks/compile.mjs']);
    expect(plan.commands).toEqual([['$NODE', './hooks/compile.mjs']]);
    expect(plan.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(describePlan(plan)).toContain(realpathSync.native(fork));
    expect(describePlan(plan)).toContain('$NODE ./hooks/compile.mjs');

    // A read grant exists, but there is no trust entry and no way to ask: execution is refused.
    const grants = policy.addGrant([], fork, 'read', 64);
    expect(grants[0]).toEqual({ path: fork, write: false });
    const store = new TrustedForkExecution(path.join(userData, 'trusted-forks.json'), STORE_FS);
    store.load();
    const nonInteractive = await createTrustGate(store, null)(plan);
    expect(nonInteractive.ok).toBe(false);
    expect(existsSync(path.join(userData, 'trusted-forks.json'))).toBe(false);

    // A declined prompt is asked once for concurrent requests and remembered for the session.
    let asked = 0;
    const declineGate = createTrustGate(store, async () => {
      asked++;
      return false;
    });
    const declined = await Promise.all([declineGate(plan), declineGate(plan), declineGate(plan)]);
    expect(declined.every((r: { ok: boolean }) => !r.ok)).toBe(true);
    expect(asked).toBe(1);
    expect((await declineGate(plan)).ok).toBe(false);
    expect(asked).toBe(1);

    // Explicit approval is persisted under userData, keyed by real path and digest.
    const fresh = new TrustedForkExecution(path.join(userData, 'trusted-forks.json'), STORE_FS);
    const approveGate = createTrustGate(fresh, async () => true);
    expect((await approveGate(plan)).ok).toBe(true);
    const saved = JSON.parse(readFileSync(path.join(userData, 'trusted-forks.json'), 'utf8'));
    expect(saved.entries[0].digest).toBe(plan.digest);
    expect(saved.entries[0].root).toBe(plan.root);

    const reloaded = new TrustedForkExecution(path.join(userData, 'trusted-forks.json'), STORE_FS);
    reloaded.load();
    expect((await createTrustGate(reloaded, null)(plan)).ok).toBe(true);

    // Changing the manifest bytes changes its SHA-256 and the plan digest, so prior trust no longer applies.
    writeManifestFork(fork, 'Ironreach Renamed');
    const changed = buildExecutionPlan(fork, inspectAnyForkDir(fork, FS), PLAN_DEPS);
    expect(changed.manifestSha256).not.toBe(plan.manifestSha256);
    expect(changed.digest).not.toBe(plan.digest);
    expect((await createTrustGate(reloaded, null)(changed)).ok).toBe(false);

    // Editing a hook script also invalidates trust.
    writeFileSync(path.join(fork, 'hooks', 'compile.mjs'), 'export function compileDocument() { return 1; }\n');
    const edited = buildExecutionPlan(fork, inspectAnyForkDir(fork, FS), PLAN_DEPS);
    expect(edited.digest).not.toBe(changed.digest);
  });

  it('digests built-in fork entrypoints for manifest-less forks', () => {
    const fork = scratch('trust-builtin');
    for (const rel of ['src/world/terrainGen.js', 'src/formats/woodsFile.js']) {
      mkdirSync(path.dirname(path.join(fork, rel)), { recursive: true });
      writeFileSync(path.join(fork, rel), `// ${rel}\n`);
    }
    const insp = inspectAnyForkDir(fork, FS);
    expect(insp.baseRuntime).toBe('bunnyfall');
    const plan = buildExecutionPlan(fork, insp, PLAN_DEPS);
    expect(plan.manifestSha256).toBeNull();
    expect(plan.scripts).toContain('src/world/terrainGen.js');
    writeFileSync(path.join(fork, 'src/world/terrainGen.js'), '// changed\n');
    expect(buildExecutionPlan(fork, insp, PLAN_DEPS).digest).not.toBe(plan.digest);
  });

  it('requires the trust check before every fork worker request in main.cjs', () => {
    const main = readFileSync(path.resolve(__dirname, '..', 'main.cjs'), 'utf8');
    const handlers = main.split("handle('").filter((h) => h.includes('forkWorkers.request('));
    expect(handlers.map((h) => h.slice(0, h.indexOf("'")))).toEqual(['platform:sample-fork-terrain', 'platform:compile-fork-hook']);
    for (const h of handlers) {
      expect(h.indexOf('await requireForkTrust(')).toBeGreaterThan(-1);
      expect(h.indexOf('await requireForkTrust(')).toBeLessThan(h.indexOf('forkWorkers.request('));
    }
    for (const passive of ['platform:detect-fork-dir', 'platform:discover-nearby-forks', 'platform:grant-detected-fork']) {
      const body = main.split(`handle('${passive}'`)[1]!.split("handle('")[0]!;
      expect(body).not.toMatch(/approve|forkTrust|TrustedForkExecution/);
    }
  });
});

describe('realpath containment', () => {
  it('rejects links that leave a granted folder and accepts real paths inside it', () => {
    const base = scratch('contain');
    const granted = path.join(base, 'granted');
    const outside = path.join(base, 'outside');
    mkdirSync(granted);
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'secret.txt'), 'secret');
    writeFileSync(path.join(granted, 'ok.txt'), 'ok');
    linkDir(outside, path.join(granted, 'escape'));

    expect(policy.isInside(granted, path.join(granted, 'escape', 'secret.txt'), path.sep)).toBe(true);
    expect(policy.realInside(granted, path.join(granted, 'escape', 'secret.txt'), REAL)).toBe(false);
    expect(policy.realInside(granted, path.join(granted, 'escape', 'new-file.txt'), REAL)).toBe(false);
    expect(policy.realInside(granted, path.join(granted, 'ok.txt'), REAL)).toBe(true);
    expect(policy.realInside(granted, path.join(granted, 'sub', 'not-yet-written.json'), REAL)).toBe(true);
    if (process.platform === 'win32') {
      expect(policy.realInside(granted.toUpperCase(), path.join(granted, 'ok.txt'), REAL)).toBe(true);
    }
  });

  it('rejects manifest hooks and worker hook imports that escape through a link', async () => {
    const base = scratch('contain-fork');
    const fork = path.join(base, 'fork');
    const outside = path.join(base, 'outside');
    mkdirSync(fork);
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'compile.mjs'), 'export function compileDocument() { throw new Error("must not run"); }\n');
    linkDir(outside, path.join(fork, 'hooks'));

    expect(resolveInsideFork(fork, 'hooks/compile.mjs', process.platform)).toBe('hooks/compile.mjs');
    expect(resolveInsideFork(fork, 'hooks/compile.mjs', process.platform, realpathSync.native)).toBeNull();
    writeFileSync(path.join(fork, 'astrolabe-fork.json'), JSON.stringify({ schema: 'astrolabe-fork/1', name: 'Linked', baseRuntime: 'dfu', hooks: { compilerAdapter: 'hooks/compile.mjs' } }));
    const manifest = readForkManifest(fork, FS);
    expect(manifest.valid).toBe(false);
    expect(manifest.error).toMatch(/escapes/);

    const reply = await callWorker({
      id: 1, kind: 'compile', targetId: 'linked', baseRuntime: 'dfu', forkRoot: fork,
      hooks: { compilerAdapter: 'hooks/compile.mjs' }, project: HOOK_PROJECT, stageId: 's', options: {},
    });
    expect(reply.ok).toBe(false);
    expect(reply.error).toMatch(/outside the fork directory through a link/);
  });
});

describe('CLI hook command rules', () => {
  it('runs $NODE hooks with ELECTRON_RUN_AS_NODE=1', async () => {
    const fork = scratch('cli-env');
    writeFileSync(
      path.join(fork, 'hook.mjs'),
      [
        'import fs from "node:fs";',
        'JSON.parse(fs.readFileSync(0, "utf8"));',
        'const summary = { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: "env" };',
        'process.stdout.write(JSON.stringify({ files: [{ path: "env.txt", contentText: String(process.env.ELECTRON_RUN_AS_NODE) }], diagnostics: [], ledger: [], summary }));',
      ].join('\n'),
    );
    const reply = await callWorker({
      id: 2, kind: 'compile', targetId: 'cli', baseRuntime: 'dfu', forkRoot: fork,
      hooks: { compilerCommand: ['$NODE', './hook.mjs'] }, project: HOOK_PROJECT, stageId: 's', options: {},
    });
    expect(reply.ok).toBe(true);
    expect(new TextDecoder().decode(reply.result.files[0].bytes)).toBe('1');
  });

  it.each(['cmd.exe', 'python', 'node', 'powershell'])('rejects the bare PATH command %s in manifests and in the worker', async (exe) => {
    const fork = scratch('cli-bare');
    writeFileSync(path.join(fork, 'astrolabe-fork.json'), JSON.stringify({ schema: 'astrolabe-fork/1', name: 'Bare', baseRuntime: 'dfu', hooks: { compilerCommand: [exe, '/c', 'echo'] } }));
    const manifest = readForkManifest(fork, FS);
    expect(manifest.valid).toBe(false);
    expect(manifest.error).toMatch(/PATH command/);

    const reply = await callWorker({
      id: 3, kind: 'compile', targetId: 'bare', baseRuntime: 'dfu', forkRoot: fork,
      hooks: { compilerCommand: [exe, '/c', 'echo'] }, project: HOOK_PROJECT, stageId: 's', options: {},
    });
    expect(reply.ok).toBe(false);
    expect(reply.error).toMatch(/PATH command/);
  });

  it('accepts fork-relative executables that resolve inside the fork', () => {
    const fork = scratch('cli-rel');
    mkdirSync(path.join(fork, 'bin'));
    writeFileSync(path.join(fork, 'bin', 'hook.cmd'), '@echo {}\n');
    writeFileSync(path.join(fork, 'astrolabe-fork.json'), JSON.stringify({ schema: 'astrolabe-fork/1', name: 'Rel', baseRuntime: 'dfu', hooks: { terrainCommand: ['bin/hook.cmd'] } }));
    const manifest = readForkManifest(fork, FS);
    expect(manifest.valid).toBe(true);
    expect(manifest.manifest.hooks.terrainCommand).toEqual(['./bin/hook.cmd']);
  });
});

describe('desktop packaging', () => {
  it('ships the fork worker module and unpacks it from app.asar', () => {
    const config = require('../electron-builder.config.cjs');
    expect(config.files).toContain('src/**/*.mjs');
    expect(config.files).toContain('src/**/*.cjs');
    expect(config.asarUnpack).toContain('src/forkTerrainWorker.mjs');
    expect(config.asarUnpack).toContain('src/processTree.cjs');
    expect(policy.asarUnpackedDir('C:\\Apps\\Astrolabe\\resources\\app.asar')).toBe('C:\\Apps\\Astrolabe\\resources\\app.asar.unpacked');
    expect(policy.asarUnpackedDir('/opt/astrolabe/resources/app.asar/src')).toBe('/opt/astrolabe/resources/app.asar.unpacked/src');
    expect(policy.asarUnpackedDir('/repo/packages/desktop')).toBe('/repo/packages/desktop');
  });

  it('writes trusted-forks.json via a random exclusive temp file without touching a planted .tmp link', () => {
    const userData = scratch('trust-atomic');
    const trustFile = path.join(userData, 'trusted-forks.json');
    const outside = path.join(userData, 'outside.txt');
    writeFileSync(outside, 'keep');
    linkSync(outside, `${trustFile}.tmp`);

    const fork = scratch('trust-fork');
    writeManifestFork(fork);
    const plan = buildExecutionPlan(fork, inspectAnyForkDir(fork, FS), PLAN_DEPS);
    expect(plan).not.toBeNull();
    const store = new TrustedForkExecution(trustFile, STORE_FS);
    store.approve(plan);

    expect(readFileSync(outside, 'utf8')).toBe('keep');
    expect(JSON.parse(readFileSync(trustFile, 'utf8')).entries).toHaveLength(1);
    const leftover = readdirSync(userData).filter((n) => n !== 'trusted-forks.json.tmp' && n.startsWith('trusted-forks.json.') && n.endsWith('.tmp'));
    expect(leftover).toEqual([]);
  });
});
