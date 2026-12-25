// @ts-check
'use strict';

/**
 * The files fork scripts load by path, so editing a helper a hook imports changes the trust digest.
 * Packages imported by name are not followed. Anything else that cannot be followed is reported.
 */

const path = require('node:path');
const { isInside } = require('./policy.cjs');
const { findSpecifiers } = require('./jsSpecifiers.cjs');

const MAX_CLOSURE_FILES = 400;
const MAX_SCAN_BYTES = 4 * 1024 * 1024;
const SCRIPT_EXT = /\.(?:[cm]?js)$/i;
const DATA_EXT = /\.(?:json|node|wasm)$/i;
const REQUIRE_EXT = ['.js', '.json', '.node'];
const IMPORT_EXT = ['.js', '.mjs', '.cjs', '/index.js', '/index.mjs', '/index.cjs'];
const URL_ROOT = 'file:///fork-root/';

/** @typedef {{ platform: string, readFileSync: (p: string) => Uint8Array, realpathSync?: (p: string) => string }} ClosureDeps */
/** @typedef {{ rel: string, data: Uint8Array }} Found */

/** Reads fork-relative files. @param {string} forkRoot @param {ClosureDeps} deps */
function forkFiles(forkRoot, deps) {
  const pathMod = deps.platform === 'win32' ? path.win32 : path.posix;
  const rootAbs = pathMod.resolve(forkRoot);
  const abs = (/** @type {string} */ rel) => pathMod.join(rootAbs, ...rel.split('/'));
  /** @param {string} rel @returns {Found | null} */
  const read = (rel) => {
    try {
      return { rel, data: deps.readFileSync(abs(rel)) };
    } catch {
      return null;
    }
  };
  /** The path Node loads the file from once links are followed; null when that is outside the fork. @param {string} rel */
  const realRel = (rel) => {
    if (!deps.realpathSync) return rel;
    try {
      const root = deps.realpathSync(rootAbs);
      const real = deps.realpathSync(abs(rel));
      return isInside(root, real, pathMod.sep) ? pathMod.relative(root, real).split(pathMod.sep).join('/') : null;
    } catch {
      return rel;
    }
  };
  return { read, realRel };
}

/** @param {string} base @param {string} spec @returns {string | null} null when the result leaves the fork */
function joinRel(base, spec) {
  const joined = path.posix.join(base, spec.replace(/\\/g, '/'));
  return joined === '..' || joined.startsWith('../') ? null : joined === '.' ? '' : joined.replace(/\/$/, '');
}

/**
 * Node's CommonJS lookup: the file, the file with an extension, then package.json main and index.
 * @param {ReturnType<typeof forkFiles>} files @param {string} rel @param {boolean} dirOnly
 * @returns {Found[]} the file that runs, after any package.json that chose it; empty when nothing matches
 */
function resolveRequire(files, rel, dirOnly = false) {
  const first = (/** @type {string[]} */ names) => {
    for (const name of names) {
      const hit = files.read(name);
      if (hit) return hit;
    }
    return null;
  };
  const withExt = (/** @type {string} */ r) => [r, ...REQUIRE_EXT.map((e) => r + e)];
  if (!dirOnly && rel) {
    const hit = first(withExt(rel));
    if (hit) return [hit];
  }
  const under = (/** @type {string} */ name) => (rel ? `${rel}/${name}` : name);
  const index = REQUIRE_EXT.map((e) => under(`index${e}`));
  const manifest = files.read(under('package.json'));
  if (manifest) {
    let main = null;
    try {
      main = JSON.parse(Buffer.from(manifest.data).toString('utf8')).main;
    } catch {
      return [];
    }
    if (typeof main === 'string' && main) {
      const target = joinRel(rel, main);
      if (target === null) return [];
      const hit = first([...(target ? withExt(target) : []), ...REQUIRE_EXT.map((e) => joinRel(target, `index${e}`) ?? '')]) ?? first(index);
      return hit ? [manifest, hit] : [];
    }
    const hit = first(index);
    return hit ? [manifest, hit] : [];
  }
  const hit = first(index);
  return hit ? [hit] : [];
}

