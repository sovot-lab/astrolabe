// @ts-check
'use strict';

// Astrolabe desktop app, main process.
// Strict offline/loopback policy: context isolation on, sandboxed renderer, no Node in page,
// and every non-local/non-loopback request is cancelled.

const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session } = require('electron');
const { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const policy = require('./src/policy.cjs');
const { writeFileAtomic, saveOverFile, createSerialWriter } = require('./src/atomicWrite.cjs');
const { createCloseGuard } = require('./src/closeGuard.cjs');
const { detectLocalArena2, relatedParentDirs } = require('./src/arena2Detect.cjs');
const { detectLocalFork, inspectForkDir, inspectAnyForkDir, discoverNearbyForks, applyDiscoveredIdentity } = require('./src/forkDetect.cjs');
const { createForkWorkerHost } = require('./src/forkWorkerHost.cjs');
const { bindLiveSocket } = require('./src/liveBridge.cjs');
const { TRUST_FILE, TrustedForkExecution, buildExecutionPlan, createTrustGate, describePlan } = require('./src/trustStore.cjs');

const DEV_URL = policy.parseDevUrl(process.env.ASTROLABE_DEV_URL);
if (process.env.ASTROLABE_DEV_URL && !DEV_URL) {
  console.error('ASTROLABE_DEV_URL must be an http URL on a loopback address.');
  process.exit(2);
}

const CLIENT_DIR = policy.clientDir(__dirname, existsSync, path.join, path.resolve);
const ENTRY_FILE = process.env.ASTROLABE_ENTRY === 'proto.html' || !process.env.ASTROLABE_ENTRY ? 'proto.html' : policy.cleanFileName(process.env.ASTROLABE_ENTRY);
const START_URL = policy.startUrl(DEV_URL, ENTRY_FILE, process.env.ASTROLABE_PROBE === '1');
const MAX_OPEN_BYTES = 512 * 1024 * 1024;
const MAX_LIVE_PAYLOAD_BYTES = 32 * 1024 * 1024;
const NON_INTERACTIVE = process.env.ASTROLABE_NONINTERACTIVE === '1' || process.env.ASTROLABE_PROBE === '1';
/** Real paths through junctions and symlinks; native resolution follows Windows junctions reliably. */
const REALPATH = { realpathSync: realpathSync.native, platform: process.platform };
const FORK_FS = {
  existsSync,
  readFileSync: (/** @type {string} */ p, /** @type {'utf8'} */ enc) => readFileSync(p, enc),
  readdirSync: (/** @type {string} */ p, /** @type {any} */ opts) => readdirSync(p, opts),
  platform: process.platform,
  realpathSync: realpathSync.native,
};

if (process.env.ASTROLABE_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.ASTROLABE_USER_DATA));
}

const requestLog = {
  allowed: /** @type {string[]} */ ([]),
  blocked: /** @type {string[]} */ ([]),
};

/** @param {string[]} list @param {string} url */
function logRequest(list, url) {
  list.push(url.length > 300 ? `${url.slice(0, 300)}...` : url);
  if (list.length > 500) list.shift();
}
Object.defineProperty(globalThis, '__astrolabeRequestLog', { value: requestLog });

