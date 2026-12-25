// @ts-check
'use strict';

/**
 * Finds and inspects local game folders for supported runtime targets (Bunnyfall,
 * Daggerfall Unity, and Daggerfall Online) without recursive directory walks.
 */

const path = require('node:path');
const { realInside, isInside } = require('./policy.cjs');

const TARGET_ENV_KEYS = {
  bunnyfall: 'ASTROLABE_BUNNYFALL_DIR',
  dfu: 'ASTROLABE_DFU_DIR',
  dfo: 'ASTROLABE_DFO_DIR',
};

/** Built-in fork presets on a base runtime, each found through its own environment variable. Mirrors packages/targets/src/project/tamrielUnbound.ts. */
const FORK_PRESETS = {
  'tamriel-unbound': {
    id: 'tamriel-unbound',
    name: 'Tamriel Unbound',
    shortLabel: 'TU',
    baseRuntime: 'dfu',
    envKey: 'ASTROLABE_TAMRIEL_UNBOUND_DIR',
  },
};

/** Upper bounds for astrolabe-fork/1 worldMap overrides; keep equal to FORK_WORLD_MAP_LIMITS in packages/targets/src/project/forkWorldMap.ts. */
const WORLD_MAP_LIMITS = { maxDimension: 16384, maxRegionCount: 1024, maxRegionNameLength: 64 };

/** @param {unknown} v @param {number} max */
function isPositiveIntUpTo(v, max) {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= max;
}

/**
 * Validates optional worldMap overrides (width, height, regionCount, regionNames); unknown keys are dropped.
 * @param {unknown} raw
 * @returns {{ ok: true, worldMap: { width?: number, height?: number, regionCount?: number, regionNames?: string[] } } | { ok: false, error: string }}
 */
function validateWorldMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'worldMap must be an object' };
  const r = /** @type {Record<string, unknown>} */ (raw);
  /** @type {{ width?: number, height?: number, regionCount?: number, regionNames?: string[] }} */
  const out = {};
  for (const key of /** @type {const} */ (['width', 'height'])) {
    if (r[key] === undefined) continue;
    if (!isPositiveIntUpTo(r[key], WORLD_MAP_LIMITS.maxDimension)) {
      return { ok: false, error: `worldMap.${key} must be a positive integer <= ${WORLD_MAP_LIMITS.maxDimension}` };
    }
    out[key] = /** @type {number} */ (r[key]);
  }
  if (r.regionCount !== undefined) {
    if (!isPositiveIntUpTo(r.regionCount, WORLD_MAP_LIMITS.maxRegionCount)) {
      return { ok: false, error: `worldMap.regionCount must be a positive integer <= ${WORLD_MAP_LIMITS.maxRegionCount}` };
    }
    out.regionCount = /** @type {number} */ (r.regionCount);
  }
  if (r.regionNames !== undefined) {
    const names = r.regionNames;
    const limit = out.regionCount ?? WORLD_MAP_LIMITS.maxRegionCount;
    if (
      !Array.isArray(names) || names.length === 0 || names.length > limit ||
      !names.every((n) => typeof n === 'string' && n.trim() !== '' && n.trim().length <= WORLD_MAP_LIMITS.maxRegionNameLength)
    ) {
      return { ok: false, error: `worldMap.regionNames must be 1..${limit} non-empty strings of at most ${WORLD_MAP_LIMITS.maxRegionNameLength} characters` };
    }
    out.regionNames = names.map((n) => String(n).trim());
  }
  return { ok: true, worldMap: out };
}

/** Upper bounds for texture pack lists; manifest entries past these are rejected. */
const TEXTURE_PACK_LIMITS = { maxPacks: 64, maxDfmods: 64, maxIdLength: 64, maxLabelLength: 64 };
const TEXTURE_PACK_KINDS = new Set(['loose-dir', 'index-json', 'dfmod']);
const TEXTURE_PACK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Online texture packs a Bunnyfall checkout ships, checked at fixed relative paths (no directory walks).
 * Masked Roads is an optional addon and stays off until the user enables it.
 */
const BUNNYFALL_TEXTURE_PACKS = [
  { id: 'vanilla-enhanced-base', label: 'Vanilla Enhanced', path: 'public/art/vanilla-enhanced/base', indexPath: 'vendor/vanilla-enhanced/vanilla-enhanced.index.json', subDir: 'base', enabledByDefault: true, priority: 10 },
  { id: 'sands-of-the-alikr', label: "Sands of the Alik'r", path: 'public/art/sands-of-the-alikr', indexPath: 'vendor/sands-of-the-alikr/sands-of-the-alikr.index.json', subDir: '.', enabledByDefault: true, priority: 20 },
  { id: 'snowfall', label: 'Snowfall', path: 'public/art/snowfall', indexPath: 'vendor/snowfall/snowfall.index.json', subDir: '.', enabledByDefault: true, priority: 30 },
  { id: 'vanilla-enhanced-masked-roads', label: 'Vanilla Enhanced Masked Roads', path: 'public/art/vanilla-enhanced/masked-roads', indexPath: 'vendor/vanilla-enhanced/vanilla-enhanced.index.json', subDir: 'masked-roads', enabledByDefault: false, priority: 40 },
];

/** DFU-style StreamingAssets roots, player build layout first. */
const DFU_STREAMING_ROOTS = ['DaggerfallUnity_Data/StreamingAssets', 'StreamingAssets'];

/** @param {string} raw */
function slugifyPackId(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'pack';
}

/**
 * Lists *.dfmod files directly inside a fork-relative Mods folder (one readdir, never recursive).
 * @param {string} dir @param {string} relDir @param {(p: string, opts?: any) => any[]} readdirSync @param {string} [platform]
 * @returns {string[]}
 */
function listTopLevelDfmods(dir, relDir, readdirSync, platform) {
  const j = joinFor(dir, platform);
  let entries = [];
  try {
    entries = readdirSync(j(dir, ...relDir.split('/')), { withFileTypes: true });
  } catch {
    return [];
  }
  /** @type {string[]} */
  const names = [];
  for (const e of entries) {
    const name = typeof e === 'string' ? e : e && e.name;
    if (typeof name !== 'string' || !/\.dfmod$/i.test(name) || name.startsWith('.')) continue;
    if (typeof e !== 'string' && typeof e.isFile === 'function' && !e.isFile()) continue;
    names.push(name);
  }
  return names.sort((a, b) => a.localeCompare(b)).slice(0, TEXTURE_PACK_LIMITS.maxDfmods);
}

