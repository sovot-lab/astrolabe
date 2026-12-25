import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';

const require = createRequire(import.meta.url);
const DESKTOP = path.join(__dirname, '..', '..', '..', 'desktop');
const made: string[] = [];

export function scratch(name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), `astrolabe-${name}-`));
  made.push(dir);
  return dir;
}

export function put(file: string, data: string | Uint8Array = ''): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, data);
}

export function cleanupDesktopApps(): void {
  delete (globalThis as Record<string, unknown>).window;
  vi.unstubAllEnvs();
  while (made.length) rmSync(made.pop()!, { recursive: true, force: true });
}

export interface DesktopDialog {
  /** The path the next open dialog returns; empty cancels it. */
  next: string;
  /** The button index message boxes answer with; 1 is "Trust and Run". */
  answer: number;
  boxes: Array<{ detail?: string }>;
}

/**
 * Starts the real main.cjs and preload.cjs against a stub electron module and installs the bridge
 * on `window`. Calling it again with the same home is an app restart.
 */
export async function bootDesktop(home: string): Promise<{ dialog: DesktopDialog; bridge: any }> {
  const userData = path.join(home, 'userData');
  for (const key of ['HOME', 'USERPROFILE']) vi.stubEnv(key, home);
  vi.stubEnv('ASTROLABE_USER_DATA', userData);
  for (const key of ['ASTROLABE_DEV_URL', 'ASTROLABE_ENTRY', 'ASTROLABE_PROBE', 'ASTROLABE_NONINTERACTIVE', 'ASTROLABE_DISABLE_AUTODETECT']) vi.stubEnv(key, '');
  for (const key of ['ASTROLABE_ARENA2', 'ASTROLABE_DFU_DIR', 'ASTROLABE_DFO_DIR', 'ASTROLABE_BUNNYFALL_DIR']) vi.stubEnv(key, '');

  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const dialog: DesktopDialog = { next: '', answer: 1, boxes: [] };
  const electron = {
    app: { setPath() {}, getPath: () => userData, getVersion: () => '0', quit() {}, on() {}, requestSingleInstanceLock: () => true, whenReady: async () => {} },
    BrowserWindow: class {
      static fromWebContents() { return undefined; }
      static getFocusedWindow() { return null; }
      static getAllWindows() { return []; }
      webContents = { on() {} };
      once() {}
      on() {}
      show() {}
      async loadURL() {}
    },
    Menu: { setApplicationMenu() {} },
    dialog: {
      showOpenDialog: async () => (dialog.next ? { canceled: false, filePaths: [dialog.next] } : { canceled: true, filePaths: [] }),
      showMessageBox: async (options: { detail?: string }) => {
        dialog.boxes.push(options);
        return { response: dialog.answer };
      },
    },
    ipcMain: { handle: (channel: string, handler: (...args: unknown[]) => unknown) => void handlers.set(channel, handler) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    session: { defaultSession: { webRequest: { onBeforeRequest() {}, onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
  };
  let bridge: any;
  const preload = {
    contextBridge: { exposeInMainWorld: (name: string, api: unknown) => void (name === 'astrolabePlatform' && (bridge = api)) },
    ipcRenderer: {
      on() {},
      removeListener() {},
      invoke: async (channel: string, ...args: unknown[]) => {
        const event = { senderFrame: { url: 'astrolabe://app/proto.html' }, sender: {} };
        return structuredClone(await handlers.get(channel)!(event, ...structuredClone(args)));
      },
    },
  };
  const loader = Module as unknown as { _load: (request: string, ...rest: unknown[]) => unknown };
  const load = (file: string, stub: unknown) => {
    delete require.cache[require.resolve(file)];
    const original = loader._load;
    loader._load = function (request: string, ...rest: unknown[]) {
      return request === 'electron' ? stub : original.call(this, request, ...rest);
    };
    const define = Object.defineProperty;
    // main.cjs defines a fixed global, which a second boot in one process cannot redefine.
    Object.defineProperty = ((o: object, k: PropertyKey, d: PropertyDescriptor) => (k === '__astrolabeRequestLog' ? o : define(o, k, d))) as typeof define;
    try {
      require(file);
    } finally {
      loader._load = original;
      Object.defineProperty = define;
    }
  };
  load(path.join(DESKTOP, 'main.cjs'), electron);
  await vi.waitFor(() => { if (!handlers.has('live:disconnect')) throw new Error('main process not ready'); });
  load(path.join(DESKTOP, 'preload.cjs'), preload);
  (globalThis as Record<string, unknown>).window = { astrolabePlatform: bridge };
  return { dialog, bridge };
}