protocol.registerSchemesAsPrivileged([
  {
    scheme: policy.APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

/** @param {Request} request */
async function serveAppFile(request) {
  const url = new URL(request.url);
  if (url.host !== 'app') return new Response('not found', { status: 404 });
  const file = policy.resolveInside(CLIENT_DIR, url.pathname, path.resolve, path.sep);
  if (!file) return new Response('bad request', { status: 400 });
  try {
    const body = await fs.readFile(file);
    return new Response(body, {
      headers: {
        'Content-Type': policy.mimeType(path.extname(file).toLowerCase()),
        'Content-Security-Policy': policy.contentSecurityPolicy({ dev: false }),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return new Response('not found', { status: 404 });
  }
}

/** True when an IPC call comes from an Astrolabe page. @param {Electron.IpcMainInvokeEvent} event */
function fromAppPage(event) {
  return policy.isAppPageUrl(event.senderFrame?.url, START_URL);
}

/**
 * Registers an IPC handler that only answers Astrolabe pages.
 * @param {string} channel
 * @param {(event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown} handler
 */
function handle(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromAppPage(event)) throw new Error('Blocked a request from an unrecognized page. Restart Astrolabe and try again.');
    return handler(event, ...args);
  });
}

function settingsFile() {
  return path.join(app.getPath('userData'), 'settings.json');
}

const MAX_GRANTS = 64;
/** @type {{ path: string, write: boolean }[]} */
let grantedFolders = [];
const writeGrantsSerial = createSerialWriter();
const writePackFilesSerial = createSerialWriter();
const closeGuard = createCloseGuard(dialog);

function grantsFile() {
  return path.join(app.getPath('userData'), 'folders.json');
}

async function loadGrants() {
  try {
    grantedFolders = policy.parseGrants(JSON.parse(await fs.readFile(grantsFile(), 'utf8')), path.isAbsolute);
  } catch {
    grantedFolders = [];
  }
}

/** @param {string} dir @param {'read' | 'readwrite'} access */
async function grantFolder(dir, access) {
  grantedFolders = policy.addGrant(grantedFolders, path.resolve(dir), access, MAX_GRANTS);
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  await writeGrantsSerial(grantsFile(), JSON.stringify(grantedFolders, null, 2));
}

/** Folder kinds reopened at the next launch. Kept apart from settings, which the page can write. */
const REMEMBERED_KINDS = new Set(['arena2', 'dfu', 'dfo', 'bunnyfall']);
const writeRememberedSerial = createSerialWriter();

/** @returns {Promise<Record<string, unknown>>} */
async function readJsonObject(/** @type {string} */ file) {
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function rememberedFile() {
  return path.join(app.getPath('userData'), 'remembered-folders.json');
}

/** @param {string} kind */
async function rememberedFolder(kind) {
  const dir = (await readJsonObject(rememberedFile()))[kind];
  return typeof dir === 'string' && path.isAbsolute(dir) ? dir : null;
}

/**
 * Resolves a path inside a granted folder, or throws.
 * @param {unknown} folder @param {unknown} relative @param {{ allowRoot?: boolean, write?: boolean }} [opts]
 */
function insideGrant(folder, relative, opts = {}) {
  if (typeof folder !== 'string') throw new Error('No folder was chosen. Choose a folder in the File menu and try again.');
  const root = path.resolve(folder);
  const grant = grantedFolders.find((g) => g.path === root);
  if (!grant) throw new Error('Astrolabe cannot access that folder. Choose the folder again in the File menu.');
  if (opts.write && !grant.write) throw new Error('That folder is read-only in Astrolabe. Choose a separate folder for your project with File > Save Project As...');
  if (opts.allowRoot && (relative === undefined || relative === '')) return root;
  const parts = policy.cleanRelativePath(relative);
  if (!parts) throw new Error('Could not use that file path inside the folder. Check the project files for invalid file names.');
  const target = path.resolve(root, ...parts);
  if (!policy.isInside(root, target, path.sep) || !policy.realInside(root, target, REALPATH)) {
    throw new Error('A file path points outside the chosen folder. Keep all project files inside the project folder.');
  }
  return target;
}

/** Largest byte range one texture pack read returns, so a multi-hundred-MB .dfmod never loads whole. */
const MAX_PACK_RANGE_BYTES = 16 * 1024 * 1024;
const MAX_PACK_FILES = 64;
const PACK_FILE_ID = /^pack-[0-9a-f-]{36}$/;
/** User-chosen .dfmod files, addressed by an opaque id; the renderer never sends a path. @type {{ id: string, path: string, name: string }[]} */
let grantedPackFiles = [];

function packFilesFile() {
  return path.join(app.getPath('userData'), 'pack-files.json');
}

async function loadPackFiles() {
  try {
    const raw = JSON.parse(await fs.readFile(packFilesFile(), 'utf8'));
    grantedPackFiles = (Array.isArray(raw) ? raw : [])
      .filter((e) => e && typeof e.id === 'string' && PACK_FILE_ID.test(e.id) && typeof e.path === 'string' && path.isAbsolute(e.path) && /\.dfmod$/i.test(e.path))
      .slice(0, MAX_PACK_FILES)
      .map((e) => ({ id: e.id, path: path.resolve(e.path), name: path.basename(e.path) }));
  } catch {
    grantedPackFiles = [];
  }
}

async function savePackFiles() {
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  await writePackFilesSerial(packFilesFile(), JSON.stringify(grantedPackFiles, null, 2));
}

/** @param {unknown} id */
function grantedPackFilePath(id) {
  const hit = typeof id === 'string' ? grantedPackFiles.find((g) => g.id === id) : undefined;
  if (!hit) throw new Error('Astrolabe cannot access that .dfmod file. Add it again from the Texture Pack menu.');
  return hit.path;
}

/** @param {unknown} offset @param {unknown} length */
function cleanRange(offset, length) {
  const o = Number(offset);
  const n = Number(length);
  if (!Number.isSafeInteger(o) || o < 0 || !Number.isSafeInteger(n) || n < 0) throw new Error('A texture pack read asked for an invalid byte range.');
  return { offset: o, length: Math.min(n, MAX_PACK_RANGE_BYTES) };
}

/** Reads at most length bytes at offset; past the end returns an empty array. @param {string} file @param {number} offset @param {number} length */
async function readFileRange(file, offset, length) {
  const stat = await fs.stat(file);
  if (!stat.isFile()) throw new Error('That texture pack path is not a file.');
  const len = Math.max(0, Math.min(length, stat.size - offset));
  if (len === 0) return new Uint8Array(0);
  const fh = await fs.open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const { bytesRead } = await fh.read(buf, 0, len, offset);
    return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
  } finally {
    await fh.close();
  }
}

/** @param {Electron.IpcMainInvokeEvent} event */
function ownerWindow(event) {
  return BrowserWindow.fromWebContents(event.sender) ?? undefined;
}

function registerPlatformIpc() {
  handle('platform:open-folder', async (event, title, access) => {
    const win = ownerWindow(event);
    const options = /** @type {Electron.OpenDialogOptions} */ ({
      title: policy.cleanTitle(title),
      properties: ['openDirectory'],
    });
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const dir = result.canceled ? undefined : result.filePaths[0];
    if (!dir) return null;
    await grantFolder(dir, policy.cleanAccess(access));
    const resolved = path.resolve(dir);
    return { id: resolved, name: path.basename(resolved), path: resolved };
  });

  handle('platform:remember-folder', async (_event, kind, folder) => {
    if (typeof kind !== 'string' || !REMEMBERED_KINDS.has(kind)) return false;
    const root = insideGrant(folder, '', { allowRoot: true });
    const next = { ...(await readJsonObject(rememberedFile())), [kind]: root };
    await writeRememberedSerial(rememberedFile(), JSON.stringify(next, null, 2));
    return true;
  });

  let lastDetectedArena2Dir = '';
  const readUtf8 = (/** @type {string} */ p, /** @type {'utf8'} */ enc) => readFileSync(p, enc);

  /** @returns {Promise<string[]>} */
  async function relatedSearchRoots() {
    if (process.env.ASTROLABE_DISABLE_AUTODETECT === '1') return [];
    /** @type {string[]} */
    const raw = [];
    const savedArena2 = await rememberedFolder('arena2');
    const arena2Dir =
      lastDetectedArena2Dir ||
      savedArena2 ||
      detectLocalArena2({
        env: process.env,
        homeDir: os.homedir(),
        platform: process.platform,
        existsSync,
        readdirSync,
        readFileSync: readUtf8,
        savedDir: null,
      }) ||
      '';
    if (arena2Dir) {
      raw.push(...relatedParentDirs(arena2Dir, process.platform));
    }
    for (const kind of ['dfu', 'dfo', 'bunnyfall']) {
      const dir = await rememberedFolder(kind);
      if (!dir) continue;
      const parent = path.dirname(path.resolve(dir));
      if (parent !== path.resolve(dir) && path.dirname(parent) !== parent) {
        raw.push(parent);
      }
    }
    /** @type {string[]} */
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      const resolved = path.resolve(item);
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(resolved);
    }
    return out;
  }

  handle('platform:detect-arena2', async () => {
    const savedDir = await rememberedFolder('arena2');
    /** @type {string[]} */
    const hintDirs = [];
    for (const kind of ['bunnyfall', 'dfu', 'dfo']) {
      const dir = await rememberedFolder(kind);
      if (dir) hintDirs.push(dir);
    }
    for (const envKey of ['ASTROLABE_BUNNYFALL_DIR', 'ASTROLABE_DFU_DIR', 'ASTROLABE_DFO_DIR']) {
      const val = process.env[envKey];
      if (typeof val === 'string' && val.trim() !== '') hintDirs.push(val.trim());
    }
    const found = detectLocalArena2({
      env: process.env,
      homeDir: os.homedir(),
      platform: process.platform,
      existsSync,
      readdirSync,
      readFileSync: readUtf8,
      savedDir,
      hintDirs,
    });
    if (!found) return null;
    const resolved = path.resolve(found);
    lastDetectedArena2Dir = resolved;
    await grantFolder(resolved, 'read');
    return { id: resolved, name: path.basename(resolved), path: resolved };
  });

  handle('platform:detect-fork-dir', async (_event, rawTargetId) => {
    const targetId = rawTargetId === 'dfu' || rawTargetId === 'dfo' ? rawTargetId : 'bunnyfall';
    let savedDir = await rememberedFolder(targetId);
    if (!savedDir) {
      // Earlier versions kept this in settings; honor it only for a folder that already has a grant.
      const dirs = /** @type {Record<string, unknown> | undefined} */ ((await readJsonObject(settingsFile())).forkGameDirs);
      const legacy = dirs?.[targetId];
      if (typeof legacy === 'string' && grantedFolders.some((g) => g.path === path.resolve(legacy))) savedDir = legacy;
    }
    const hintDirs = await relatedSearchRoots();
    const found = detectLocalFork(targetId, {
      env: process.env,
      homeDir: os.homedir(),
      platform: process.platform,
      existsSync,
      readdirSync: FORK_FS.readdirSync,
      realpathSync: realpathSync.native,
      savedDir,
      hintDirs,
    });
    if (!found) return null;
    const resolved = path.resolve(found.dir);
    await grantFolder(resolved, 'read');
    return {
      folder: { id: resolved, name: path.basename(resolved), path: resolved },
      profile: found.profile,
    };
  });

  handle('platform:inspect-fork-dir', async (_event, folder, rawTargetId) => {
    const targetId = rawTargetId === 'dfu' || rawTargetId === 'dfo' ? rawTargetId : 'bunnyfall';
    const root = insideGrant(folder, '', { allowRoot: true });
    return inspectForkDir(targetId, root, existsSync, process.platform, { readdirSync: FORK_FS.readdirSync, realpathSync: realpathSync.native });
  });

  handle('platform:open-texture-pack-dir', async (event, title) => {
    const win = ownerWindow(event);
    const options = /** @type {Electron.OpenDialogOptions} */ ({
      title: policy.cleanTitle(title ?? 'Choose a Loose PNG Texture Pack Folder'),
      properties: ['openDirectory'],
    });
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const dir = result.canceled ? undefined : result.filePaths[0];
    if (!dir) return null;
    await grantFolder(dir, 'read');
    const resolved = path.resolve(dir);
    return { id: resolved, name: path.basename(resolved), path: resolved };
  });

  handle('platform:open-dfmod-file', async (event) => {
    const win = ownerWindow(event);
    const options = /** @type {Electron.OpenDialogOptions} */ ({
      title: 'Choose a .dfmod Texture Pack',
      filters: [{ name: 'Daggerfall Unity Mod', extensions: ['dfmod'] }],
      properties: ['openFile'],
    });
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const file = result.canceled ? undefined : result.filePaths[0];
    if (!file || !/\.dfmod$/i.test(file)) return null;
    const resolved = path.resolve(file);
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) return null;
    let entry = grantedPackFiles.find((g) => g.path === resolved);
    if (!entry) {
      entry = { id: `pack-${randomUUID()}`, path: resolved, name: path.basename(resolved) };
      grantedPackFiles = [...grantedPackFiles.filter((g) => g.path !== resolved), entry].slice(-MAX_PACK_FILES);
      await savePackFiles();
    }
    return { id: entry.id, name: entry.name, size: stat.size };
  });

  handle('platform:forget-pack-file', async (_event, id) => {
    const before = grantedPackFiles.length;
    grantedPackFiles = grantedPackFiles.filter((g) => g.id !== id);
    if (grantedPackFiles.length !== before) await savePackFiles();
    return grantedPackFiles.length !== before;
  });

  handle('platform:stat-pack-file', async (_event, ref) => {
    const r = ref && typeof ref === 'object' ? ref : {};
    const file = typeof r.fileId === 'string' ? grantedPackFilePath(r.fileId) : insideGrant(r.folderId, r.relativePath);
    try {
      const stat = await fs.stat(file);
      return stat.isFile() ? { name: path.basename(file), size: stat.size } : null;
    } catch {
      return null;
    }
  });

  handle('platform:read-pack-range', async (_event, fileId, offset, length) => {
    const range = cleanRange(offset, length);
    return readFileRange(grantedPackFilePath(fileId), range.offset, range.length);
  });

  handle('platform:read-fork-range', async (_event, folder, relative, offset, length) => {
    const range = cleanRange(offset, length);
    return readFileRange(insideGrant(folder, relative), range.offset, range.length);
  });

  /** @type {Map<string, any>} */
  const discoveredForkDirs = new Map();

  handle('platform:discover-nearby-forks', async () => {
    const list = discoverNearbyForks({
      env: process.env,
      homeDir: os.homedir(),
      platform: process.platform,
      existsSync,
      readFileSync: readUtf8,
      readdirSync: FORK_FS.readdirSync,
      realpathSync: realpathSync.native,
      savedDirs: { bunnyfall: await rememberedFolder('bunnyfall') },
      hintDirs: await relatedSearchRoots(),
    });
    discoveredForkDirs.clear();
    for (const item of list) discoveredForkDirs.set(path.resolve(item.dir), item);
    return list;
  });

  handle('platform:grant-detected-fork', async (_event, rawDir) => {
    if (typeof rawDir !== 'string' || rawDir.trim() === '') return null;
    const resolved = path.resolve(rawDir);
    if (!discoveredForkDirs.has(resolved)) {
      const list = discoverNearbyForks({
        env: process.env,
        homeDir: os.homedir(),
        platform: process.platform,
        existsSync,
        readFileSync: readUtf8,
        readdirSync: FORK_FS.readdirSync,
        realpathSync: realpathSync.native,
        savedDirs: { bunnyfall: await rememberedFolder('bunnyfall') },
        hintDirs: await relatedSearchRoots(),
      });
      for (const item of list) discoveredForkDirs.set(path.resolve(item.dir), item);
    }
    if (!discoveredForkDirs.has(resolved) || !existsSync(resolved)) return null;
    await grantFolder(resolved, 'read');
    const inspection = applyDiscoveredIdentity(inspectAnyForkDir(resolved, FORK_FS), discoveredForkDirs.get(resolved));
    if (!inspection.valid) return null;
    return {
      folder: { id: resolved, name: path.basename(resolved), path: resolved },
      inspection,
    };
  });

  handle('platform:inspect-any-fork', async (_event, folder) => {
    const root = insideGrant(folder, '', { allowRoot: true });
    return inspectAnyForkDir(root, FORK_FS);
  });

  const trustStore = new TrustedForkExecution(path.join(app.getPath('userData'), TRUST_FILE), { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync });
  trustStore.load();
  const forkTrust = createTrustGate(trustStore, NON_INTERACTIVE ? null : async (plan) => {
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const options = /** @type {Electron.MessageBoxOptions} */ ({
      type: 'warning',
      buttons: ['Cancel', 'Trust and Run'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      title: 'Run fork code?',
      message: 'Astrolabe is about to run code from a linked fork folder. Do you trust this folder?',
      detail: describePlan(plan),
    });
    const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    return result.response === 1;
  });
  /** Reading a granted folder never implies trust: code runs only after this check passes. Returns the approved plan digest for the worker. @param {string} forkRoot @param {any} insp */
  const requireForkTrust = async (forkRoot, insp) => {
    const build = () => buildExecutionPlan(forkRoot, insp, { realpathSync: realpathSync.native, platform: process.platform, existsSync, readFileSync: (p) => readFileSync(p) });
    const plan = build();
    const res = await forkTrust(plan, build);
    return plan && res.ok ? { ...res, key: plan.root, digest: plan.digest } : { ...res, key: '', digest: '' };
  };

  const forkWorkers = createForkWorkerHost({
    createWorker: () => {
      const unpacked = path.join(policy.asarUnpackedDir(__dirname), 'src', 'forkTerrainWorker.mjs');
      return new Worker(existsSync(unpacked) ? unpacked : path.join(__dirname, 'src', 'forkTerrainWorker.mjs'));
    },
  });
  app.on('will-quit', () => forkWorkers.dispose());

  handle('platform:sample-fork-terrain', async (_event, opts) => {
    const o = opts && typeof opts === 'object' ? opts : {};
    const forkRoot = insideGrant(o.forkFolderId, '', { allowRoot: true });
    const arena2Root =
      typeof o.arena2FolderId === 'string' && o.arena2FolderId.trim() !== ''
        ? insideGrant(o.arena2FolderId, '', { allowRoot: true })
        : '';
    const insp = inspectAnyForkDir(forkRoot, FORK_FS);
    if (!insp.valid || !insp.profile?.hasTerrainGen) {
      return { ok: false, error: 'Linked fork folder does not provide terrainGen' };
    }
    const baseRuntime = insp.baseRuntime;
    const hooks = /** @type {Record<string, any>} */ (insp.hooks ?? {});
    const hasExternalHook = Boolean(hooks.terrainAdapter || (Array.isArray(hooks.terrainCommand) && hooks.terrainCommand.length > 0));
    if (!hasExternalHook && baseRuntime !== 'bunnyfall' && baseRuntime !== 'dfo') {
      return { ok: false, error: 'Unsupported live terrain fork target' };
    }
    if (!hasExternalHook && !arena2Root) {
      return { ok: false, error: 'ARENA2 folder required for built-in terrainGen runtime' };
    }
    const trust = await requireForkTrust(forkRoot, insp);
    if (!trust.ok) return { ok: false, error: trust.error };
    return forkWorkers.request(
      {
        kind: 'terrain',
        targetId: typeof o.targetId === 'string' && o.targetId ? o.targetId : insp.id,
        baseRuntime,
        hooks,
        forkRoot,
        arena2Root,
        px: Number.isFinite(o.px) ? Math.trunc(o.px) : 0,
        py: Number.isFinite(o.py) ? Math.trunc(o.py) : 0,
        hasLocation: Boolean(o.hasLocation),
        locationRect: o.locationRect ?? null,
        climateType: typeof o.climateType === 'number' ? o.climateType : undefined,
      },
      { key: trust.key, digest: trust.digest, timeoutError: 'Timed out sampling live fork terrain' },
    );
  });

  handle('platform:compile-fork-hook', async (_event, opts) => {
    const o = opts && typeof opts === 'object' ? opts : {};
    const forkRoot = insideGrant(o.forkFolderId, '', { allowRoot: true });
    const insp = inspectAnyForkDir(forkRoot, FORK_FS);
    if (!insp.valid || !insp.hasCompilerHook) {
      return { ok: false, error: 'Linked fork folder does not declare a compiler hook' };
    }
    const req = o.request && typeof o.request === 'object' ? o.request : {};
    if (req.schema !== 'astrolabe-hook-compile/1' || !req.project || typeof req.stageId !== 'string') {
      return { ok: false, error: 'Compile request must be an astrolabe-hook-compile/1 payload with project and stageId' };
    }
    const trust = await requireForkTrust(forkRoot, insp);
    if (!trust.ok) return { ok: false, error: trust.error };
    return forkWorkers.request(
      {
        kind: 'compile',
        targetId: typeof req.targetId === 'string' && req.targetId ? req.targetId : insp.id,
        baseRuntime: insp.baseRuntime,
        hooks: insp.hooks ?? {},
        forkRoot,
        project: req.project,
        stageId: req.stageId,
        options: req.options ?? {},
      },
      { key: trust.key, digest: trust.digest, timeoutError: 'Timed out compiling via fork hook' },
    );
  });

  handle('platform:open-file', async (event, options) => {
    const win = ownerWindow(event);
    const o = options && typeof options === 'object' ? options : {};
    const dialogOptions = /** @type {Electron.OpenDialogOptions} */ ({
      title: policy.cleanTitle(o.title),
      filters: policy.cleanFilters(o.filters),
      properties: ['openFile'],
    });
    const result = win ? await dialog.showOpenDialog(win, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
    const file = result.canceled ? undefined : result.filePaths[0];
    if (!file) return null;
    const stat = await fs.stat(file);
    if (stat.size > MAX_OPEN_BYTES) throw new Error('This file is over the 512 MB limit and cannot be opened. Choose a smaller file.');
    const data = await fs.readFile(file);
    return { name: path.basename(file), path: file, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
  });

  handle('platform:save-file', async (event, options) => {
    const win = ownerWindow(event);
    const o = options && typeof options === 'object' ? options : {};
    const data = o.data;
    if (!(typeof data === 'string' || data instanceof Uint8Array)) throw new Error('There is nothing to save.');
    const dialogOptions = /** @type {Electron.SaveDialogOptions} */ ({
      title: policy.cleanTitle(o.title),
      defaultPath: policy.cleanFileName(o.suggestedName),
      filters: policy.cleanFilters(o.filters),
    });
    const result = win ? await dialog.showSaveDialog(win, dialogOptions) : await dialog.showSaveDialog(dialogOptions);
    if (result.canceled || !result.filePath) return null;
    await saveOverFile(result.filePath, data);
    return { name: path.basename(result.filePath), path: result.filePath };
  });

  handle('platform:set-unsaved', (event, flag) => closeGuard.report(ownerWindow(event), flag));

  // The browser engine otherwise keeps page storage in memory for several seconds.
  handle('platform:flush-storage', (event) => ownerWindow(event)?.webContents.session.flushStorageData());

  handle('platform:read-settings', async () => {
    try {
      const parsed = JSON.parse(await fs.readFile(settingsFile(), 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  });

  const writeSettingsSerial = createSerialWriter();
  handle('platform:write-settings', async (_event, settings) => {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('The settings data is invalid. Restart Astrolabe or delete settings.json to reset your settings.');
    const text = JSON.stringify(settings, null, 2);
    if (text.length > 1024 * 1024) throw new Error('The settings file is over the 1 MB limit. Delete settings.json in your Astrolabe settings folder to reset it.');
    await fs.mkdir(app.getPath('userData'), { recursive: true });
    const file = settingsFile();
    await writeSettingsSerial(file, text);
  });

  handle('platform:folder-available', async (_event, folder) => {
    try {
      const root = insideGrant(folder, '', { allowRoot: true });
      return (await fs.stat(root)).isDirectory();
    } catch {
      return false;
    }
  });

  handle('platform:list-folder', async (_event, folder, relative) => {
    const dir = insideGrant(folder, relative, { allowRoot: true });
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() || e.isDirectory())
      .slice(0, 20000)
      .map((e) => ({ name: e.name, kind: e.isDirectory() ? 'folder' : 'file' }));
  });

  handle('platform:read-folder-file', async (_event, folder, relative) => {
    const file = insideGrant(folder, relative);
    let stat;
    try {
      stat = await fs.stat(file);
    } catch {
      return null;
    }
    if (!stat.isFile()) return null;
    if (stat.size > MAX_OPEN_BYTES) throw new Error('A file in that folder is over the 512 MB limit. Check that you chose the right folder.');
    const data = await fs.readFile(file);
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  });

  handle('platform:write-folder-file', async (_event, folder, relative, data) => {
    const file = insideGrant(folder, relative, { write: true });
    if (!(typeof data === 'string' || data instanceof Uint8Array)) throw new Error('Could not save an empty file. Try saving the project again.');
    if (data.length > MAX_OPEN_BYTES) throw new Error('A project file is over the 512 MB limit and could not be saved. Reduce the project size and try again.');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeFileAtomic(file, data);
  });

  handle('platform:remove-folder-file', async (_event, folder, relative) => {
    const file = insideGrant(folder, relative, { write: true });
    let stat;
    try {
      stat = await fs.lstat(file);
    } catch {
      return false;
    }
    if (!stat.isFile()) throw new Error('Could not clean up a folder inside prefabs/. Move any subfolders out of the prefabs folder and save again.');
    await fs.unlink(file);
    return true;
  });

  handle('platform:app-version', () => app.getVersion());

  handle('platform:capture-window', async (event) => {
    try {
      const img = await event.sender.capturePage();
      const size = img.getSize();
      const png = img.toPNG();
      return { ok: true, mime: 'image/png', dataBase64: png.toString('base64'), width: size.width, height: size.height };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  /** @type {WebSocket | null} */
  let liveWs = null;
  handle('live:connect', async (event, rawUrl) => {
    if (typeof rawUrl !== 'string') throw new Error('Invalid live URL');
    const parsed = new URL(rawUrl);
    if ((parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') || !policy.isLoopbackHost(parsed.hostname)) {
      throw new Error('Live bridge only allows loopback ws:// URLs.');
    }
    if (liveWs) {
      try { liveWs.close(); } catch {}
      liveWs = null;
    }
    const sender = event.sender;
    const ws = new WebSocket(parsed.toString());
    liveWs = ws;
    bindLiveSocket(ws, (ev) => {
      if (!sender.isDestroyed()) sender.send('live:event', ev);
    }, () => liveWs === ws);
    return true;
  });

  handle('live:send', (_event, payload) => {
    if (typeof payload !== 'string') throw new Error('Live payload must be a string.');
    if (payload.length > MAX_LIVE_PAYLOAD_BYTES) throw new Error('Live payload exceeds 32 MiB limit.');
    if (!liveWs || liveWs.readyState !== WebSocket.OPEN) return false;
    liveWs.send(payload);
    return true;
  });

  handle('live:disconnect', () => {
    if (liveWs) {
      try { liveWs.close(); } catch {}
      liveWs = null;
    }
    return true;
  });
}

function lockDownSession() {
  const ses = session.defaultSession;
  ses.webRequest.onBeforeRequest((details, callback) => {
    const allowed = policy.isRequestAllowed(details.url);
    logRequest(allowed ? requestLog.allowed : requestLog.blocked, details.url);
    if (!allowed) console.warn(`Blocked an external network request: ${details.url}`);
    callback({ cancel: !allowed });
  });
  if (DEV_URL) {
    ses.webRequest.onHeadersReceived({ urls: [`${new URL(DEV_URL).origin}/*`] }, (details, callback) => {
      const headers = { ...details.responseHeaders };
      headers['Content-Security-Policy'] = [policy.contentSecurityPolicy({ dev: true })];
      callback({ responseHeaders: headers });
    });
  }
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const url = details.requestingUrl ?? wc.getURL();
    callback(policy.isPermissionAllowed(permission, url, START_URL));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    const url = details?.requestingUrl || wc?.getURL() || requestingOrigin;
    return policy.isPermissionAllowed(permission, url, START_URL);
  });
}

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', (event, url) => {
    if (policy.isAppPageUrl(url, START_URL)) return;
    event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => event.preventDefault());
});

/** @returns {string} */
function resolveWindowIconPath() {
  const filename = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  const unpackedPath = path.join(policy.asarUnpackedDir(__dirname), 'build', filename);
  return existsSync(unpackedPath) ? unpackedPath : path.join(__dirname, 'build', filename);
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: 'Astrolabe',
    icon: resolveWindowIconPath(),
    backgroundColor: '#0b0d11',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  win.once('ready-to-show', () => win.show());
  closeGuard.attach(win);
  void win.loadURL(START_URL);
  return win;
}

// The lock belongs to the settings folder, so copies with their own ASTROLABE_USER_DATA still run.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(async () => {
    await loadGrants();
    await loadPackFiles();
    Menu.setApplicationMenu(null);
    protocol.handle(policy.APP_SCHEME, serveAppFile);
    lockDownSession();
    registerPlatformIpc();
    createWindow();
  });
}

app.on('window-all-closed', () => app.quit());