/**
 * Detects texture packs a known fork layout ships, by fixed relative paths and at most one top-level Mods listing.
 * @param {'bunnyfall' | 'dfu' | 'dfo'} targetId
 * @param {string} dir
 * @param {(p: string) => boolean} existsSync
 * @param {string} [platform]
 * @param {{ readdirSync?: (p: string, opts?: any) => any[], realpathSync?: (p: string) => string }} [extra]
 */
function detectForkTexturePacks(targetId, dir, existsSync, platform, extra = {}) {
  const j = joinFor(dir, platform);
  /** @param {string} rel */
  const has = (rel) => Boolean(existsSync(j(dir, ...rel.split('/'))));
  /** @param {string} rel */
  const safe = (rel) => resolveInsideFork(dir, rel, platform, extra.realpathSync) !== null;
  /** @type {any[]} */
  const packs = [];
  if (targetId === 'bunnyfall') {
    for (const p of BUNNYFALL_TEXTURE_PACKS) {
      if (!has(p.path) || !safe(p.path)) continue;
      const indexed = has(p.indexPath) && safe(p.indexPath);
      packs.push(indexed
        ? { ...p, kind: 'index-json', source: 'fork' }
        : { id: p.id, label: p.label, kind: 'loose-dir', path: p.path, enabledByDefault: p.enabledByDefault, priority: p.priority, source: 'fork' });
    }
    return packs;
  }
  if (targetId !== 'dfu') return packs;
  for (const root of DFU_STREAMING_ROOTS) {
    const rel = `${root}/Textures`;
    if (has(rel) && safe(rel)) {
      packs.push({ id: 'streaming-textures', label: 'StreamingAssets Textures', kind: 'loose-dir', path: rel, enabledByDefault: true, priority: 100, source: 'fork' });
      break;
    }
  }
  if (typeof extra.readdirSync === 'function') {
    for (const root of DFU_STREAMING_ROOTS) {
      const modsRel = `${root}/Mods`;
      if (!has(modsRel)) continue;
      const usedIds = new Set();
      listTopLevelDfmods(dir, modsRel, extra.readdirSync, platform).forEach((name, i) => {
        const rel = `${modsRel}/${name}`;
        if (!safe(rel)) return;
        const label = name.replace(/\.dfmod$/i, '');
        const base = `dfmod-${slugifyPackId(label)}`;
        let id = base;
        for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
        usedIds.add(id);
        packs.push({ id, label, kind: 'dfmod', path: rel, enabledByDefault: false, priority: 10 + i, source: 'fork' });
      });
      break;
    }
  }
  return packs;
}

/**
 * Validates astrolabe-fork/1 texturePacks entries. Bad entries are dropped with a message; the manifest stays valid.
 * @param {string} dir
 * @param {unknown} raw
 * @param {{ existsSync: (p: string) => boolean, platform?: string, realpathSync?: (p: string) => string }} opts
 * @returns {{ packs: any[], errors: string[] }}
 */
