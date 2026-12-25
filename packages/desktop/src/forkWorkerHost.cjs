// @ts-check
'use strict';

const { killProcessTree } = require('./processTree.cjs');

const HOST_TIMEOUT_MS = 15000;

/**
 * Owns the fork terrain worker for the main process: one worker at a time, recycled when the
 * approved code of a fork changes (the worker caches imported hook modules) and when a request
 * times out (a busy hook would otherwise block every later request). Ending a worker thread does not
 * end the hook processes it started, so the host ends those too.
 * @param {{ createWorker: () => any, timeoutMs?: number, killTree?: (pid: number) => void }} opts
 */
function createForkWorkerHost({ createWorker, timeoutMs = HOST_TIMEOUT_MS, killTree = killProcessTree }) {
  /** @type {any} */
  let worker = null;
  /** @type {Map<number, { resolve: (v: any) => void, timer: NodeJS.Timeout }>} */
  let pending = new Map();
  /** @type {Map<string, string>} */
  let digests = new Map();
  let seq = 1;
  /** Hook processes of the current worker. @type {Set<number>} */
  let children = new Set();

  /** Rejects every request on the current worker, drops it, and terminates it. @param {string} reason */
  function recycle(reason) {
    const old = worker;
    const entries = pending;
    worker = null;
    pending = new Map();
    digests = new Map();
    for (const pid of children) killTree(pid);
    children = new Set();
    for (const entry of entries.values()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: reason });
    }
    if (old) void Promise.resolve(old.terminate()).catch(() => {});
  }

  function spawn() {
    const w = createWorker();
    const mine = pending;
    w.on('message', (/** @type {any} */ msg) => {
      if (msg?.type === 'child') {
        if (worker === w) children.add(msg.pid);
        else killTree(msg.pid);
        return;
      }
      if (msg?.type === 'child-exit') {
        children.delete(msg.pid);
        return;
      }
      const entry = mine.get(msg?.id);
      if (!entry) return;
      mine.delete(msg.id);
      clearTimeout(entry.timer);
      entry.resolve(msg);
    });
    const fail = (/** @type {string} */ reason) => {
      if (worker === w) recycle(reason);
    };
    w.on('error', (/** @type {unknown} */ err) => fail(err instanceof Error ? err.message : String(err)));
    w.on('exit', () => fail('Fork terrain worker exited unexpectedly'));
    worker = w;
    return w;
  }

  return {
    /**
     * Sends one request and resolves with the worker reply, or { ok: false, error } on timeout or worker failure.
     * @param {Record<string, unknown>} payload
     * @param {{ key: string, digest: string, timeoutError: string }} meta key names the fork, digest its approved code
     * @returns {Promise<any>}
     */
    request(payload, { key, digest, timeoutError }) {
      if (worker && digests.has(key) && digests.get(key) !== digest) {
        recycle('Fork code changed, so the worker was restarted. Run the request again.');
      }
      const w = worker ?? spawn();
      digests.set(key, digest);
      const id = seq++;
      const mine = pending;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!mine.delete(id)) return;
          resolve({ ok: false, error: timeoutError });
          if (worker === w) recycle('The fork worker was restarted after another request timed out. Run the request again.');
        }, timeoutMs);
        mine.set(id, { resolve, timer });
        w.postMessage({ ...payload, id });
      });
    },
    dispose() {
      recycle('Astrolabe is closing.');
    },
  };
}

module.exports = { createForkWorkerHost, HOST_TIMEOUT_MS };
