// @ts-check
'use strict';

/**
 * Security rules for the desktop app, kept free of Electron so they can be unit tested.
 * The app makes no request off the machine: only its own files and loopback addresses load.
 */

const path = require('node:path');

/** The app's own scheme. Pages load from astrolabe://app/. */
const APP_SCHEME = 'astrolabe';
const APP_ORIGIN = `${APP_SCHEME}://app`;

/** Schemes that never leave the machine. */
const LOCAL_SCHEMES = new Set([`${APP_SCHEME}:`, 'data:', 'blob:', 'devtools:']);
const NETWORK_SCHEMES = new Set(['http:', 'https:', 'ws:', 'wss:']);

/**
 * @param {string} hostname as URL.hostname gives it (IPv6 in brackets)
 * @returns {boolean}
 */
function isLoopbackHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '[::1]') return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/**
 * True when a request may go ahead: the app's own files, in-memory data, or a loopback host.
 * @param {string} url
 * @returns {boolean}
 */
function isRequestAllowed(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (LOCAL_SCHEMES.has(parsed.protocol)) return true;
  if (NETWORK_SCHEMES.has(parsed.protocol)) return isLoopbackHost(parsed.hostname);
  return false;
}

/** The permissions the app's pages get: pointer lock for the camera drag, and plain text writes for Copy buttons. */
const ALLOWED_PERMISSIONS = new Set(['pointerLock', 'clipboard-sanitized-write']);

/**
 * True when a page may have a permission: only those listed above, and only for the app's own
 * pages (the scheme and host of `startUrl`, the address the window loads). Everything else
 * is refused. Scheme and host are compared rather than URL.origin, which is "null" for the
 * app's own scheme.
 * @param {string} permission Electron's permission name
 * @param {string | undefined} requestingUrl the page or frame asking
 * @param {string} startUrl
 * @returns {boolean}
 */
function isPermissionAllowed(permission, requestingUrl, startUrl) {
  return ALLOWED_PERMISSIONS.has(permission) && isAppPageUrl(requestingUrl, startUrl);
}

/**
 * True when `url` is one of the app's own pages: the same scheme and host as `startUrl` (the
 * address the window loads), with a host. Scheme and host are compared rather than
 * URL.origin: for the app's own scheme URL.origin is the string "null", the same as for
 * data: and other opaque pages, so comparing origins would let any such page through (and a
 * check that wants a real origin would refuse the packaged app's pages).
 * @param {string | undefined | null} url
 * @param {string} startUrl
 * @returns {boolean}
 */