function validateManifestTexturePacks(dir, raw, opts) {
  /** @type {any[]} */
  const packs = [];
  /** @type {string[]} */
  const errors = [];
  if (raw === undefined) return { packs, errors };
  if (!Array.isArray(raw)) return { packs, errors: ['texturePacks must be an array'] };
  const platform = opts.platform ?? process.platform;
  const j = joinFor(dir, platform);
  const seen = new Set();
  raw.slice(0, TEXTURE_PACK_LIMITS.maxPacks).forEach((entry, i) => {
    const at = `texturePacks[${i}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return errors.push(`${at} must be an object`);
    const e = /** @type {Record<string, unknown>} */ (entry);
    const id = typeof e.id === 'string' ? e.id.trim() : '';
    if (!id || id.length > TEXTURE_PACK_LIMITS.maxIdLength || !TEXTURE_PACK_ID_RE.test(id)) return errors.push(`${at}.id must be 1..${TEXTURE_PACK_LIMITS.maxIdLength} letters, digits, '.', '_', or '-'`);
    if (seen.has(id.toLowerCase())) return errors.push(`${at}.id '${id}' is a duplicate`);
    if (typeof e.kind !== 'string' || !TEXTURE_PACK_KINDS.has(e.kind)) return errors.push(`${at}.kind must be 'loose-dir', 'index-json', or 'dfmod'`);
    if (e.source !== undefined && e.source !== 'fork') return errors.push(`${at}.source must be 'fork' in a manifest`);
    const packPath = resolveInsideFork(dir, e.path, platform, opts.realpathSync);
    if (!packPath) return errors.push(`${at}.path escapes the fork folder or is invalid`);
    if (e.kind === 'dfmod' && !/\.dfmod$/i.test(packPath)) return errors.push(`${at}.path must name a .dfmod file`);
    if (!opts.existsSync(j(dir, ...packPath.split('/')))) return errors.push(`${at}.path '${packPath}' does not exist`);
    /** @type {Record<string, unknown>} */
    const out = { id, label: '', kind: e.kind, path: packPath, source: 'fork' };
    if (e.kind === 'index-json' || e.indexPath !== undefined) {
      const indexPath = resolveInsideFork(dir, e.indexPath, platform, opts.realpathSync);
      if (!indexPath) return errors.push(`${at}.indexPath escapes the fork folder or is invalid`);
      if (!opts.existsSync(j(dir, ...indexPath.split('/')))) return errors.push(`${at}.indexPath '${indexPath}' does not exist`);
      out.indexPath = indexPath;
    }
    if (e.subDir !== undefined) {
      const subDir = e.subDir === '.' ? '.' : resolveInsideFork(dir, e.subDir, platform);
      if (!subDir) return errors.push(`${at}.subDir escapes the fork folder or is invalid`);
      out.subDir = subDir;
    }
    const label = typeof e.label === 'string' && e.label.trim() ? e.label.trim().slice(0, TEXTURE_PACK_LIMITS.maxLabelLength) : id;
    out.label = label;
    if (e.enabledByDefault !== undefined && typeof e.enabledByDefault !== 'boolean') return errors.push(`${at}.enabledByDefault must be a boolean`);
    if (e.priority !== undefined && (typeof e.priority !== 'number' || !Number.isFinite(e.priority))) return errors.push(`${at}.priority must be a finite number`);
    out.enabledByDefault = e.enabledByDefault ?? true;
    out.priority = typeof e.priority === 'number' ? e.priority : (i + 1) * 10;
    seen.add(id.toLowerCase());
    packs.push(out);
  });
  if (raw.length > TEXTURE_PACK_LIMITS.maxPacks) errors.push(`texturePacks lists more than ${TEXTURE_PACK_LIMITS.maxPacks} entries; the rest were ignored`);
  return { packs, errors };
}

/** Manifest packs first, then detected packs whose id the manifest does not reuse. @param {any[]} primary @param {any[]} extra */
function mergeTexturePacks(primary, extra) {
  const ids = new Set(primary.map((p) => String(p.id).toLowerCase()));
  return [...primary, ...extra.filter((p) => !ids.has(String(p.id).toLowerCase()))];
}

/** @param {string} dir @param {string} [platform] */
function joinFor(dir, platform) {
  const isWin = platform ? platform === 'win32' : /^[A-Za-z]:[\\/]/.test(dir) || dir.includes('\\');
  return isWin ? path.win32.join : path.posix.join;
}

/** @param {string} dir @param {string} [platform] */
function resolveFor(dir, platform) {
  const isWin = platform ? platform === 'win32' : /^[A-Za-z]:[\\/]/.test(dir) || dir.includes('\\');
  return isWin ? path.win32.resolve : path.posix.resolve;
}

const TARGET_FOLDER_NAMES = {
  bunnyfall: 'Bunnyfall',
  dfo: 'DaggerfallOnline',
  dfu: 'DaggerfallUnity',
};
const SECONDARY_DRIVE_GAMES = ['C:', 'D:', 'E:', 'F:'];
const MAX_CONTAINER_CHILDREN = 64;
const SKIP_CONTAINER_DIRS = new Set(['node_modules', 'tmp', 'worktrees']);

/**
 * Generic per-user install locations. Machine-specific folders come from the ASTROLABE_*_DIR
 * environment variables or a folder the user chose, never from built-in personal paths.
 * @param {'bunnyfall' | 'dfu' | 'dfo'} targetId
 * @param {string} platform
 * @param {string} homeDir
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
function candidateForkPaths(targetId, platform, homeDir, env = {}) {
  if (!homeDir) return [];
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  const folder = TARGET_FOLDER_NAMES[targetId];
  /** @type {string[]} */
  const out = [join(homeDir, 'Games', folder), join(homeDir, folder)];
  if (platform === 'win32' && typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim() !== '') {
    const localApp = env.LOCALAPPDATA.trim();
    out.push(join(localApp, 'Programs', folder), join(localApp, folder));
  }
  return out;
}

/**
 * Generic Games/<Folder> roots on standard Windows drives.
 * @param {'bunnyfall' | 'dfu' | 'dfo'} targetId
 * @param {string} platform
 * @returns {string[]}
 */
function standardDriveForkPaths(targetId, platform) {
  if (platform !== 'win32') return [];
  const folder = TARGET_FOLDER_NAMES[targetId];
  return SECONDARY_DRIVE_GAMES.map((drive) => path.win32.join(`${drive}\\`, 'Games', folder));
}

/** @param {any} profile */
function bunnyfallScore(profile) {
  return (
    (profile.hasTerrainGen ? 8 : 0) +
    (profile.hasErosion ? 4 : 0) +
    (profile.hasRivers ? 2 : 0) +
    (Array.isArray(profile.texturePacks) && profile.texturePacks.length > 0 ? 1 : 0)
  );
}

/**
 * Resolves a Bunnyfall candidate directly or from one level inside a wrapper folder.
 * @param {string} dir
 * @param {(p: string) => boolean} existsSync
 * @param {string} platform
 * @param {{ readdirSync?: (p: string, opts?: any) => any[], realpathSync?: (p: string) => string }} [extra]
 */
function resolveBunnyfallCandidate(dir, existsSync, platform, extra = {}) {
  const direct = inspectForkDir('bunnyfall', dir, existsSync, platform, extra);
  if (direct.valid) return { dir, profile: direct };
  if (typeof extra.readdirSync !== 'function' || !existsSync(dir)) return null;
  const j = joinFor(dir, platform);
  let entries = [];
  try {
    entries = extra.readdirSync(dir, { withFileTypes: true }).slice(0, MAX_SCANNED_ENTRIES);
  } catch {
    return null;
  }
  const names = [];
  for (const e of entries) {
    const name = typeof e === 'string' ? e : e && e.name;
    if (typeof name !== 'string' || !name || name.startsWith('.')) continue;
    if (SKIP_CONTAINER_DIRS.has(name.toLowerCase())) continue;
    if (typeof e !== 'string' && typeof e.isDirectory === 'function' && !e.isDirectory()) continue;
    names.push(name);
  }
  names.sort((a, b) => a.localeCompare(b));
  /** @type {{ dir: string, name: string, profile: any, score: number, named: boolean } | null} */
  let best = null;
  for (const name of names.slice(0, MAX_CONTAINER_CHILDREN)) {
    const childDir = j(dir, name);
    if (extra.realpathSync && !realInside(dir, childDir, { realpathSync: extra.realpathSync, platform })) continue;
    const prof = inspectForkDir('bunnyfall', childDir, existsSync, platform, extra);
    if (!prof.valid) continue;
    const cand = {
      dir: childDir,
      name,
      profile: prof,
      score: bunnyfallScore(prof),
      named: name.toLowerCase().includes('bunnyfall'),
    };
    if (
      !best ||
      cand.score > best.score ||
      (cand.score === best.score && cand.named && !best.named) ||
      (cand.score === best.score && cand.named === best.named && cand.name.localeCompare(best.name) < 0)
    ) {
      best = cand;
    }
  }
  return best ? { dir: best.dir, profile: best.profile } : null;
}

/** @param {string} p @param {string} platform */
function isFsRoot(p, platform) {
  const api = platform === 'win32' ? path.win32 : path.posix;
  const resolved = api.resolve(p);
  return api.dirname(resolved) === resolved;
}

/**
 * Inspects a candidate game directory for live-ground and texture overrides with strict per-fork markers.
 * @param {'bunnyfall' | 'dfu' | 'dfo'} targetId
 * @param {string} dir
 * @param {(p: string) => boolean} existsSync
 * @param {string} [platform]
 * @param {{ readdirSync?: (p: string, opts?: any) => any[], realpathSync?: (p: string) => string }} [extra]
 */
function inspectForkDir(targetId, dir, existsSync, platform, extra = {}) {
  const empty = {
    valid: false,
    targetId,
    hasErosion: false,
    hasRivers: false,
    hasLandforms: false,
    hasTerrainGen: false,
    hasTextures: false,
    erosionRelDir: null,
    riversRelPath: null,
    texturesRelDir: null,
    texturePacks: /** @type {any[]} */ ([]),
    summary: 'Not linked',
  };
  if (typeof dir !== 'string' || dir.trim() === '') return empty;
  const j = joinFor(dir, platform);
  /** @param {...string} parts */
  const has = (...parts) => Boolean(existsSync(j(dir, ...parts)));

  const hasDfoSignature =
    has('src', 'world', 'terrain', 'terrainGen.js') ||
    has('WORLD_2.0.md') ||
    has('src', 'world', 'tamrielRoads.js');

  if (targetId === 'bunnyfall') {
    if (hasDfoSignature) {
      return { ...empty, summary: 'Folder looks like DFO, not Bunnyfall' };
    }
    const erosionRelDir =
      has('public', 'erosion', 'horizon.bin') || has('public', 'erosion', '10_18.bin')
        ? 'public/erosion'
        : has('erosion', 'horizon.bin') || has('erosion', '10_18.bin')
          ? 'erosion'
          : null;
    const riversRelPath = has('public', 'rivers', 'rivers.bin')
      ? 'public/rivers/rivers.bin'
      : has('rivers', 'rivers.bin')
        ? 'rivers/rivers.bin'
        : null;
    const hasErosion = Boolean(erosionRelDir);
    const hasRivers = Boolean(riversRelPath);
    const hasTerrainGen = has('src', 'world', 'terrainGen.js') && has('src', 'formats', 'woodsFile.js');
    const hasLandforms = hasTerrainGen || has('src', 'world', 'terrainGen.js');
    const hasBfArt = has('public', 'art', 'bunnyfall-engine');
    const texturePacks = detectForkTexturePacks('bunnyfall', dir, existsSync, platform, extra);
    const valid = hasErosion || hasRivers || hasTerrainGen || hasBfArt || texturePacks.length > 0;
    const parts = [];
    if (hasTerrainGen) parts.push('Live TerrainGen');
    if (hasErosion) parts.push('Erosion');
    if (hasRivers) parts.push('Rivers');
    if (!hasTerrainGen && hasLandforms) parts.push('Landforms');
    if (texturePacks.length > 0) parts.push(`${texturePacks.length} Texture Packs`);
    return {
      valid,
      targetId,
      hasErosion,
      hasRivers,
      hasLandforms: hasLandforms || hasErosion || hasRivers,
      hasTerrainGen,
      hasTextures: texturePacks.length > 0,
      erosionRelDir,
      riversRelPath,
      texturesRelDir: null,
      texturePacks,
      summary: valid ? parts.join(' + ') : 'Unrecognized Bunnyfall folder',
    };
  }

  if (targetId === 'dfo') {
    const hasTerrainGen = has('src', 'world', 'terrain', 'terrainGen.js') && has('src', 'formats', 'woodsFile.js');
    const hasLandforms = hasTerrainGen || hasDfoSignature;
    const erosionRelDir =
      has('public', 'erosion', 'horizon.bin') || has('public', 'erosion', '10_18.bin')
        ? 'public/erosion'
        : has('erosion', 'horizon.bin') || has('erosion', '10_18.bin')
          ? 'erosion'
          : null;
    const riversRelPath = has('public', 'rivers', 'rivers.bin')
      ? 'public/rivers/rivers.bin'
      : has('rivers', 'rivers.bin')
        ? 'rivers/rivers.bin'
        : null;
    const hasErosion = Boolean(erosionRelDir);
    const hasRivers = Boolean(riversRelPath);
    const hasArt = has('public', 'art');
    const valid = hasDfoSignature;
    const parts = [];
    if (hasTerrainGen) parts.push('Live TerrainGen');
    else if (hasLandforms) parts.push('Landforms');
    if (hasErosion) parts.push('Erosion');
    if (hasRivers) parts.push('Rivers');
    if (hasArt) parts.push('Art');
    return {
      valid,
      targetId,
      hasErosion,
      hasRivers,
      hasLandforms,
      hasTerrainGen,
      hasTextures: false,
      erosionRelDir,
      riversRelPath,
      texturesRelDir: null,
      texturePacks: [],
      summary: valid ? parts.join(' + ') : 'Unrecognized DFO folder',
    };
  }

  const texturesRelDir = has('DaggerfallUnity_Data', 'StreamingAssets', 'Textures')
    ? 'DaggerfallUnity_Data/StreamingAssets/Textures'
    : has('StreamingAssets', 'Textures')
      ? 'StreamingAssets/Textures'
      : null;
  const hasStreaming = has('DaggerfallUnity_Data', 'StreamingAssets');
  const hasExe = has('DaggerfallUnity.exe');
  const texturePacks = hasStreaming || hasExe || texturesRelDir || has('StreamingAssets')
    ? detectForkTexturePacks('dfu', dir, existsSync, platform, extra)
    : [];
  const hasTextures = Boolean(texturesRelDir) || texturePacks.length > 0;
  const valid = hasTextures || hasStreaming || hasExe;
  const parts = ['Classic Sampler'];
  if (texturesRelDir) parts.push('Textures');
  const dfmodCount = texturePacks.filter((p) => p.kind === 'dfmod').length;
  if (dfmodCount > 0) parts.push(`${dfmodCount} .dfmod`);
  return {
    valid,
    targetId,
    hasErosion: false,
    hasRivers: false,
    hasLandforms: false,
    hasTerrainGen: false,
    hasTextures,
    erosionRelDir: null,
    riversRelPath: null,
    texturesRelDir,
    texturePacks,
    summary: valid ? parts.join(' + ') : 'Unrecognized DFU folder',
  };
}

/**
 * Finds the first valid local install folder and capability profile for a fork target.
 * @param {'bunnyfall' | 'dfu' | 'dfo'} targetId
 * @param {{ env?: Record<string, string | undefined>, homeDir?: string, platform?: string, existsSync: (p: string) => boolean, readdirSync?: (p: string, opts?: any) => any[], realpathSync?: (p: string) => string, savedDir?: string | null, hintDirs?: readonly string[] }} options
 */
function detectLocalFork(targetId, options) {
  const env = options.env ?? {};
  if (env.ASTROLABE_DISABLE_AUTODETECT === '1') return null;
  const platform = options.platform ?? process.platform;
  const { existsSync } = options;
  const extra = { readdirSync: options.readdirSync, realpathSync: options.realpathSync };
  const api = platform === 'win32' ? path.win32 : path.posix;
  const folder = TARGET_FOLDER_NAMES[targetId];
  /** @type {string[]} */
  const candidates = [];
  const seen = new Set();
  /** @param {string | null | undefined} raw */
  const add = (raw) => {
    if (typeof raw !== 'string' || raw.trim() === '') return;
    const resolved = resolveFor('', platform)(raw.trim());
    const key = platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(resolved);
  };
  add(options.savedDir);
  const envKey = TARGET_ENV_KEYS[targetId];
  if (envKey) add(env[envKey]);
  for (const p of candidateForkPaths(targetId, platform, options.homeDir ?? '', env)) add(p);
  for (const p of standardDriveForkPaths(targetId, platform)) add(p);
  for (const rawHint of options.hintDirs ?? []) {
    if (typeof rawHint !== 'string' || rawHint.trim() === '') continue;
    const hint = rawHint.trim();
    if (api.basename(hint).toLowerCase() === folder.toLowerCase()) add(hint);
    add(api.join(hint, folder));
  }
  const resFn = resolveFor('', platform);
  for (const dir of candidates) {
    if (targetId === 'bunnyfall') {
      const hit = resolveBunnyfallCandidate(dir, existsSync, platform, extra);
      if (hit) return { dir: resFn(hit.dir), profile: hit.profile };
      continue;
    }
    const profile = inspectForkDir(targetId, dir, existsSync, platform, extra);
    if (profile.valid) {
      return { dir: resFn(dir), profile };
    }
  }
  return null;
}

/** @param {unknown} raw */
function slugifyForkId(raw) {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s || 'custom-fork';
}

/**
 * Safe relative path inside forkRoot; with realpathSync, links leaving the real root fail.
 * @param {string} forkRoot
 * @param {unknown} relPath
 * @param {string} [platform]
 * @param {(p: string) => string} [realpathSync]
 * @returns {string | null}
 */
function resolveInsideFork(forkRoot, relPath, platform, realpathSync) {
  if (typeof relPath !== 'string' || relPath.trim() === '') return null;
  const raw = relPath.trim();
  if (path.posix.isAbsolute(raw) || path.win32.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.startsWith('\\\\')) {
    return null;
  }
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((p) => p === '..' || p === '.')) return null;
  const res = resolveFor(forkRoot, platform);
  const rootAbs = res(forkRoot);
  const joined = res(rootAbs, ...parts);
  const sep = platform === 'win32' || /^[A-Za-z]:[\\/]/.test(rootAbs) ? '\\' : '/';
  if (!isInside(rootAbs, joined, sep)) return null;
  if (realpathSync && !realInside(rootAbs, joined, { realpathSync, platform: platform ?? process.platform })) return null;
  return parts.join('/');
}

/** True for an executable named by a path ('./bin/hook', 'tools\\hook.exe'); bare PATH names such as 'python' are false. @param {string} exe */
function isForkRelativeExe(exe) {
  return exe.includes('/') || exe.includes('\\');
}

const MAX_COMMAND_ARG = 512;

/**
 * Parses and validates an optional astrolabe-fork.json manifest inside a fork directory.
 * Returns null if the manifest file does not exist.
 * @param {string} dir
 * @param {{ existsSync: (p: string) => boolean, readFileSync: (p: string, enc: 'utf8') => string, platform?: string, realpathSync?: (p: string) => string }} opts
 */
function readForkManifest(dir, opts) {
  const platform = opts.platform ?? process.platform;
  const j = joinFor(dir, platform);
  const manifestPath = j(dir, 'astrolabe-fork.json');
  if (!opts.existsSync(manifestPath)) return null;

  let parsed;
  try {
    parsed = JSON.parse(opts.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    return { valid: false, error: `Invalid astrolabe-fork.json: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'astrolabe-fork.json must be a JSON object' };
  }
  if (parsed.schema !== 'astrolabe-fork/1') {
    return { valid: false, error: "astrolabe-fork.json schema must be 'astrolabe-fork/1'" };
  }
  if (typeof parsed.name !== 'string' || parsed.name.trim() === '') {
    return { valid: false, error: 'astrolabe-fork.json requires a non-empty name' };
  }
  const baseRuntime = parsed.baseRuntime;
  if (baseRuntime !== 'dfu' && baseRuntime !== 'dfo' && baseRuntime !== 'bunnyfall') {
    return { valid: false, error: "astrolabe-fork.json baseRuntime must be 'dfu', 'dfo', or 'bunnyfall'" };
  }

  const name = parsed.name.trim().slice(0, 48);
  const shortLabel =
    typeof parsed.shortLabel === 'string' && parsed.shortLabel.trim() !== ''
      ? parsed.shortLabel.trim().slice(0, 20)
      : name.slice(0, 20);
  const id = slugifyForkId(typeof parsed.id === 'string' && parsed.id.trim() !== '' ? parsed.id : shortLabel);

  /** @type {Record<string, unknown>} */
  const hooks = {};
  const rawHooks = parsed.hooks && typeof parsed.hooks === 'object' && !Array.isArray(parsed.hooks) ? parsed.hooks : {};
  for (const field of ['terrainAdapter', 'compilerAdapter', 'texturesDir', 'erosionDir', 'riversFile', 'exportSubdir']) {
    if (rawHooks[field] === undefined) continue;
    const safe = resolveInsideFork(dir, rawHooks[field], platform, opts.realpathSync);
    if (!safe) {
      return { valid: false, error: `Manifest hooks.${field} escapes or is invalid` };
    }
    hooks[field] = safe;
  }

  for (const cmdField of ['terrainCommand', 'compilerCommand']) {
    if (rawHooks[cmdField] === undefined) continue;
    const arr = rawHooks[cmdField];
    if (!Array.isArray(arr) || arr.length === 0 || arr.length > 16 || !arr.every((s) => typeof s === 'string' && s.trim() !== '')) {
      return { valid: false, error: `Manifest hooks.${cmdField} must be 1..16 non-empty strings` };
    }
    if (arr.some((s) => s.length > MAX_COMMAND_ARG || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s))) {
      return { valid: false, error: `Manifest hooks.${cmdField} arguments cannot contain line breaks or control characters, or exceed ${MAX_COMMAND_ARG} characters` };
    }
    const exe = arr[0].trim();
    if (exe === '$NODE') {
      hooks[cmdField] = [...arr];
      continue;
    }
    if (!isForkRelativeExe(exe)) {
      return { valid: false, error: `Manifest hooks.${cmdField}[0] must be $NODE or a fork-relative executable, not the PATH command '${exe}'` };
    }
    const safeExe = resolveInsideFork(dir, exe, platform, opts.realpathSync);
    if (!safeExe) {
      return { valid: false, error: `Manifest hooks.${cmdField}[0] escapes fork folder` };
    }
    hooks[cmdField] = [`./${safeExe}`, ...arr.slice(1)];
  }

  /** @type {{ worldMap?: { width?: number, height?: number, regionCount?: number, regionNames?: string[] }, texturePackErrors?: string[] }} */
  const extras = {};
  if (parsed.worldMap !== undefined) {
    const wm = validateWorldMap(parsed.worldMap);
    if (!wm.ok) return { valid: false, error: `astrolabe-fork.json ${wm.error}` };
    extras.worldMap = wm.worldMap;
  }

  // texturePacks may sit in hooks (ForkHooksSpec) or at the top level; bad entries are dropped, not fatal.
  const packLists = [rawHooks.texturePacks, parsed.texturePacks].filter((v) => v !== undefined);
  if (packLists.length > 0) {
    const combined = packLists.every(Array.isArray) ? packLists.flat() : packLists.find((v) => !Array.isArray(v));
    const tp = validateManifestTexturePacks(dir, combined, { existsSync: opts.existsSync, platform, realpathSync: opts.realpathSync });
    if (tp.packs.length > 0) hooks.texturePacks = tp.packs;
    if (tp.errors.length > 0) extras.texturePackErrors = tp.errors;
  }

  return {
    valid: true,
    manifest: {
      schema: 'astrolabe-fork/1',
      id,
      name,
      shortLabel,
      baseRuntime,
      hooks,
      ...extras,
    },
  };
}

