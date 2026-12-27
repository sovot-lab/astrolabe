// @ts-check
'use strict';

/**
 * Execution trust for linked forks, kept free of Electron so it can be unit tested. A folder
 * grant only lets Astrolabe read files. Running fork code needs an explicit approval recorded
 * against the folder's real path and a digest of everything that would run.
 */

const crypto = require('node:crypto');
const path = require('node:path');
const { canonicalPath } = require('./policy.cjs');
const { collectImportClosure, resolveNodeEntry, MAX_CLOSURE_FILES } = require('./importClosure.cjs');

const TRUST_FILE = 'trusted-forks.json';
const MAX_TRUSTED = 64;

/** Scripts the worker imports from a manifest-less fork for its built-in terrain runtime. */
const BUILTIN_ENTRYPOINTS = {
  bunnyfall: [
    'src/formats/woodsFile.js',
    'src/formats/pakFile.js',
    'src/world/landforms.js',
    'src/world/terrainGen.js',
    'src/world/erosionField.js',
    'src/world/riverField.js',
  ],
  dfo: ['src/formats/woodsFile.js', 'src/formats/pakFile.js', 'src/world/landforms.js', 'src/world/terrain/terrainGen.js'],
};

/**
 * @typedef {{ root: string, displayRoot: string, digest: string, manifestSha256: string | null, scripts: string[], imports: string[], escapes: string[], blocked: string[], commands: string[][] }} ExecutionPlan
 * @typedef {{ realpathSync: (p: string) => string, platform: string, existsSync: (p: string) => boolean, readFileSync: (p: string) => Uint8Array }} PlanDeps
 * @typedef {{ root: string, digest: string, scripts: string[], commands: string[][], approvedAt: string }} TrustEntry
 */

