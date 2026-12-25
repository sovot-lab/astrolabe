import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const MAIN = path.resolve(__dirname, '../main.cjs');
const policy = require('../src/policy.cjs');
const TEST_TMP = path.resolve(__dirname, '..', '..', '..', 'tmp');
const made: string[] = [];

function scratch(): string {
  mkdirSync(TEST_TMP, { recursive: true });
  const dir = mkdtempSync(path.join(TEST_TMP, 'startup-'));
  made.push(dir);
  return dir;
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Loads main.cjs with a stub Electron whose single-instance lock answers gotLock. */
function loadMain(gotLock: boolean, env: Record<string, string> = {}) {
  const userData = scratch();
  vi.stubEnv('ASTROLABE_USER_DATA', userData);
  vi.stubEnv('ASTROLABE_DEV_URL', '');
  vi.stubEnv('ASTROLABE_ENTRY', '');
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const events = new Map<string, () => void>();
  const urls: string[] = [];
  const windows: Win[] = [];
  class Win {
    calls: string[] = [];
    minimized = true;
    webContents = { on() {} };
    constructor() { windows.push(this); }
    static getAllWindows() { return windows; }
    once() {}
    on() {}
    isMinimized() { return this.minimized; }
    restore() { this.calls.push('restore'); }
    show() { this.calls.push('show'); }
    focus() { this.calls.push('focus'); }
    async loadURL(url: string) { urls.push(url); }
  }
  const whenReady = vi.fn(async () => {});
  const quit = vi.fn();
  const electron = {
    app: { setPath() {}, getPath: () => userData, getVersion: () => '0', quit, on: (e: string, cb: () => void) => void events.set(e, cb), whenReady, requestSingleInstanceLock: () => gotLock },
    BrowserWindow: Win,
    Menu: { setApplicationMenu() {} },
    dialog: {},
    ipcMain: { handle() {} },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    session: { defaultSession: { webRequest: { onBeforeRequest() {}, onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const original = loader._load;
  const define = Object.defineProperty;
  loader._load = function (request: string, ...rest: unknown[]) {
    return request === 'electron' ? electron : original.call(this, request, ...rest);
  };
  Object.defineProperty = ((o: object, k: PropertyKey, d: PropertyDescriptor) => (k === '__astrolabeRequestLog' ? o : define(o, k, d))) as typeof Object.defineProperty;
  try {
    delete require.cache[MAIN];
    require(MAIN);
  } finally {
    loader._load = original;
    Object.defineProperty = define;
  }
  return { events, urls, windows, whenReady, quit };
}

describe('one copy of Astrolabe per settings folder', () => {
  it('quits a second copy before it opens a window or reads permissions', () => {
    const app = loadMain(false);
    expect(app.quit).toHaveBeenCalled();
    expect(app.whenReady).not.toHaveBeenCalled();
  });

  it('brings the existing window forward when a second copy starts', async () => {
    const app = loadMain(true);
    await vi.waitFor(() => expect(app.windows).toHaveLength(1));
    app.events.get('second-instance')!();
    expect(app.windows[0].calls).toEqual(['restore', 'show', 'focus']);
  });
});

describe('the dev server URL', () => {
  it('loads the entry page, not the server root', async () => {
    const app = loadMain(true, { ASTROLABE_DEV_URL: 'http://127.0.0.1:62400/proto.html' });
    await vi.waitFor(() => expect(app.urls).toEqual(['http://127.0.0.1:62400/proto.html']));
    expect(policy.startUrl(null, 'proto.html', true)).toBe('astrolabe://app/proto.html?probe=1');
  });
});