/**
 * Inspects any granted fork directory via astrolabe-fork.json manifest, built-in signatures, or generic assets.
 * @param {string} dir
 * @param {{ existsSync: (p: string) => boolean, readFileSync?: (p: string, enc: 'utf8') => string, readdirSync?: (p: string, opts?: any) => any[], platform?: string, realpathSync?: (p: string) => string }} opts
 */
function inspectAnyForkDir(dir, opts) {
  const platform = opts.platform ?? process.platform;
  const { existsSync, readFileSync } = opts;
  const extra = { readdirSync: opts.readdirSync, realpathSync: opts.realpathSync };
  if (typeof dir !== 'string' || dir.trim() === '') {
    return { valid: false, error: 'Empty folder path' };
  }
  const j = joinFor(dir, platform);
  /** @param {...string} parts */
  const has = (...parts) => Boolean(existsSync(j(dir, ...parts)));

  if (typeof readFileSync === 'function') {
    const mRes = readForkManifest(dir, { existsSync, readFileSync, platform, realpathSync: opts.realpathSync });
    if (mRes) {
      if (!mRes.valid || !mRes.manifest) return { valid: false, error: mRes.error || 'Invalid manifest' };
      const m = mRes.manifest;
      const baseProf = inspectForkDir(m.baseRuntime, dir, existsSync, platform, extra);
      const hasTerrainHook = Boolean(m.hooks.terrainAdapter || m.hooks.terrainCommand);
      const hasCompilerHook = Boolean(m.hooks.compilerAdapter || m.hooks.compilerCommand);
      const erosionRelDir = m.hooks.erosionDir || baseProf.erosionRelDir;
      const riversRelPath = m.hooks.riversFile || baseProf.riversRelPath;
      const texturesRelDir = m.hooks.texturesDir || baseProf.texturesRelDir;
      const hasErosion = Boolean(erosionRelDir && has(...String(erosionRelDir).split('/')));
      const hasRivers = Boolean(riversRelPath && has(...String(riversRelPath).split('/')));
      let texturePacks = mergeTexturePacks(Array.isArray(m.hooks.texturePacks) ? m.hooks.texturePacks : [], baseProf.texturePacks);
      const hasLooseTextures = Boolean(texturesRelDir && has(...String(texturesRelDir).split('/')));
      const own = String(m.hooks.texturesDir ?? '');
      if (own && hasLooseTextures && !texturePacks.some((p) => p.kind !== 'dfmod' && p.path.toLowerCase() === own.toLowerCase())) {
        // Listed first so it wins a priority tie with the stock folders.
        texturePacks = mergeTexturePacks([{ id: 'fork-textures', label: 'Fork Textures', kind: 'loose-dir', path: own, enabledByDefault: true, priority: 100, source: 'fork' }], texturePacks);
      }
      const hasTextures = hasLooseTextures || texturePacks.length > 0;
      const hasTerrainGen = hasTerrainHook || baseProf.hasTerrainGen;

      const parts = ['Manifest'];
      if (m.hooks.terrainAdapter) parts.push('JS Terrain Hook');
      else if (m.hooks.terrainCommand) parts.push('CLI Terrain Hook');
      else if (baseProf.hasTerrainGen) parts.push('Live TerrainGen');
      if (m.hooks.compilerAdapter) parts.push('JS Compiler Hook');
      else if (m.hooks.compilerCommand) parts.push('CLI Compiler Hook');
      if (hasErosion) parts.push('Erosion');
      if (hasRivers) parts.push('Rivers');
      if (hasTextures) parts.push(texturePacks.length > 0 ? `${texturePacks.length} Texture Packs` : 'Textures');

      return {
        valid: true,
        source: 'manifest',
        id: m.id,
        name: m.name,
        shortLabel: m.shortLabel,
        baseRuntime: m.baseRuntime,
        hooks: m.hooks,
        ...(m.worldMap ? { worldMap: m.worldMap } : {}),
        texturePacks,
        ...(m.texturePackErrors ? { texturePackErrors: m.texturePackErrors } : {}),
        hasCompilerHook,
        profile: {
          targetId: m.id,
          valid: true,
          hasErosion,
          hasRivers,
          hasLandforms: hasTerrainGen || hasErosion || hasRivers,
          hasTerrainGen,
          hasTextures,
          erosionRelDir: hasErosion ? erosionRelDir : null,
          riversRelPath: hasRivers ? riversRelPath : null,
          texturesRelDir: hasLooseTextures ? texturesRelDir : null,
          texturePacks,
          summary: parts.join(' · '),
        },
      };
    }
  }

  const dfoProf = inspectForkDir('dfo', dir, existsSync, platform, extra);
  if (dfoProf.valid) {
    return {
      valid: true,
      source: 'detected',
      id: 'dfo',
      name: 'Daggerfall Online',
      shortLabel: 'DFO',
      baseRuntime: 'dfo',
      hooks: {},
      texturePacks: dfoProf.texturePacks,
      hasCompilerHook: false,
      profile: dfoProf,
    };
  }

  const bfProf = inspectForkDir('bunnyfall', dir, existsSync, platform, extra);
  if (bfProf.valid) {
    return {
      valid: true,
      source: 'detected',
      id: 'bunnyfall',
      name: 'Bunnyfall',
      shortLabel: 'Bunnyfall',
      baseRuntime: 'bunnyfall',
      hooks: {},
      texturePacks: bfProf.texturePacks,
      hasCompilerHook: false,
      profile: bfProf,
    };
  }

  const dfuProf = inspectForkDir('dfu', dir, existsSync, platform, extra);
  if (dfuProf.valid) {
    return {
      valid: true,
      source: 'detected',
      id: 'dfu',
      name: 'Daggerfall Unity',
      shortLabel: 'DFU',
      baseRuntime: 'dfu',
      hooks: {},
      texturePacks: dfuProf.texturePacks,
      hasCompilerHook: false,
      profile: dfuProf,
    };
  }

  const baseName = path.basename(dir.replace(/[\\/]+$/, '')) || 'Custom Fork';
  const id = slugifyForkId(baseName);
  const erosionRelDir =
    has('public', 'erosion', 'horizon.bin') || has('public', 'erosion', '10_18.bin')
      ? 'public/erosion'
      : has('erosion', 'horizon.bin') || has('erosion', '10_18.bin')
        ? 'erosion'
        : null;
  const riversRelPath = has('public', 'rivers', 'rivers.bin')
    ? 'public/rivers/rivers.bin'
    : has('rivers', 'rivers.bin')
      ? 'rivers/rivers.bin'
      : null;
  const texturesRelDir = has('Textures')
    ? 'Textures'
    : has('StreamingAssets', 'Textures')
      ? 'StreamingAssets/Textures'
      : null;
  const hasErosion = Boolean(erosionRelDir);
  const hasRivers = Boolean(riversRelPath);
  const hasTextures = Boolean(texturesRelDir);
  const hooks = {
    ...(erosionRelDir ? { erosionDir: erosionRelDir } : {}),
    ...(riversRelPath ? { riversFile: riversRelPath } : {}),
    ...(texturesRelDir ? { texturesDir: texturesRelDir } : {}),
  };
  const texturePacks = texturesRelDir && resolveInsideFork(dir, texturesRelDir, platform, opts.realpathSync)
    ? [{ id: 'fork-textures', label: 'Fork Textures', kind: 'loose-dir', path: texturesRelDir, enabledByDefault: true, priority: 100, source: 'fork' }]
    : [];
  const parts = ['DFU Base'];
  if (hasErosion) parts.push('Erosion');
  if (hasRivers) parts.push('Rivers');
  if (hasTextures) parts.push('Textures');

  return {
    valid: true,
    source: 'custom',
    id,
    name: baseName.slice(0, 48),
    shortLabel: baseName.slice(0, 18),
    baseRuntime: 'dfu',
    hooks,
    texturePacks,
    hasCompilerHook: false,
    profile: {
      targetId: id,
      valid: true,
      hasErosion,
      hasRivers,
      hasLandforms: hasErosion || hasRivers,
      hasTerrainGen: false,
      hasTextures,
      erosionRelDir,
      riversRelPath,
      texturesRelDir,
      texturePacks,
      summary: parts.join(' · '),
    },
  };
}