/** @param {Uint8Array | string} data */
function sha256(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

/** @param {unknown} rel */
function cleanRel(rel) {
  if (typeof rel !== 'string') return null;
  const parts = rel.replace(/\\/g, '/').replace(/^\.\//, '').split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '..' || p === '.') || /^[A-Za-z]:/.test(rel) || rel.startsWith('/')) return null;
  return parts.join('/');
}

/** True for a command part that is absolute or climbs out of the fork folder. @param {string} part */
function escapesRoot(part) {
  return part.split(/[\\/]/).includes('..') || /^(?:[A-Za-z]:[\\/]|\\\\|\/[^/]*\/)/.test(part);
}

const NODE_PRELOAD = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader']);
const NODE_EVAL = new Set(['-e', '--eval', '-p', '--print', '-pe']);
const NODE_VALUE = new Set(['-C', '--conditions', '--title', '--input-type', '--env-file']);

/**
 * What a `$NODE ...` command loads: its script (resolved as Node does), preloaded modules, and inline code.
 * @param {string} forkRoot
 * @param {string[]} cmd
 * @param {PlanDeps} deps
 */
function readNodeCommand(forkRoot, cmd, deps) {
  /** @type {Array<{ spec: string, kind: 'import' | 'require' }>} */
  const requests = [];
  /** @type {string[]} */
  const sources = [];
  let options = true;
  for (let i = 1; i < cmd.length; i++) {
    const arg = cmd[i];
    if (options && arg === '--') {
      options = false;
    } else if (options && arg.length > 1 && arg.startsWith('-')) {
      const eq = arg.indexOf('=');
      const name = eq < 0 ? arg : arg.slice(0, eq);
      const value = () => (eq < 0 ? (cmd[++i] ?? '') : arg.slice(eq + 1));
      if (NODE_PRELOAD.has(name)) requests.push({ spec: value(), kind: name === '-r' || name === '--require' ? 'require' : 'import' });
      else if (NODE_EVAL.has(name)) return { requests, sources: [...sources, value()], script: [], unresolved: null };
      else if (NODE_VALUE.has(name) && eq < 0) i++;
    } else {
      const script = resolveNodeEntry(forkRoot, arg, deps);
      return { requests, sources, script, unresolved: script.length ? null : arg };
    }
  }
  return { requests, sources, script: [], unresolved: null };
}

/**
 * Lists everything a fork folder could run (hook scripts, hook commands, and built-in runtime
 * entrypoints) and digests it together with the manifest bytes. Null when the folder is gone.
 * @param {string} forkRoot
 * @param {{ baseRuntime?: string, hooks?: Record<string, unknown> }} insp
 * @param {PlanDeps} deps
 * @returns {ExecutionPlan | null}
 */
function buildExecutionPlan(forkRoot, insp, deps) {
  const root = canonicalPath(forkRoot, deps);
  if (!root) return null;
  const pathMod = deps.platform === 'win32' ? path.win32 : path.posix;
  const hooks = insp.hooks ?? {};
  /** @type {Set<string>} */
  const scripts = new Set();
  /** @type {string[][]} */
  const commands = [];
  /** @type {string[]} */
  const escapes = [];
  /** @type {string[]} */
  const blocked = [];
  const runByNode = new Set();
  /** @type {Array<{ spec: string, kind: 'import' | 'require' }>} */
  const requests = [];
  /** @type {string[]} */
  const sources = [];
  const isFile = (/** @type {string} */ rel) => {
    try {
      deps.readFileSync(pathMod.join(forkRoot, ...rel.split('/')));
      return true;
    } catch {
      return false;
    }
  };
  for (const field of ['terrainAdapter', 'compilerAdapter']) {
    const rel = cleanRel(hooks[field]);
    if (!rel) continue;
    scripts.add(rel);
    if (!isFile(rel)) blocked.push(`${field} ${rel} is not a file`);
  }
  for (const field of ['terrainCommand', 'compilerCommand']) {
    const raw = hooks[field];
    if (!Array.isArray(raw) || raw.length === 0) continue;
    const cmd = raw.map(String);
    commands.push(cmd);
    for (const part of cmd) {
      if (escapesRoot(part)) escapes.push(`${field} argument ${part}`);
      const rel = part === '$NODE' ? null : cleanRel(part);
      if (rel && isFile(rel)) scripts.add(rel);
    }
    if (cmd[0] === '$NODE') {
      const node = readNodeCommand(forkRoot, cmd, deps);
      for (const rel of node.script) scripts.add(rel);
      if (node.script.length) runByNode.add(node.script[node.script.length - 1]);
      requests.push(...node.requests);
      sources.push(...node.sources);
      if (node.unresolved !== null) blocked.push(`${field} script ${node.unresolved} cannot be resolved to a file`);
    } else if (!isFile(cleanRel(cmd[0]) ?? '')) {
      blocked.push(`${field} program ${cmd[0]} is not a file`);
    }
  }
  const hasTerrainHook = Boolean(hooks.terrainAdapter || (Array.isArray(hooks.terrainCommand) && hooks.terrainCommand.length > 0));
  const builtin = insp.baseRuntime === 'bunnyfall' || insp.baseRuntime === 'dfo' ? BUILTIN_ENTRYPOINTS[insp.baseRuntime] : [];
  if (!hasTerrainHook) for (const rel of builtin) scripts.add(rel);

  const readDigest = (/** @type {string} */ rel) => {
    try {
      return sha256(deps.readFileSync(pathMod.join(forkRoot, ...rel.split('/'))));
    } catch {
      return 'missing';
    }
  };
  const manifestPath = pathMod.join(forkRoot, 'astrolabe-fork.json');
  const manifestSha256 = deps.existsSync(manifestPath) ? readDigest('astrolabe-fork.json') : null;
  const sorted = [...scripts].sort();
  const closure = collectImportClosure(forkRoot, sorted, deps, { runByNode, requests, sources });
  escapes.push(...closure.escapes);
  blocked.push(...closure.blocked);
  if (closure.tooMany) escapes.push(`more than ${MAX_CLOSURE_FILES} imported files`);
  const lines = [`manifest:${manifestSha256 ?? 'none'}`];
  for (const rel of sorted) lines.push(`script:${rel}:${readDigest(rel)}`);
  for (const f of closure.files) lines.push(`import:${f.rel}:${sha256(f.data)}`);
  for (const cmd of commands) lines.push(`command:${JSON.stringify(cmd)}`);
  return {
    root,
    displayRoot: deps.realpathSync(forkRoot),
    digest: sha256(lines.join('\n')),
    manifestSha256,
    scripts: sorted,
    imports: closure.files.map((f) => f.rel),
    escapes,
    blocked,
    commands,
  };
}

/** @param {ExecutionPlan} plan */
function planRunsCode(plan) {
  return plan.scripts.length > 0 || plan.commands.length > 0;
}

/** Keeps control and line-break characters in fork-supplied text from adding lines to the dialog. @param {string} text */
function printable(text) {
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `\\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`);
}

/** A command argument, quoted unless it is a plain word. @param {string} arg */
function shown(arg) {
  return /^[\w$.\/\\:=@+,-]+$/.test(arg) ? arg : printable(JSON.stringify(arg));
}

/**
 * The confirmation text: the exact folder and every script and command that would run.
 * @param {ExecutionPlan} plan
 * @returns {string}
 */
function describePlan(plan) {
  const lines = [`Folder: ${printable(plan.displayRoot)}`];
  if (plan.scripts.length) lines.push('', 'Scripts:', ...plan.scripts.map((s) => `  ${printable(s)}`));
  if (plan.imports.length) lines.push('', 'Imported files:', ...plan.imports.map((s) => `  ${printable(s)}`));
  if (plan.commands.length) lines.push('', 'Commands:', ...plan.commands.map((c) => `  ${c.map(shown).join(' ')}`));
  lines.push(
    '',
    'Only trust folders whose code you know. Astrolabe asks again if any listed file or the manifest changes.',
    'Packages imported by name and files a script reads at run time are not tracked.',
  );
  return lines.join('\n');
}

/** Approved fork folders, persisted as trusted-forks.json under the desktop userData folder. */
class TrustedForkExecution {
  /** @type {Map<string, TrustEntry>} */
  #entries = new Map();
  /** @type {Set<string>} */
  #declined = new Set();

  /**
   * @param {string} file
   * @param {{ readFileSync: (p: string, enc: 'utf8') => string, writeFileSync: (p: string, data: string, o?: { flag?: string; flush?: boolean }) => void, renameSync: (a: string, b: string) => void, mkdirSync: (p: string, o: { recursive: true }) => unknown, rmSync?: (p: string, o?: { force?: boolean }) => void }} fsDeps
   */
  constructor(file, fsDeps) {
    this.file = file;
    this.fs = fsDeps;
  }

  load() {
    this.#entries.clear();
    let parsed;
    try {
      parsed = JSON.parse(this.fs.readFileSync(this.file, 'utf8'));
    } catch {
      return;
    }
    const list = parsed && Array.isArray(parsed.entries) ? parsed.entries : [];
    for (const e of list.slice(0, MAX_TRUSTED)) {
      if (!e || typeof e.root !== 'string' || typeof e.digest !== 'string' || !/^[0-9a-f]{64}$/.test(e.digest)) continue;
      this.#entries.set(e.root, {
        root: e.root,
        digest: e.digest,
        scripts: Array.isArray(e.scripts) ? e.scripts.map(String) : [],
        commands: Array.isArray(e.commands) ? e.commands.filter(Array.isArray).map((/** @type {unknown[]} */ c) => c.map(String)) : [],
        approvedAt: typeof e.approvedAt === 'string' ? e.approvedAt : '',
      });
    }
  }

  /** @param {ExecutionPlan} plan */
  isTrusted(plan) {
    return this.#entries.get(plan.root)?.digest === plan.digest;
  }

  /** @param {ExecutionPlan} plan */
  wasDeclined(plan) {
    return this.#declined.has(`${plan.root}|${plan.digest}`);
  }

  /** Declines for this session only, so one refusal does not prompt again for every terrain tile. @param {ExecutionPlan} plan */
  decline(plan) {
    this.#declined.add(`${plan.root}|${plan.digest}`);
  }

  /** @param {ExecutionPlan} plan @param {Date} [now] */
  approve(plan, now = new Date()) {
    this.#entries.delete(plan.root);
    this.#entries.set(plan.root, { root: plan.root, digest: plan.digest, scripts: plan.scripts, commands: plan.commands, approvedAt: now.toISOString() });
    while (this.#entries.size > MAX_TRUSTED) this.#entries.delete(this.#entries.keys().next().value ?? '');
    this.fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const text = JSON.stringify({ version: 1, entries: [...this.#entries.values()] }, null, 2);
    const tmp = `${this.file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`;
    try {
      this.fs.writeFileSync(tmp, text, { flag: 'wx', flush: true });
      this.fs.renameSync(tmp, this.file);
    } catch (err) {
      try {
        this.fs.rmSync?.(tmp, { force: true });
      } catch {
        // Ignore temp cleanup errors so the original write failure surfaces.
      }
      throw err;
    }
  }
}

/**
 * Returns a check that allows a plan only when it is already trusted or the user confirms it.
 * Concurrent checks for one plan share a single prompt, and rebuild confirms the code did not change meanwhile. With no prompt (non-interactive runs)
 * untrusted plans fail closed.
 * @param {TrustedForkExecution} store
 * @param {((plan: ExecutionPlan) => Promise<boolean>) | null} prompt
 * @returns {(plan: ExecutionPlan | null, rebuild?: () => ExecutionPlan | null) => Promise<{ ok: true } | { ok: false, error: string }>}
 */
function createTrustGate(store, prompt) {
  /** @type {Map<string, Promise<boolean>>} */
  const pending = new Map();
  return async (plan, rebuild) => {
    if (!plan) return { ok: false, error: 'The fork folder could not be resolved, so its code was not run.' };
    if (plan.escapes.length > 0) return { ok: false, error: `Fork code was not run because it reaches outside the fork folder (${plan.escapes[0]}).` };
    if (plan.blocked.length > 0) return { ok: false, error: `Fork code was not run because Astrolabe cannot check all of it (${plan.blocked[0]}).` };
    if (!planRunsCode(plan) || store.isTrusted(plan)) return { ok: true };
    if (store.wasDeclined(plan)) return { ok: false, error: 'Running code from this fork folder was declined for this session.' };
    if (!prompt) return { ok: false, error: 'This fork folder is not trusted to run code, and Astrolabe cannot ask in a non-interactive session.' };
    const key = `${plan.root}|${plan.digest}`;
    let answer = pending.get(key);
    if (!answer) {
      answer = prompt(plan).catch(() => false);
      pending.set(key, answer);
    }
    const approved = await answer;
    pending.delete(key);
    if (!approved) {
      store.decline(plan);
      return { ok: false, error: 'Running code from this fork folder was declined.' };
    }
    if (rebuild && rebuild()?.digest !== plan.digest) return { ok: false, error: 'The fork code changed while Astrolabe was asking, so it was not run. Try again to review the new code.' };
    if (!store.isTrusted(plan)) store.approve(plan);
    return { ok: true };
  };
}

module.exports = {
  TRUST_FILE,
  BUILTIN_ENTRYPOINTS,
  buildExecutionPlan,
  planRunsCode,
  describePlan,
  TrustedForkExecution,
  createTrustGate,
};
