import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const MAIN = path.join(__dirname, '..', 'main.cjs');

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>;

const handlers = new Map<string, Handler>();
const flushStorageData = vi.fn();
type BoxOptions = { buttons: string[]; defaultId: number; cancelId: number };
const dialog = {
  savePath: '',
  response: 0,
  boxes: [] as BoxOptions[],
  showSaveDialog: async () => ({ canceled: false, filePath: dialog.savePath }),
  showMessageBox: async (_win: unknown, options: BoxOptions) => {
    dialog.boxes.push(options);
    return { response: dialog.response };
  },
};

class FakeWindow {
  static latest: FakeWindow;
  static fromWebContents(): FakeWindow {
    return FakeWindow.latest;
  }
  destroyed = false;
  private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  private readonly contents = new Map<string, Array<(...args: unknown[]) => void>>();
  webContents = {
    on: (name: string, cb: (...args: unknown[]) => void) => void this.contents.set(name, [...(this.contents.get(name) ?? []), cb]),
    isCrashed: () => false,
    session: { flushStorageData },
  };
  constructor() {
    FakeWindow.latest = this;
  }
  on(name: string, cb: (...args: unknown[]) => void): void {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), cb]);
  }
  once(): void {}
  show(): void {}
  async loadURL(): Promise<void> {}
  destroy(): void {
    this.destroyed = true;
  }
  /** Returns whether a listener vetoed the close. */
  close(): boolean {
    let prevented = false;
    for (const cb of this.listeners.get('close') ?? []) cb({ preventDefault: () => { prevented = true; } });
    return prevented;
  }
  crash(): void {
    for (const cb of this.contents.get('render-process-gone') ?? []) cb({}, { reason: 'crashed' });
  }
}

const event = { senderFrame: { url: 'astrolabe://app/proto.html' }, sender: {} };
const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(event, ...args);

let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'astrolabe-lostwork-'));
  vi.stubEnv('ASTROLABE_USER_DATA', path.join(dir, 'userData'));
  vi.stubEnv('ASTROLABE_DEV_URL', '');
  vi.stubEnv('ASTROLABE_ENTRY', '');
  const electron = {
    app: { setPath() {}, getPath: () => path.join(dir, 'userData'), getVersion: () => '0', quit() {}, on() {}, requestSingleInstanceLock: () => true, whenReady: async () => {} },
    BrowserWindow: FakeWindow,
    Menu: { setApplicationMenu() {} },
    dialog,
    ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    session: { defaultSession: { webRequest: { onBeforeRequest() {}, onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const original = loader._load;
  loader._load = function (request: string, ...rest: unknown[]) {
    return request === 'electron' ? electron : original.call(this, request, ...rest);
  };
  try {
    require(MAIN);
  } finally {
    loader._load = original;
  }
  await vi.waitFor(() => expect(FakeWindow.latest).toBeDefined());
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  dialog.boxes = [];
  dialog.response = 0;
  FakeWindow.latest.destroyed = false;
});

describe('desktop-7 closing with unsaved work asks first', () => {
  it('closes at once when nothing is unsaved', () => {
    expect(FakeWindow.latest.close()).toBe(false);
    expect(dialog.boxes).toHaveLength(0);
  });

  it('keeps the window by default, and closes only on request', async () => {
    await invoke('platform:set-unsaved', true);
    expect(FakeWindow.latest.close()).toBe(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(dialog.boxes[0]).toMatchObject({ buttons: ['Keep editing', 'Close without saving'], defaultId: 0, cancelId: 0 });
    expect(FakeWindow.latest.destroyed).toBe(false);
    dialog.response = 1;
    expect(FakeWindow.latest.close()).toBe(true);
    await vi.waitFor(() => expect(FakeWindow.latest.destroyed).toBe(true));
  });

  it('does not block a window whose renderer crashed', async () => {
    await invoke('platform:set-unsaved', true);
    FakeWindow.latest.crash();
    expect(FakeWindow.latest.close()).toBe(false);
  });

  it('ignores a report from a page outside the app', async () => {
    await invoke('platform:set-unsaved', false);
    const foreign = { senderFrame: { url: 'https://example.invalid/' }, sender: {} };
    expect(() => handlers.get('platform:set-unsaved')!(foreign, true)).toThrow(/unrecognized page/);
    expect(FakeWindow.latest.close()).toBe(false);
  });
});

describe('autosaved work survives a hard kill', () => {
  it('writes page storage to disk when the page asks', async () => {
    flushStorageData.mockClear();
    await invoke('platform:flush-storage');
    expect(flushStorageData).toHaveBeenCalledTimes(1);
  });

  it('ignores a request from a page outside the app', () => {
    flushStorageData.mockClear();
    const foreign = { senderFrame: { url: 'https://example.invalid/' }, sender: {} };
    expect(() => handlers.get('platform:flush-storage')!(foreign)).toThrow(/unrecognized page/);
    expect(flushStorageData).not.toHaveBeenCalled();
  });
});

describe('desktop-2 saving replaces the file atomically', () => {
  const save = (file: string, text: string) => {
    dialog.savePath = file;
    return invoke('platform:save-file', { suggestedName: 'x.astrolabe', data: text });
  };

  it('leaves the previous file untouched until the new one is complete', async () => {
    const file = path.join(dir, 'atomic.astrolabe');
    writeFileSync(file, 'old');
    const inode = statSync(file).ino;
    await save(file, 'new');
    expect(readFileSync(file, 'utf8')).toBe('new');
    expect(statSync(file).ino).not.toBe(inode);
    expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('writes through a symlink and keeps the file mode', async () => {
    const real = path.join(dir, 'real.astrolabe');
    const link = path.join(dir, 'link.astrolabe');
    writeFileSync(real, 'old');
    chmodSync(real, 0o600);
    symlinkSync(real, link);
    await save(link, 'new');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, 'utf8')).toBe('new');
    expect(statSync(real).mode & 0o777).toBe(0o600);
  });

  it('refuses to replace a read-only file', async () => {
    const sub = path.join(dir, 'ro');
    mkdirSync(sub);
    const file = path.join(sub, 'locked.astrolabe');
    writeFileSync(file, 'old');
    chmodSync(file, 0o444);
    await expect(save(file, 'new')).rejects.toThrow(/read-only/);
    expect(readFileSync(file, 'utf8')).toBe('old');
    chmodSync(file, 0o644);
  });
});