/**
 * A granted folder that discovery matched to a built-in preset without a manifest keeps the preset identity.
 * @param {any} inspection @param {{ id?: string, source?: string } | undefined} discovered
 */
function applyDiscoveredIdentity(inspection, discovered) {
  const preset = discovered && discovered.source === 'detected' ? Object.values(FORK_PRESETS).find((p) => p.id === discovered.id) : undefined;
  if (!preset || !inspection || !inspection.valid || inspection.source === 'manifest') return inspection;
  return {
    ...inspection,
    id: preset.id,
    name: preset.name,
    shortLabel: preset.shortLabel,
    baseRuntime: preset.baseRuntime,
    profile: inspection.profile ? { ...inspection.profile, targetId: preset.id } : inspection.profile,
  };
}

const MAX_SCANNED_ENTRIES = 5000;
const MAX_SCANNED_FORKS = 32;

/**
 * Discovers additional unadded forks on disk (Bunnyfall and nearby manifest folders) read-only.
 * @param {{ env?: Record<string, string | undefined>, homeDir?: string, platform?: string, existsSync: (p: string) => boolean, readFileSync?: (p: string, enc: 'utf8') => string, readdirSync?: (p: string, opts?: any) => any[], realpathSync?: (p: string) => string, savedDirs?: Record<string, string | null | undefined>, hintDirs?: readonly string[] }} options
 */