function isAppPageUrl(url, startUrl) {
  if (!url) return false;
  try {
    const asking = new URL(url);
    const start = new URL(startUrl);
    // Hosts of non-special schemes keep their case in URL; Chromium lower-cases them.
    return asking.protocol === start.protocol && asking.host !== '' && asking.host.toLowerCase() === start.host.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The development server URL, when it is a loopback http URL. Anything else is refused.
 * @param {string | undefined} value
 * @returns {string | null}
 */
function parseDevUrl(value) {
  if (!value) return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' || !isLoopbackHost(u.hostname)) return null;
    return u.origin + '/';
  } catch {
    return null;
  }
}

/**
 * The page the window loads: the entry file on the dev server or on the packaged app origin.
 * @param {string | null} devUrl @param {string} entryFile @param {boolean} probe
 */
function startUrl(devUrl, entryFile, probe) {
  return `${devUrl ?? `${APP_ORIGIN}/`}${entryFile}${probe ? '?probe=1' : ''}`;
}

/**
 * The content security policy for app pages.
 * @param {{ dev: boolean }} options
 * @returns {string}
 */
function contentSecurityPolicy({ dev }) {
  const connect = dev ? "'self' ws://127.0.0.1:* ws://localhost:*" : "'self'";
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Maps an astrolabe://app/ path to a file inside `root`. Null for anything that would
 * leave `root` (.., encoded separators, absolute paths).
 * @param {string} root absolute directory
 * @param {string} urlPath URL pathname, for example /assets/main.js
 * @param {(p: string) => string} resolve path.resolve
 * @param {string} sep path.sep
 * @returns {string | null}
 */
function resolveInside(root, urlPath, resolve, sep) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const rel = decoded.replace(/^\/+/, '') || 'proto.html';
  const full = resolve(root + sep + rel);
  const base = resolve(root);
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

/**
 * @param {string} ext lower-case extension with the dot
 * @returns {string}
 */
function mimeType(ext) {
  return /** @type {Record<string, string>} */ (MIME_TYPES)[ext] ?? 'application/octet-stream';
}

const MAX_TITLE = 200;
const MAX_FILTERS = 20;

/**
 * @param {unknown} value
 * @returns {string | undefined}
 */
function cleanTitle(value) {
  return typeof value === 'string' ? value.slice(0, MAX_TITLE) : undefined;
}

/**
 * Dialog filters from the renderer, checked and trimmed.
 * @param {unknown} value
 * @returns {{ name: string, extensions: string[] }[]}
 */
function cleanFilters(value) {
  if (!Array.isArray(value)) return [];
  /** @type {{ name: string, extensions: string[] }[]} */
  const out = [];
  for (const f of value.slice(0, MAX_FILTERS)) {
    if (!f || typeof f !== 'object') continue;
    const name = typeof f.name === 'string' ? f.name.slice(0, 80) : '';
    const exts = Array.isArray(f.extensions)
      ? f.extensions.filter((/** @type {unknown} */ e) => typeof e === 'string' && /^[A-Za-z0-9*]{1,16}$/.test(e))
      : [];
    if (name && exts.length) out.push({ name, extensions: exts.slice(0, 20) });
  }
  return out;
}

/**
 * A file name suggested by the renderer, reduced to a bare name.
 * @param {unknown} value
 * @returns {string}
 */
function cleanFileName(value) {
  if (typeof value !== 'string') return 'untitled';
  const base = value.split(/[\\/]/).pop() ?? '';
  const safe = base.replace(/[\0-\x1f]/g, '').slice(0, 255);
  return safe && safe !== '.' && safe !== '..' ? safe : 'untitled';
}

/**
 * Cleans a path inside a chosen folder: forward or back slashes, no empty, '.' or '..' parts,
 * no drive letters or absolute paths, at most 8 parts of at most 255 characters. Returns the
 * parts, or null when the path is not acceptable.
 * @param {unknown} value
 * @returns {string[] | null}
 */
function cleanRelativePath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1024) return null;
  if (/^[a-zA-Z]:/.test(value) || value.startsWith('/') || value.startsWith('\\')) return null;
  const parts = value.split(/[\\/]+/).filter((p) => p.length > 0);
  if (parts.length === 0 || parts.length > 8) return null;
  for (const part of parts) {
    if (part === '.' || part === '..' || part.length > 255) return null;
    if (/[\u0000-\u001f<>:"|?*]/.test(part)) return null;
  }
  return parts;
}

/**
 * True when `child` is `root` or inside it, for already resolved paths.
 * @param {string} root @param {string} child @param {string} sep
 */
function isInside(root, child, sep) {
  if (child === root) return true;
  const withSep = root.endsWith(sep) ? root : root + sep;
  return child.startsWith(withSep);
}

/**
 * @typedef {{ realpathSync: (p: string) => string, platform: string }} RealpathDeps
 */

/**
 * Real path of `target`, resolving its nearest existing ancestor when the target itself does
 * not exist yet (a file about to be written). Null when no ancestor resolves.
 * @param {string} target @param {(p: string) => string} realpathSync @param {typeof path.posix} pathMod
 * @returns {string | null}
 */
function realpathNearest(target, realpathSync, pathMod) {
  /** @type {string[]} */
  const rest = [];
  let cur = target;
  for (let i = 0; i < 256; i++) {
    try {
      return pathMod.join(realpathSync(cur), ...rest);
    } catch {
      const parent = pathMod.dirname(cur);
      if (parent === cur) return null;
      rest.unshift(pathMod.basename(cur));
      cur = parent;
    }
  }
  return null;
}

/**
 * Canonical form of an existing path: its real path, lower-cased on win32 where paths are
 * case-insensitive. Null when the path does not resolve.
 * @param {string} p @param {RealpathDeps} deps
 * @returns {string | null}
 */
function canonicalPath(p, deps) {
  try {
    const real = deps.realpathSync(p);
    return deps.platform === 'win32' ? real.toLowerCase() : real;
  } catch {
    return null;
  }
}

/**
 * True when `target`, after symlinks and junctions are resolved, is `root` or inside the real
 * `root`. Lexical checks alone let a link inside a granted folder point anywhere.
 * @param {string} root @param {string} target @param {RealpathDeps} deps
 * @returns {boolean}
 */
function realInside(root, target, deps) {
  const pathMod = deps.platform === 'win32' ? path.win32 : path.posix;
  const realRoot = canonicalPath(root, deps);
  const realTarget = realpathNearest(target, deps.realpathSync, pathMod);
  if (!realRoot || !realTarget) return false;
  const folded = deps.platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  return isInside(pathMod.resolve(realRoot), pathMod.resolve(folded), pathMod.sep);
}

/**
 * The app.asar.unpacked twin of a folder inside app.asar; other folders come back unchanged.
 * Worker scripts and icons are unpacked because Node cannot start them from inside an archive.
 * @param {string} dir
 * @returns {string}
 */
function asarUnpackedDir(dir) {
  return dir.replace(/app\.asar([\\/]|$)/, 'app.asar.unpacked$1');
}

/**
 * The access the page asks for when it opens a folder: 'readwrite' only when asked for by
 * name, 'read' otherwise (the ARENA2 folder is only read).
 * @param {unknown} value
 * @returns {'read' | 'readwrite'}
 */
function cleanAccess(value) {
  return value === 'readwrite' ? 'readwrite' : 'read';
}

/**
 * @typedef {{ path: string, write: boolean }} FolderGrant
 */

/**
 * Reads the stored list of chosen folders. Entries are { path, write } with an absolute path;
 * a bare path string (an older list) is read-only.
 * @param {unknown} parsed @param {(p: string) => boolean} isAbsolute
 * @returns {FolderGrant[]}
 */
function parseGrants(parsed, isAbsolute) {
  if (!Array.isArray(parsed)) return [];
  /** @type {FolderGrant[]} */
  const out = [];
  for (const entry of parsed) {
    if (typeof entry === 'string' && isAbsolute(entry)) {
      out.push({ path: entry, write: false });
    } else if (entry && typeof entry === 'object' && typeof entry.path === 'string' && isAbsolute(entry.path)) {
      out.push({ path: entry.path, write: entry.write === true });
    }
  }
  return out;
}

/**
 * Puts a chosen folder at the front of the list with the access it was chosen with now (a
 * folder chosen again for reading loses write access), keeping at most `max` folders.
 * @param {FolderGrant[]} grants @param {string} dir @param {'read' | 'readwrite'} access @param {number} max
 * @returns {FolderGrant[]}
 */
function addGrant(grants, dir, access, max) {
  return [{ path: dir, write: access === 'readwrite' }, ...grants.filter((g) => g.path !== dir)].slice(0, max);
}

/**
 * Where the built client is, given the folder main.cjs runs from: `client/` next to main.cjs
 * when it holds index.html (inside app.asar, whether the installed Astrolabe.exe or a plain
 * Electron runs it), otherwise the client package's build output in the repo. Does not use
 * app.isPackaged, which is false when a plain Electron is given an app.asar.
 * @param {string} mainDir @param {(file: string) => boolean} exists
 * @param {(...parts: string[]) => string} join @param {(...parts: string[]) => string} resolve
 * @returns {string}
 */
function clientDir(mainDir, exists, join, resolve) {
  const packed = join(mainDir, 'client');
  return exists(join(packed, 'proto.html')) || exists(join(packed, 'index.html'))
    ? packed
    : resolve(mainDir, '..', 'client', 'dist', 'app');
}

module.exports = {
  clientDir,
  cleanAccess,
  parseGrants,
  addGrant,
  cleanRelativePath,
  isInside,
  canonicalPath,
  realInside,
  asarUnpackedDir,
  APP_SCHEME,
  APP_ORIGIN,
  isLoopbackHost,
  isRequestAllowed,
  isPermissionAllowed,
  isAppPageUrl,
  parseDevUrl,
  startUrl,
  contentSecurityPolicy,
  resolveInside,
  mimeType,
  cleanTitle,
  cleanFilters,
  cleanFileName,
};