/** @param {string} spec */
function isPathSpecifier(spec) {
  return /^(?:\.{1,2}(?:[\\/?#]|$)|[\\/]|file:|data:|#|[A-Za-z]:[\\/])/i.test(spec);
}

/**
 * Resolves one path specifier written in the file at fromRel.
 * @param {ReturnType<typeof forkFiles>} files @param {string} fromRel @param {string} spec @param {'import' | 'require'} kind
 * @returns {{ found: Found[] } | { escape: true } | { unreadable: true }}
 */
function resolveSpecifier(files, fromRel, spec, kind) {
  if (/^(?:[\\/]|file:|[A-Za-z]:)/i.test(spec)) return { escape: true };
  if (/^(?:data:|#)/i.test(spec)) return { unreadable: true };
  if (kind === 'require') {
    const rel = joinRel(path.posix.dirname(fromRel), spec);
    if (rel === null) return { escape: true };
    const found = resolveRequire(files, rel, /(?:^|[\\/])\.{0,2}$/.test(spec));
    return found.length ? { found } : { unreadable: true };
  }
  let rel;
  try {
    const base = new URL(fromRel.split('/').map(encodeURIComponent).join('/'), URL_ROOT);
    const url = new URL(spec, base);
    if (!url.href.startsWith(URL_ROOT)) return { escape: true };
    const parts = url.href.slice(URL_ROOT.length).split(/[?#]/)[0].split('/').map(decodeURIComponent);
    if (parts.some((p) => /[\\/]/.test(p))) return { unreadable: true };
    rel = parts.join('/');
  } catch {
    return { unreadable: true };
  }
  const hit = files.read(rel) ?? IMPORT_EXT.map((e) => files.read(rel + e)).find(Boolean);
  return hit ? { found: [hit] } : { unreadable: true };
}

/**
 * @param {string} forkRoot
 * @param {string[]} entries fork-relative script paths
 * @param {ClosureDeps} deps
 * @param {{ runByNode?: Set<string>, requests?: Array<{ spec: string, kind: 'import' | 'require' }>, sources?: string[] }} [opts]
 *   runByNode: entries to scan whatever their extension; requests and sources: modules and inline code from a command.
 */
function collectImportClosure(forkRoot, entries, deps, opts = {}) {
  const files = forkFiles(forkRoot, deps);
  const entrySet = new Set(entries);
  /** @type {Map<string, Uint8Array>} */
  const seen = new Map();
  /** @type {string[]} */
  const escapes = [];
  /** @type {string[]} */
  const blocked = [];
  const scanned = new Set();
  /** @type {Array<{ rel: string, force: boolean }>} */
  const queue = entries.map((rel) => ({ rel, force: opts.runByNode?.has(rel) ?? false }));
  let tooMany = false;

  /** @param {string} fromRel @param {string} where @param {{ spec: string, kind: 'import' | 'require' }} request */
  const follow = (fromRel, where, { spec, kind }) => {
    if (!isPathSpecifier(spec)) return;
    const res = resolveSpecifier(files, fromRel, spec, kind);
    if ('escape' in res) {
      escapes.push(`${where} imports ${spec}`);
      return;
    }
    if ('unreadable' in res) {
      blocked.push(`${where} imports ${spec}, which cannot be read`);
      return;
    }
    for (const found of res.found) {
      const real = files.realRel(found.rel);
      if (real === null) {
        escapes.push(`${where} imports ${spec}`);
        continue;
      }
      for (const rel of new Set([found.rel, real])) {
        if (seen.has(rel)) continue;
        if (seen.size >= MAX_CLOSURE_FILES) {
          tooMany = true;
          continue;
        }
        seen.set(rel, found.data);
      }
      if (seen.has(real)) queue.push({ rel: real, force: kind === 'require' && !DATA_EXT.test(real) });
    }
  };

  /** @param {string} fromRel @param {string} where @param {string} text */
  const scan = (fromRel, where, text) => {
    const { specifiers, dynamic, unreadable } = findSpecifiers(text);
    if (unreadable) blocked.push(`${where} could not be read as JavaScript`);
    for (const kind of new Set(dynamic)) blocked.push(`${where} calls ${kind}() with a target that is computed at run time`);
    for (const request of specifiers) follow(fromRel, where, request);
  };

  for (const request of opts.requests ?? []) follow('', 'a command', request);
  for (const source of opts.sources ?? []) scan('', 'inline command code', source);
  while (queue.length > 0) {
    const { rel, force } = /** @type {{ rel: string, force: boolean }} */ (queue.shift());
    if (scanned.has(rel) || DATA_EXT.test(rel) || !(force || SCRIPT_EXT.test(rel))) continue;
    scanned.add(rel);
    const found = files.read(rel);
    if (!found) continue;
    if (found.data.byteLength > MAX_SCAN_BYTES) blocked.push(`${rel} is too large to check`);
    else scan(rel, rel, Buffer.from(found.data).toString('utf8'));
  }
  const list = [...seen]
    .map(([rel, data]) => ({ rel, data }))
    .filter((f) => !entrySet.has(f.rel))
    .sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files: list, escapes, blocked, tooMany };
}

/** The files `node <spec>` run in the fork folder would load first; empty when nothing matches. @param {string} forkRoot @param {string} spec @param {ClosureDeps} deps */
function resolveNodeEntry(forkRoot, spec, deps) {
  const rel = joinRel('', spec);
  if (rel === null) return [];
  return resolveRequire(forkFiles(forkRoot, deps), rel, /(?:^|[\\/])\.?$/.test(spec)).map((f) => f.rel);
}

module.exports = { collectImportClosure, resolveNodeEntry, MAX_CLOSURE_FILES };
