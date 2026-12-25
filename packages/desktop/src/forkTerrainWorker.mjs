import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parentPort } from 'node:worker_threads';
import zlib from 'node:zlib';

const { isInside } = createRequire(import.meta.url)('./policy.cjs');
const { killProcessTree } = createRequire(import.meta.url)('./processTree.cjs');

/** Shorter than the host's request timeout, so the hook's own error reaches the page. */
export const CLI_HOOK_TIMEOUT_MS = 12000;

/**
 * Dedicated worker executing linked local fork engines (Bunnyfall, DFO),
 * Tier 2 JS/ESM hooks (terrainAdapter, compilerAdapter), and Tier 3 CLI
 * JSON hooks (terrainCommand, compilerCommand).
 */

/** @type {Map<string, Promise<any>>} */
const runtimeCache = new Map();
/** @type {Map<string, Promise<any>>} */
const arena2BaseCache = new Map();

function findExistingFile(dir, names) {
  for (const n of names) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) return p;
  }
  try {
    const entries = fs.readdirSync(dir);
    for (const target of names) {
      const hit = entries.find((e) => e.toUpperCase() === target.toUpperCase());
      if (hit) return path.join(dir, hit);
    }
  } catch {
    // Ignore unreadable directory.
  }
  return null;
}

function canonical(p) {
  const real = fs.realpathSync.native(p);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/** Resolves a hook path inside the fork; the real path (through links and junctions) must stay inside the real fork root. */
function resolveInside(forkRoot, relPath) {
  const rootAbs = path.resolve(forkRoot);
  const abs = path.resolve(rootAbs, relPath);
  if (!isInside(rootAbs, abs, path.sep)) {
    throw new Error(`Hook path '${relPath}' escapes fork directory`);
  }
  let realRoot;
  let realAbs;
  try {
    realRoot = canonical(rootAbs);
    realAbs = canonical(abs);
  } catch {
    throw new Error(`Hook path '${relPath}' does not exist inside the fork directory`);
  }
  if (!isInside(realRoot, realAbs, path.sep)) {
    throw new Error(`Hook path '${relPath}' resolves outside the fork directory through a link`);
  }
  return abs;
}

function toFloat32Array(v, base64Fallback) {
  if (v instanceof Float32Array) return v;
  if (Array.isArray(v)) return Float32Array.from(v);
  if (typeof base64Fallback === 'string') {
    const buf = Buffer.from(base64Fallback, 'base64');
    return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  }
  return null;
}

function toUint8Array(v, base64Fallback) {
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return Uint8Array.from(v);
  if (typeof base64Fallback === 'string') {
    return new Uint8Array(Buffer.from(base64Fallback, 'base64'));
  }
  return null;
}

/**
 * Runs a Tier 3 CLI hook that accepts JSON on stdin and emits JSON on stdout.
 * @param {readonly string[]} commandArr
 * @param {unknown} payload
 * @param {string} forkRoot
 * @param {number} [timeoutMs]
 */
function runCliJsonHook(commandArr, payload, forkRoot, timeoutMs = CLI_HOOK_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (!Array.isArray(commandArr) || commandArr.length === 0) {
      reject(new Error('Invalid CLI hook command'));
      return;
    }
    const rawExe = String(commandArr[0]);
    let exe;
    try {
      if (rawExe === '$NODE') exe = process.execPath;
      else if (rawExe.includes('/') || rawExe.includes('\\')) exe = resolveInside(forkRoot, rawExe);
      else throw new Error(`CLI hook must start with $NODE or a fork-relative executable, not the PATH command '${rawExe}'`);
    } catch (err) {
      reject(err);
      return;
    }
    const args = commandArr.slice(1).map((a) => String(a));

    // $NODE is the Electron binary in the packaged app; ELECTRON_RUN_AS_NODE makes it run the script as plain Node.
    const child = spawn(exe, args, {
      cwd: forkRoot,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    // The host ends these processes if it restarts or closes this worker first.
    if (child.pid) parentPort?.postMessage({ type: 'child', pid: child.pid });
    const end = () => {
      if (child.pid) killProcessTree(child.pid);
    };

    const MAX_STDOUT = 32 * 1024 * 1024;
    /** @type {Buffer[]} */
    const outChunks = [];
    /** @type {Buffer[]} */
    const errChunks = [];
    let outLen = 0;
    let settled = false;
    /** @type {NodeJS.Timeout | undefined} */
    let drain;

    /** @param {Error | null} err @param {unknown} [value] */
    const settle = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(drain);
      if (child.pid) parentPort?.postMessage({ type: 'child-exit', pid: child.pid });
      if (err) reject(err);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      end();
      settle(new Error(`CLI fork hook timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    /** @param {number | null} code */
    const finish = (code) => {
      if (settled) return;
      const stdoutText = Buffer.concat(outChunks).toString('utf8').trim();
      const stderrText = Buffer.concat(errChunks).toString('utf8').trim();
      if (code !== 0) {
        settle(new Error(`CLI hook exited with code ${code}${stderrText ? `: ${stderrText}` : ''}`));
        return;
      }
      try {
        settle(null, JSON.parse(stdoutText));
      } catch (err) {
        settle(new Error(`CLI hook returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`));
      }
    };

    child.stdout.on('data', (chunk) => {
      outLen += chunk.length;
      if (outLen > MAX_STDOUT) {
        end();
        settle(new Error('CLI fork hook exceeded 32 MiB stdout limit'));
        return;
      }
      outChunks.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (errChunks.length < 32) errChunks.push(chunk);
    });
    child.on('error', (err) => settle(err));
    // 'close' waits for all output; a process the hook left behind can hold the pipes, so it is ended.
    child.on('exit', (code) => {
      drain = setTimeout(() => {
        end();
        finish(code);
      }, 2000);
    });
    child.on('close', finish);

    // A hook that exits before reading its input closes the pipe; its exit code and stderr say why.
    child.stdin.on('error', () => {});
    child.stdin.write(`${JSON.stringify(payload)}\n`);
    child.stdin.end();
  });
}

async function loadForkRuntime(targetId, forkRoot, arena2Root) {
  const key = `${targetId}|${forkRoot}|${arena2Root}`;
  let p = runtimeCache.get(key);
  if (p) return p;

  p = (async () => {
    const woodsPath = findExistingFile(arena2Root, ['WOODS.WLD']);
    if (!woodsPath) throw new Error('WOODS.WLD missing in ARENA2 folder');
    const climatePath = findExistingFile(arena2Root, ['CLIMATE.PAK']);

    const woodsBytes = new Uint8Array(fs.readFileSync(woodsPath));
    const climateBytes = climatePath ? new Uint8Array(fs.readFileSync(climatePath)) : null;

    const woodsMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/formats/woodsFile.js')).href);
    const pakMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/formats/pakFile.js')).href);
    const landMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/world/landforms.js')).href);

    const woods = new woodsMod.WoodsFile();
    if (!woods.load(woodsBytes)) throw new Error('Fork WoodsFile.load failed');

    let pak = null;
    if (climateBytes && pakMod.PakFile) {
      pak = new pakMod.PakFile();
      if (!pak.load(climateBytes)) pak = null;
    }

    const climates =
      pak && typeof landMod.landformClimates === 'function'
        ? landMod.landformClimates((x, y) => pak.getValue(x, y))
        : new Uint8Array(1000 * 500).fill(231);

    if (targetId === 'bunnyfall') {
      const tgMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/world/terrainGen.js')).href);
      const eroMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/world/erosionField.js')).href);
      const rivMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/world/riverField.js')).href);

      const eroDir = fs.existsSync(path.join(forkRoot, 'public', 'erosion'))
        ? path.join(forkRoot, 'public', 'erosion')
        : fs.existsSync(path.join(forkRoot, 'erosion'))
          ? path.join(forkRoot, 'erosion')
          : null;
      if (eroDir && typeof eroMod.setErosionSource === 'function') {
        eroMod.setErosionSource((tu, tv) => {
          const tilePath = path.join(eroDir, `${tu}_${tv}.bin`);
          return fs.existsSync(tilePath) ? new Uint8Array(fs.readFileSync(tilePath)) : null;
        });
      }

      const rivPath = fs.existsSync(path.join(forkRoot, 'public', 'rivers', 'rivers.bin'))
        ? path.join(forkRoot, 'public', 'rivers', 'rivers.bin')
        : fs.existsSync(path.join(forkRoot, 'rivers', 'rivers.bin'))
          ? path.join(forkRoot, 'rivers', 'rivers.bin')
          : null;
      let hasRivers = false;
      if (rivPath && typeof rivMod.decodeRivers === 'function' && typeof rivMod.setRiverSource === 'function') {
        const rivBytes = new Uint8Array(fs.readFileSync(rivPath));
        const net = rivMod.decodeRivers(rivBytes, (buf) => new Uint8Array(zlib.inflateRawSync(buf)));
        if (net) {
          rivMod.setRiverSource(net);
          hasRivers = true;
        }
      }

      let roads = null;
      const roadsDir = fs.existsSync(path.join(forkRoot, 'vendor', 'roads-hazelnut'))
        ? path.join(forkRoot, 'vendor', 'roads-hazelnut')
        : fs.existsSync(path.join(forkRoot, 'public', 'vendor', 'roads-hazelnut'))
          ? path.join(forkRoot, 'public', 'vendor', 'roads-hazelnut')
          : null;
      if (roadsDir) {
        const rdPath = path.join(roadsDir, 'roadData.bytes');
        const trPath = path.join(roadsDir, 'trackData.bytes');
        if (fs.existsSync(rdPath) && fs.existsSync(trPath)) {
          const rvPath = path.join(roadsDir, 'riverData.bytes');
          const stPath = path.join(roadsDir, 'streamData.bytes');
          roads = {
            roads: new Uint8Array(fs.readFileSync(rdPath)),
            tracks: new Uint8Array(fs.readFileSync(trPath)),
            rivers: fs.existsSync(rvPath) ? new Uint8Array(fs.readFileSync(rvPath)) : null,
            streams: fs.existsSync(stPath) ? new Uint8Array(fs.readFileSync(stPath)) : null,
            water: false,
            smooth: true,
          };
        }
      }

      return {
        targetId,
        woods,
        pak,
        climates,
        generatePixelTerrain: tgMod.generatePixelTerrain,
        riverAt: hasRivers && typeof rivMod.riverAt === 'function' ? rivMod.riverAt : null,
        roads,
        hasErosion: Boolean(eroDir),
        hasRivers,
        hasRoads: Boolean(roads),
      };
    }

    if (targetId === 'dfo') {
      const tgMod = await import(pathToFileURL(resolveInside(forkRoot, 'src/world/terrain/terrainGen.js')).href);
      return {
        targetId,
        woods,
        pak,
        climates,
        generatePixelTerrain: tgMod.generatePixelTerrain,
        riverAt: null,
        hasErosion: false,
        hasRivers: false,
      };
    }

    throw new Error(`Unsupported live terrain fork: ${targetId}`);
  })();

  runtimeCache.set(key, p);
  p.catch(() => runtimeCache.delete(key));
  return p;
}

const HOOK_COMPILE_SCHEMA = 'astrolabe-hook-compile/1';
const HOOK_TERRAIN_SCHEMA = 'astrolabe-hook-terrain/1';
const SUMMARY_COUNTS = ['totalInputs', 'accountedInputs', 'nativeCount', 'adaptedCount', 'unsupportedCount', 'runtimeRequiredCount'];

function invalidHook(why) {
  return new Error(`INVALID_HOOK_RESPONSE: ${why}`);
}

/** Builds the astrolabe-hook-compile/1 payload; the project must be a validated astrolabe-doc/4 project. */
function buildCompilePayload(targetId, forkRoot, project, stageId, options) {
  if (!project || typeof project !== 'object' || project.schema !== 'astrolabe-doc/4') {
    throw new Error('Compile request project must be an astrolabe-doc/4 project');
  }
  if (typeof stageId !== 'string' || !project.stages || !Object.hasOwn(project.stages, stageId)) {
    throw new Error(`Compile request stageId '${String(stageId)}' is not a stage of the project`);
  }
  const opts = {};
  if (options?.versionGate === 'main' || options?.versionGate === 'future') opts.versionGate = options.versionGate;
  if (typeof options?.idRange === 'number' && Number.isFinite(options.idRange)) opts.idRange = options.idRange;
  return { schema: HOOK_COMPILE_SCHEMA, action: 'compileDocument', targetId, forkDir: forkRoot, project, stageId, options: opts };
}

/** Builds the astrolabe-hook-terrain/1 payload shared by ESM and CLI terrain hooks. */
function buildTerrainPayload(targetId, forkRoot, arena2Root, px, py, hasLocation, locationRect, climateType) {
  return {
    schema: HOOK_TERRAIN_SCHEMA,
    action: 'sampleTerrain',
    targetId,
    px,
    py,
    arena2Dir: arena2Root || null,
    forkDir: forkRoot,
    hasLocation: Boolean(hasLocation),
    locationRect: hasLocation ? locationRect : null,
    climateType: typeof climateType === 'number' ? climateType : 231,
  };
}

/** Validates a sampleTerrain hook response: 129x129 samples and a 128x128 tilemap are required. */
function normalizeCustomTerrainResponse(raw, fallbackClimate) {
  if (!raw || typeof raw !== 'object') throw invalidHook('terrain hook returned no object');
  const samples = toFloat32Array(raw.samples, raw.samplesBase64);
  if (!samples || samples.length < 129 * 129) throw invalidHook('terrain hook must return at least 129x129 height samples');
  const tilemap = toUint8Array(raw.tilemap, raw.tilemapBase64);
  if (!tilemap || tilemap.length !== 128 * 128) throw invalidHook('terrain hook must return a 128x128 tilemap');
  const waterMask = toUint8Array(raw.waterMask, raw.waterMaskBase64);
  if (waterMask && waterMask.length !== 128 * 128) throw invalidHook('terrain waterMask must be 128x128 when present');
  const naturePacked = toFloat32Array(raw.naturePacked, raw.naturePackedBase64) ?? new Float32Array(0);
  if (naturePacked.length % 4 !== 0) throw invalidHook('terrain naturePacked length must be a multiple of 4');
  if (raw.avg !== undefined && (typeof raw.avg !== 'number' || !Number.isFinite(raw.avg))) throw invalidHook('terrain avg must be a finite number');
  return {
    ok: true,
    samples,
    tilemap,
    waterMask,
    avg: raw.avg ?? samples[64 * 129 + 64],
    naturePacked,
    worldClimate: typeof raw.worldClimate === 'number' ? raw.worldClimate : fallbackClimate,
    hasErosion: Boolean(raw.hasErosion),
    hasRivers: Boolean(raw.hasRivers),
    hasRoads: Boolean(raw.hasRoads),
    engine: 'live-fork-worker',
  };
}

function decodeHookFile(f) {
  if (!f || typeof f !== 'object' || typeof f.path !== 'string' || !f.path) throw invalidHook('every file needs a non-empty path');
  let bytes;
  if (f.bytes instanceof Uint8Array) bytes = f.bytes;
  else if (Array.isArray(f.bytes)) bytes = Uint8Array.from(f.bytes);
  else if (typeof f.contentBase64 === 'string') bytes = new Uint8Array(Buffer.from(f.contentBase64, 'base64'));
  else if (typeof f.contentText === 'string') bytes = new TextEncoder().encode(f.contentText);
  else throw invalidHook(`file '${f.path}' has no bytes, contentBase64, or contentText`);
  return { path: f.path, mime: typeof f.mime === 'string' ? f.mime : 'application/octet-stream', bytes };
}

/** Validates a compileDocument hook response; a missing or malformed summary is rejected, never fabricated. */
function normalizeCustomCompileResponse(raw, targetId) {
  if (!raw || typeof raw !== 'object') throw invalidHook('compiler hook returned no object');
  if (!Array.isArray(raw.files)) throw invalidHook('files must be an array');
  if (!Array.isArray(raw.diagnostics)) throw invalidHook('diagnostics must be an array');
  if (!Array.isArray(raw.ledger)) throw invalidHook('ledger must be an array');
  const summary = raw.summary;
  if (!summary || typeof summary !== 'object') throw invalidHook('summary is missing');
  for (const key of SUMMARY_COUNTS) {
    if (typeof summary[key] !== 'number' || !Number.isFinite(summary[key])) throw invalidHook(`summary.${key} must be a finite number`);
  }
  if (typeof summary.zeroSilentDrops !== 'boolean') throw invalidHook('summary.zeroSilentDrops must be a boolean');
  if (typeof summary.scoreLabel !== 'string') throw invalidHook('summary.scoreLabel must be a string');
  return {
    ok: true,
    result: {
      target: targetId,
      label: typeof raw.label === 'string' ? raw.label : targetId,
      files: raw.files.map(decodeHookFile),
      diagnostics: raw.diagnostics,
      ledger: raw.ledger,
      summary,
      manifest: raw.manifest && typeof raw.manifest === 'object' ? raw.manifest : {},
    },
  };
}

async function handleWorkerMessage(msg) {
  const { id, kind, targetId, baseRuntime, forkRoot, arena2Root, px, py, locationRect, hasLocation, climateType, hooks, project, stageId, options } = msg;

  if (kind === 'compile') {
    if (hooks?.compilerAdapter) {
      const payload = buildCompilePayload(targetId, forkRoot, project, stageId, options);
      const modPath = resolveInside(forkRoot, hooks.compilerAdapter);
      const mod = await import(pathToFileURL(modPath).href);
      if (typeof mod.compileDocument !== 'function') {
        throw new Error(`Hook '${hooks.compilerAdapter}' does not export compileDocument()`);
      }
      return { id, ...normalizeCustomCompileResponse(await mod.compileDocument(payload), targetId) };
    }
    if (Array.isArray(hooks?.compilerCommand) && hooks.compilerCommand.length > 0) {
      const payload = buildCompilePayload(targetId, forkRoot, project, stageId, options);
      const raw = await runCliJsonHook(hooks.compilerCommand, payload, forkRoot);
      return { id, ...normalizeCustomCompileResponse(raw, targetId) };
    }
    throw new Error('No compiler hook configured for this fork');
  }

  // Terrain sampling: Tier 2 ESM hook -> Tier 3 CLI hook -> built-in Bunnyfall/DFO engine.
  const terrainPayload = () => buildTerrainPayload(targetId, forkRoot, arena2Root, px, py, hasLocation, locationRect, climateType);
  if (hooks?.terrainAdapter) {
    const modPath = resolveInside(forkRoot, hooks.terrainAdapter);
    const mod = await import(pathToFileURL(modPath).href);
    if (typeof mod.sampleTerrain !== 'function') {
      throw new Error(`Hook '${hooks.terrainAdapter}' does not export sampleTerrain()`);
    }
    return { id, ...normalizeCustomTerrainResponse(await mod.sampleTerrain(terrainPayload()), climateType ?? 231) };
  }

  if (Array.isArray(hooks?.terrainCommand) && hooks.terrainCommand.length > 0) {
    const raw = await runCliJsonHook(hooks.terrainCommand, terrainPayload(), forkRoot);
    return { id, ...normalizeCustomTerrainResponse(raw, climateType ?? 231) };
  }

  const runtimeKey = baseRuntime === 'bunnyfall' || baseRuntime === 'dfo' ? baseRuntime : targetId;
  const rt = await loadForkRuntime(runtimeKey, forkRoot, arena2Root);
  const resolvedClimate =
    typeof climateType === 'number' && climateType >= 223 && climateType <= 232
      ? climateType
      : rt.pak
        ? rt.pak.getValue(px, py)
        : 231;

  const tilemap = new Uint8Array(128 * 128);
  const useRoads = msg.includeRoads !== false && Boolean(rt.roads);
  const out = rt.generatePixelTerrain({
    woods: rt.woods,
    px,
    py,
    stride: 1,
    tilemap,
    locationRect: hasLocation ? locationRect : null,
    hasLocation: Boolean(hasLocation),
    climateType: resolvedClimate,
    climates: rt.climates,
    roads: useRoads ? rt.roads : null,
    landform: true,
  });

  let waterMask = null;
  if (rt.riverAt) {
    waterMask = new Uint8Array(128 * 128);
    const gx0 = px * 128;
    const gy0 = (500 - py) * 128;
    for (let ty = 0; ty < 128; ty++) {
      for (let tx = 0; tx < 128; tx++) {
        if (rt.riverAt(gx0 + tx + 0.5, gy0 + ty + 0.5)) {
          waterMask[ty * 128 + tx] = 1;
        }
      }
    }
  }

  const rawNature = Array.isArray(out.nature) ? out.nature : [];
  const filtered = [];
  for (let i = 0; i < rawNature.length; i++) {
    const n = rawNature[i];
    if (!n) continue;
    const tx = Math.max(0, Math.min(127, Math.floor(n.x / 6.4)));
    const ty = Math.max(0, Math.min(127, Math.floor(n.z / 6.4)));
    if (waterMask && waterMask[ty * 128 + tx] === 1) continue;
    filtered.push(n.record, n.x, n.y, n.z);
  }

  return {
    id,
    ok: true,
    samples: new Float32Array(out.samples),
    tilemap: new Uint8Array(out.tilemap),
    waterMask,
    avg: typeof out.avg === 'number' ? out.avg : out.samples[64 * 129 + 64],
    naturePacked: new Float32Array(filtered),
    worldClimate: resolvedClimate,
    hasErosion: rt.hasErosion,
    hasRivers: rt.hasRivers,
    hasRoads: useRoads,
    engine: 'live-fork-worker',
  };
}

if (parentPort) {
  parentPort.on('message', async (msg) => {
    try {
      const reply = await handleWorkerMessage(msg);
      parentPort.postMessage(reply);
    } catch (err) {
      parentPort.postMessage({
        id: msg?.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
