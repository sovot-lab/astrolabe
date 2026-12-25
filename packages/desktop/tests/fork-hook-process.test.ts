import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { createForkWorkerHost, HOST_TIMEOUT_MS } = require('../src/forkWorkerHost.cjs');

const TEST_TMP = path.resolve(__dirname, '..', '..', '..', 'tmp');
const WORKER_PATH = path.resolve(__dirname, '../src/forkTerrainWorker.mjs');
const made: string[] = [];
const pids: number[] = [];
const hosts: Array<{ dispose: () => void }> = [];

afterEach(() => {
  for (const h of hosts.splice(0)) h.dispose();
  for (const pid of pids.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL');
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A zombie has ended and only waits to be reaped. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  try {
    return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return process.platform !== 'linux';
  }
}

function hookFork(source: string): string {
  mkdirSync(TEST_TMP, { recursive: true });
  const dir = mkdtempSync(path.join(TEST_TMP, 'hookproc-'));
  made.push(dir);
  writeFileSync(path.join(dir, 'hook.mjs'), source);
  return dir;
}

function request(dir: string, timeoutMs: number | undefined, project: Record<string, unknown> = {}) {
  const host = createForkWorkerHost({ createWorker: () => new Worker(WORKER_PATH), ...(timeoutMs ? { timeoutMs } : {}) });
  hosts.push(host);
  const reply = host.request(
    {
      kind: 'compile', targetId: 'iron', baseRuntime: 'dfu', forkRoot: dir, hooks: { compilerCommand: ['$NODE', './hook.mjs'] },
      project: { schema: 'astrolabe-doc/4', stages: { s: {} }, ...project }, stageId: 's', options: {},
    },
    { key: dir, digest: 'a', timeoutError: 'Timed out' },
  );
  return { host, reply };
}

/** Spawns a grandchild, writes both pids, and never answers. */
const HANG = [
  'import { spawn } from "node:child_process";',
  'import fs from "node:fs";',
  'const sub = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });',
  'fs.writeFileSync("pids.tmp", `${process.pid} ${sub.pid}`); fs.renameSync("pids.tmp", "pids.txt");',
  'setInterval(() => {}, 1000);',
].join('\n');

async function hookPids(dir: string): Promise<number[]> {
  const file = path.join(dir, 'pids.txt');
  await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 8000 });
  const found = readFileSync(file, 'utf8').split(' ').map(Number);
  pids.push(...found);
  return found;
}
const ended = (list: number[]) => vi.waitFor(() => expect(list.filter(alive)).toEqual([]), { timeout: 4000 });

describe('fork command hooks do not outlive their request', () => {
  it('ends the hook and what it started when the request times out', async () => {
    const dir = hookFork(HANG);
    const { reply } = request(dir, 3000);
    const found = await hookPids(dir);
    expect(await reply).toEqual({ ok: false, error: 'Timed out' });
    await ended(found);
  }, 20000);

  it('ends the hook when Astrolabe quits', async () => {
    const dir = hookFork(HANG);
    const { host, reply } = request(dir, 60000);
    const found = await hookPids(dir);
    host.dispose();
    expect((await reply).ok).toBe(false);
    await ended(found);
  }, 20000);

  it('gives the command hook less time than the host', async () => {
    const worker = await import(pathToFileURL(WORKER_PATH).href);
    expect(worker.CLI_HOOK_TIMEOUT_MS).toBeLessThan(HOST_TIMEOUT_MS);
  });

  it('ends a process reported by a worker that was already replaced', () => {
    class Fake extends EventEmitter {
      postMessage() {}
      terminate() { return Promise.resolve(0); }
    }
    const worker = new Fake();
    const killTree = vi.fn();
    const host = createForkWorkerHost({ createWorker: () => worker, killTree });
    void host.request({}, { key: 'k', digest: 'a', timeoutError: 't' });
    host.dispose();
    worker.emit('message', { type: 'child', pid: 42 });
    expect(killTree).toHaveBeenCalledWith(42);
  });
});

describe('ending a process tree', () => {
  it('uses taskkill for the whole tree on Windows', () => {
    const { killProcessTree } = require('../src/processTree.cjs');
    const run = vi.fn();
    const kill = vi.fn();
    killProcessTree(42, { platform: 'win32', run, kill });
    expect(run).toHaveBeenCalledWith('taskkill', ['/pid', '42', '/T', '/F']);
    expect(kill).not.toHaveBeenCalled();
  });

  it('signals the process group and the process elsewhere, and ignores a process that already ended', () => {
    const { killProcessTree } = require('../src/processTree.cjs');
    const kill = vi.fn(() => {
      throw new Error('ESRCH');
    });
    killProcessTree(42, { platform: 'linux', kill });
    expect(kill.mock.calls).toEqual([[-42, 'SIGKILL'], [42, 'SIGKILL']]);
  });
});

describe('a command hook that fails at startup', () => {
  it('reports its own error even when the project does not fit in the pipe', async () => {
    const dir = hookFork('throw new Error("missing config file");\n');
    const { reply } = request(dir, undefined, { pad: 'x'.repeat(3_000_000) });
    expect((await reply).error).toMatch(/exited with code 1[\s\S]*missing config file/);
  }, 20000);

  it('reads all of a large reply before settling', async () => {
    const summary = '{totalInputs:0,accountedInputs:0,nativeCount:0,adaptedCount:0,unsupportedCount:0,runtimeRequiredCount:0,zeroSilentDrops:true,scoreLabel:"x"}';
    const dir = hookFork(`import fs from "node:fs"; fs.readFileSync(0); process.stdout.write(JSON.stringify({files:[{path:"a",contentText:"x".repeat(4e6)}],diagnostics:[],ledger:[],summary:${summary}}));`);
    const { reply } = request(dir, undefined);
    const res = await reply;
    expect(res.result.files[0].bytes.length).toBe(4_000_000);
  }, 20000);
});