function discoverNearbyForks(options) {
  const env = options.env ?? {};
  if (env.ASTROLABE_DISABLE_AUTODETECT === '1') return [];
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? '';
  const { existsSync, readFileSync, readdirSync, realpathSync } = options;
  const extra = { readdirSync, realpathSync };
  const resFn = resolveFor('', platform);
  const j = joinFor('', platform);
  const seen = new Set();
  const seenRoot = new Set();
  /** @type {Array<{ id: string, name: string, shortLabel: string, baseRuntime: string, dir: string, folderName: string, source: string, summary: string, hasTerrainHook: boolean, hasCompilerHook: boolean, worldMap?: { width?: number, height?: number, regionCount?: number, regionNames?: string[] } }>} */
  const out = [];

  /** @param {string} rawDir */
  const seenKey = (rawDir) => (platform === 'win32' ? rawDir.toLowerCase() : rawDir);

  /** @param {string} rawDir @param {boolean} requireManifestOrBunnyfall @param {boolean} [unwrapBunnyfall] */
  const pushDir = (rawDir, requireManifestOrBunnyfall, unwrapBunnyfall = false) => {
    const dir = resFn(rawDir);
    const key = seenKey(dir);
    if (seen.has(key)) return;
    seen.add(key);
    if (requireManifestOrBunnyfall && typeof readFileSync === 'function') {
      const m = readForkManifest(dir, { existsSync, readFileSync, platform, realpathSync });
      if (m && m.valid) {
        const insp = inspectAnyForkDir(dir, { existsSync, readFileSync, platform, readdirSync, realpathSync });
        if (insp.valid && insp.profile) {
          out.push({
            id: String(insp.id),
            name: String(insp.name),
            shortLabel: String(insp.shortLabel),
            baseRuntime: String(insp.baseRuntime),
            dir,
            folderName: path.basename(dir),
            source: String(insp.source),
            summary: insp.profile.summary,
            hasTerrainHook: Boolean(insp.profile.hasTerrainGen),
            hasCompilerHook: Boolean(insp.hasCompilerHook),
            ...(m.manifest && m.manifest.worldMap ? { worldMap: m.manifest.worldMap } : {}),
          });
          return;
        }
      }
    }
    const bfHit = unwrapBunnyfall
      ? resolveBunnyfallCandidate(dir, existsSync, platform, extra)
      : (() => {
          const bf = inspectForkDir('bunnyfall', dir, existsSync, platform, extra);
          return bf.valid ? { dir, profile: bf } : null;
        })();
    if (bfHit) {
      const resolvedBf = resFn(bfHit.dir);
      seen.add(seenKey(resolvedBf));
      if (!out.some((f) => seenKey(f.dir) === seenKey(resolvedBf))) {
        out.push({
          id: 'bunnyfall',
          name: 'Bunnyfall',
          shortLabel: 'Bunnyfall',
          baseRuntime: 'bunnyfall',
          dir: resolvedBf,
          folderName: path.basename(resolvedBf),
          source: 'detected',
          summary: bfHit.profile.summary,
          hasTerrainHook: bfHit.profile.hasTerrainGen,
          hasCompilerHook: false,
        });
      }
    }
  };

  if (options.savedDirs && typeof options.savedDirs.bunnyfall === 'string' && options.savedDirs.bunnyfall.trim() !== '') {
    pushDir(options.savedDirs.bunnyfall.trim(), true, true);
  }
  if (typeof env.ASTROLABE_BUNNYFALL_DIR === 'string' && env.ASTROLABE_BUNNYFALL_DIR.trim() !== '') {
    pushDir(env.ASTROLABE_BUNNYFALL_DIR.trim(), true, true);
  }
  for (const p of candidateForkPaths('bunnyfall', platform, homeDir, env)) {
    pushDir(p, true, true);
  }
  for (const p of standardDriveForkPaths('bunnyfall', platform)) {
    pushDir(p, true, true);
  }
  for (const rawHint of options.hintDirs ?? []) {
    if (typeof rawHint !== 'string' || rawHint.trim() === '') continue;
    pushDir(j(rawHint.trim(), 'Bunnyfall'), true, true);
  }

  for (const preset of Object.values(FORK_PRESETS)) {
    const raw = env[preset.envKey];
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const before = out.length;
    pushDir(raw.trim(), true);
    const dir = resFn(raw.trim());
    if (out.length === before && existsSync(dir) && !out.some((f) => seenKey(f.dir) === seenKey(dir))) {
      out.push({
        id: preset.id,
        name: preset.name,
        shortLabel: preset.shortLabel,
        baseRuntime: preset.baseRuntime,
        dir,
        folderName: path.basename(dir),
        source: 'detected',
        summary: `${preset.name} preset (${preset.baseRuntime.toUpperCase()} base)`,
        hasTerrainHook: false,
        hasCompilerHook: false,
      });
    }
  }

  /** @type {string[]} */
  const scanRoots = [];
  const rawRoots = [
    homeDir ? j(homeDir, 'Games') : null,
    ...(platform === 'win32' ? SECONDARY_DRIVE_GAMES.map((d) => `${d}\\Games`) : []),
    ...(options.hintDirs ?? []),
  ];
  for (const rawRoot of rawRoots) {
    if (typeof rawRoot !== 'string' || rawRoot.trim() === '') continue;
    const resolved = resFn(rawRoot.trim());
    if (isFsRoot(resolved, platform)) continue;
    const rk = seenKey(resolved);
    if (seenRoot.has(rk)) continue;
    seenRoot.add(rk);
    scanRoots.push(resolved);
  }

  if (typeof readdirSync === 'function') {
    for (const root of scanRoots) {
      if (!existsSync(root)) continue;
      let entries = [];
      try {
        entries = readdirSync(root, { withFileTypes: true }).slice(0, MAX_SCANNED_ENTRIES);
      } catch {
        entries = [];
      }
      /** @type {Array<{ name: string, subDir: string }>} */
      const dirs = [];
      for (const e of entries) {
        const name = typeof e === 'string' ? e : e.name;
        if (!name || name.startsWith('.')) continue;
        if (typeof e !== 'string' && typeof e.isDirectory === 'function' && !e.isDirectory()) continue;
        dirs.push({ name, subDir: j(root, name) });
      }
      dirs.sort((a, b) => a.name.localeCompare(b.name));

      let matches = 0;
      /** @type {Array<{ name: string, subDir: string }>} */
      const exactBf = [];
      /** @type {Array<{ name: string, subDir: string, score: number }>} */
      const namedBf = [];
      for (const { name, subDir } of dirs) {
        if (matches >= MAX_SCANNED_FORKS) break;
        if (typeof readFileSync === 'function' && existsSync(j(subDir, 'astrolabe-fork.json'))) {
          matches++;
          pushDir(subDir, true);
          continue;
        }
        const lower = name.toLowerCase();
        if (lower === 'bunnyfall') {
          exactBf.push({ name, subDir });
        } else if (lower.includes('bunnyfall')) {
          const prof = inspectForkDir('bunnyfall', subDir, existsSync, platform, extra);
          if (prof.valid) namedBf.push({ name, subDir, score: bunnyfallScore(prof) });
        }
      }
      for (const item of exactBf) {
        if (matches >= MAX_SCANNED_FORKS) break;
        const before = out.length;
        pushDir(item.subDir, true, true);
        if (out.length > before) matches++;
      }
      namedBf.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
      for (const item of namedBf) {
        if (matches >= MAX_SCANNED_FORKS) break;
        const before = out.length;
        pushDir(item.subDir, false, false);
        if (out.length > before) matches++;
      }
    }
  }

  return out;
}

module.exports = {
  FORK_PRESETS,
  WORLD_MAP_LIMITS,
  TEXTURE_PACK_LIMITS,
  BUNNYFALL_TEXTURE_PACKS,
  validateWorldMap,
  detectForkTexturePacks,
  validateManifestTexturePacks,
  mergeTexturePacks,
  inspectForkDir,
  detectLocalFork,
  candidateForkPaths,
  standardDriveForkPaths,
  resolveBunnyfallCandidate,
  slugifyForkId,
  resolveInsideFork,
  isForkRelativeExe,
  readForkManifest,
  inspectAnyForkDir,
  discoverNearbyForks,
  applyDiscoveredIdentity,
};
