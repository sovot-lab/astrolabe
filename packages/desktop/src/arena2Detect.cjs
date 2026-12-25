// @ts-check
'use strict';

/**
 * Finds a local Daggerfall ARENA2 folder in a fixed list of standard install places. Free of
 * Electron so it can be unit tested. It never recurses and never walks a folder tree.
 */

const path = require('node:path');

const REQUIRED_FILES = ['BLOCKS.BSA', 'ARCH3D.BSA', 'MAPS.BSA'];

/** The two archives the editor cannot load without; a hand-picked folder needs no more than these. */
const LOADABLE_FILES = ['BLOCKS.BSA', 'ARCH3D.BSA'];

const MAX_STEAM_LIBRARIES = 32;
const STEAM_SUBPATHS = [
  ['steamapps', 'common', 'The Elder Scrolls Daggerfall', 'DF', 'DAGGER', 'ARENA2'],
  ['steamapps', 'common', 'The Elder Scrolls II Daggerfall', 'DF', 'DAGGER', 'ARENA2'],
  ['steamapps', 'common', 'Daggerfall', 'DF', 'DAGGER', 'ARENA2'],
];
const SECONDARY_WIN_DRIVES = ['D:', 'E:', 'F:'];
const CLIMB_NAMES = new Set(['arena2', 'daggerfallgamefiles', 'dagger', 'df']);

const WINDOWS_PATHS = [
  'C:\\Daggerfall\\ARENA2',
  'C:\\Daggerfall\\DaggerfallGameFiles\\ARENA2',
  'C:\\Daggerfall\\Daggerfall\\DF\\DAGGER\\ARENA2',
  'C:\\GOG Games\\Daggerfall\\DF\\DAGGER\\ARENA2',
  'C:\\Program Files (x86)\\GOG Galaxy\\Games\\Daggerfall\\DF\\DAGGER\\ARENA2',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\The Elder Scrolls Daggerfall\\DF\\DAGGER\\ARENA2',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\The Elder Scrolls II Daggerfall\\DF\\DAGGER\\ARENA2',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Daggerfall\\DF\\DAGGER\\ARENA2',
  'C:\\Games\\Daggerfall\\ARENA2',
  'C:\\Games\\DaggerfallGameFiles\\ARENA2',
];

/**
 * @typedef {object} DetectOptions
 * @property {Record<string, string | undefined>} [env]
 * @property {string} [homeDir]
 * @property {string} [platform]
 * @property {(p: string) => boolean} existsSync
 * @property {(p: string) => string[]} [readdirSync] Lists a folder for the case-insensitive check on Unix.
 * @property {(p: string, enc: 'utf8') => string} [readFileSync]
 * @property {string | null} [savedDir] The folder the user chose last time, tried first.
 * @property {readonly string[]} [hintDirs] Extra related folders (for example linked forks).
 */

/** @param {string} platform */
function pathApi(platform) {
  return platform === 'win32' ? path.win32 : path.posix;
}

/** @param {string} raw */
function stripWrappingQuotes(raw) {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

/**
 * Extracts MyDaggerfallPath from Daggerfall Unity settings.ini text.
 * @param {string} iniText
 * @param {string} [platform]
 * @returns {string[]}
 */
function parseDfuSettingsArena2(iniText, platform = process.platform) {
  if (typeof iniText !== 'string' || iniText === '') return [];
  const p = pathApi(platform);
  for (const rawLine of iniText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) continue;
    const match = /^MyDaggerfallPath\s*=\s*(.+)$/i.exec(line);
    if (!match) continue;
    const value = stripWrappingQuotes(match[1]);
    if (!value || value.toLowerCase() === 'none') return [];
    return [value, p.join(value, 'ARENA2')];
  }
  return [];
}

/**
 * Extracts candidate ARENA2 folders from Steam libraryfolders.vdf (v1 and v2 formats).
 * @param {string} vdfText
 * @param {string} [platform]
 * @returns {string[]}
 */
function parseSteamLibraryFolders(vdfText, platform = process.platform) {
  if (typeof vdfText !== 'string' || vdfText === '') return [];
  const p = pathApi(platform);
  /** @type {string[]} */
  const libraries = [];
  const seen = new Set();
  for (const rawLine of vdfText.split(/\r?\n/)) {
    if (libraries.length >= MAX_STEAM_LIBRARIES) break;
    const match = /^\s*"(?:path|\d+)"\s+"((?:\\.|[^"\\])*)"\s*$/i.exec(rawLine);
    if (!match) continue;
    const rawLib = match[1];
    const lib = platform === 'win32' ? rawLib.replace(/\\\\/g, '\\') : rawLib;
    const trimmed = lib.trim();
    if (!trimmed) continue;
    const key = platform === 'win32' ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) continue;
    seen.add(key);
    libraries.push(trimmed);
  }
  /** @type {string[]} */
  const out = [];
  for (const lib of libraries) {
    for (const parts of STEAM_SUBPATHS) {
      out.push(p.join(lib, ...parts));
    }
  }
  return out;
}

/**
 * Climbs past ARENA2/DaggerfallGameFiles/DAGGER/DF to return the non-root sibling search folder.
 * @param {string} arena2Dir
 * @param {string} [platform]
 * @returns {string[]}
 */
function relatedParentDirs(arena2Dir, platform = process.platform) {
  if (typeof arena2Dir !== 'string' || arena2Dir.trim() === '') return [];
  const p = pathApi(platform);
  let cur = p.resolve(arena2Dir.trim());
  for (let steps = 0; steps < 3; steps++) {
    const base = p.basename(cur).toLowerCase();
    if (!CLIMB_NAMES.has(base)) break;
    const parent = p.dirname(cur);
    if (parent === cur) return [];
    cur = parent;
  }
  return p.dirname(cur) === cur ? [] : [cur];
}

/**
 * @param {string} platform
 * @param {string} homeDir
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
function dfuSettingsFiles(platform, homeDir, env) {
  const p = pathApi(platform);
  /** @type {string[]} */
  const out = [];
  if (platform === 'win32') {
    if (homeDir) {
      out.push(p.join(homeDir, 'AppData', 'LocalLow', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini'));
    }
    if (env.LOCALAPPDATA) {
      out.push(p.join(p.dirname(env.LOCALAPPDATA), 'LocalLow', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini'));
    }
    return out;
  }
  if (platform === 'darwin') {
    if (homeDir) {
      out.push(p.join(homeDir, 'Library', 'Application Support', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini'));
    }
    return out;
  }
  if (env.XDG_CONFIG_HOME) {
    out.push(p.join(env.XDG_CONFIG_HOME, 'unity3d', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini'));
  }
  if (homeDir) {
    out.push(p.join(homeDir, '.config', 'unity3d', 'Daggerfall Workshop', 'Daggerfall Unity', 'settings.ini'));
  }
  return out;
}

/**
 * @param {string} platform
 * @param {string} homeDir
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
function steamLibraryVdfFiles(platform, homeDir, env) {
  const p = pathApi(platform);
  /** @type {string[]} */
  const roots = [];
  if (platform === 'win32') {
    if (env['PROGRAMFILES(X86)']) roots.push(p.join(env['PROGRAMFILES(X86)'], 'Steam'));
    if (env.PROGRAMFILES) roots.push(p.join(env.PROGRAMFILES, 'Steam'));
    roots.push('C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam');
  } else if (platform === 'darwin') {
    if (homeDir) roots.push(p.join(homeDir, 'Library', 'Application Support', 'Steam'));
  } else if (homeDir) {
    roots.push(p.join(homeDir, '.local', 'share', 'Steam'), p.join(homeDir, '.steam', 'steam'));
  }
  return roots.map((r) => p.join(r, 'steamapps', 'libraryfolders.vdf'));
}

/**
 * @param {string[]} out
 * @param {Set<string>} seen
 * @param {string} candidate
 * @param {string} platform
 */
function pushUnique(out, seen, candidate, platform) {
  if (typeof candidate !== 'string') return;
  const trimmed = candidate.trim();
  if (!trimmed) return;
  const key = platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  if (seen.has(key)) return;
  seen.add(key);
  out.push(trimmed);
}

/**
 * True when the folder holds the three archives the editor needs.
 * @param {string} dir
 * @param {(p: string) => boolean} existsSync
 * @param {(p: string) => string[]} [readdirSync] Lists a folder for the case-insensitive check on Unix.
 * @param {string} [platform]
 * @param {readonly string[]} [required]
 */
function isValidArena2Dir(dir, existsSync, readdirSync, platform = process.platform, required = REQUIRED_FILES) {
  if (typeof dir !== 'string' || dir === '') return false;
  const join = pathApi(platform).join;
  if (platform === 'win32' || !readdirSync) return required.every((name) => existsSync(join(dir, name)));
  let names;
  try {
    names = readdirSync(dir).map((n) => String(n).toUpperCase());
  } catch {
    return false;
  }
  return required.every((name) => names.includes(name));
}

/**
 * The fixed candidate list for a platform, in the order they are tried.
 * @param {string} platform
 * @param {string} homeDir
 */
function candidatePaths(platform, homeDir) {
  const p = pathApi(platform);
  if (platform === 'win32') {
    /** @type {string[]} */
    const secondary = [];
    for (const drive of SECONDARY_WIN_DRIVES) {
      const root = `${drive}\\`;
      secondary.push(
        p.join(root, 'Daggerfall', 'ARENA2'),
        p.join(root, 'Daggerfall', 'DaggerfallGameFiles', 'ARENA2'),
        p.join(root, 'Games', 'Daggerfall', 'ARENA2'),
        p.join(root, 'GOG Games', 'Daggerfall', 'DF', 'DAGGER', 'ARENA2'),
        p.join(root, 'SteamLibrary', 'steamapps', 'common', 'The Elder Scrolls Daggerfall', 'DF', 'DAGGER', 'ARENA2'),
        p.join(root, 'SteamLibrary', 'steamapps', 'common', 'Daggerfall', 'DF', 'DAGGER', 'ARENA2'),
      );
    }
    const homePaths = homeDir
      ? [
          p.join(homeDir, 'Games', 'Daggerfall', 'ARENA2'),
          p.join(homeDir, 'Games', 'DaggerfallGameFiles', 'ARENA2'),
          p.join(homeDir, 'Daggerfall', 'ARENA2'),
          p.join(homeDir, 'DaggerfallGameFiles', 'ARENA2'),
        ]
      : [];
    return [...WINDOWS_PATHS, ...secondary, ...homePaths];
  }
  if (!homeDir) return [];
  return [
    p.join(homeDir, 'Games', 'Daggerfall', 'ARENA2'),
    p.join(homeDir, '.local', 'share', 'Steam', 'steamapps', 'common', 'The Elder Scrolls Daggerfall', 'DF', 'DAGGER', 'ARENA2'),
    p.join(homeDir, 'Applications', 'Daggerfall', 'ARENA2'),
    p.join(homeDir, 'Daggerfall', 'ARENA2'),
    p.join(homeDir, 'Games', 'DaggerfallGameFiles', 'ARENA2'),
  ];
}

/**
 * The first valid ARENA2 folder, or null. `ASTROLABE_DISABLE_AUTODETECT=1` returns null without
 * checking anything.
 * @param {DetectOptions} options
 * @returns {string | null}
 */
function detectLocalArena2(options) {
  const env = options.env ?? {};
  if (env.ASTROLABE_DISABLE_AUTODETECT === '1') return null;
  const platform = options.platform ?? process.platform;
  const homeDir = options.homeDir ?? '';
  const { existsSync, readdirSync, readFileSync } = options;
  const p = pathApi(platform);
  if (options.savedDir && isValidArena2Dir(options.savedDir, existsSync, readdirSync, platform, LOADABLE_FILES)) return options.savedDir;
  /** @type {string[]} */
  const candidates = [];
  const seen = new Set();
  if (typeof env.ASTROLABE_ARENA2 === 'string' && env.ASTROLABE_ARENA2.trim() !== '') {
    const envDir = env.ASTROLABE_ARENA2.trim();
    pushUnique(candidates, seen, envDir, platform);
    pushUnique(candidates, seen, p.join(envDir, 'ARENA2'), platform);
  }
  if (typeof readFileSync === 'function') {
    for (const file of dfuSettingsFiles(platform, homeDir, env)) {
      let text = '';
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const dir of parseDfuSettingsArena2(text, platform)) {
        pushUnique(candidates, seen, dir, platform);
      }
    }
    for (const file of steamLibraryVdfFiles(platform, homeDir, env)) {
      let text = '';
      try {
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      for (const dir of parseSteamLibraryFolders(text, platform)) {
        pushUnique(candidates, seen, dir, platform);
      }
    }
  }
  for (const dir of candidatePaths(platform, homeDir)) {
    pushUnique(candidates, seen, dir, platform);
  }
  for (const rawHint of options.hintDirs ?? []) {
    if (typeof rawHint !== 'string' || rawHint.trim() === '') continue;
    const hint = rawHint.trim();
    pushUnique(candidates, seen, hint, platform);
    pushUnique(candidates, seen, p.join(hint, 'ARENA2'), platform);
    pushUnique(candidates, seen, p.join(hint, 'public', 'ARENA2'), platform);
    pushUnique(candidates, seen, p.join(hint, 'DaggerfallGameFiles', 'ARENA2'), platform);
    const parent = p.dirname(p.resolve(hint));
    if (parent !== p.resolve(hint) && p.dirname(parent) !== parent) {
      pushUnique(candidates, seen, p.join(parent, 'ARENA2'), platform);
      pushUnique(candidates, seen, p.join(parent, 'DaggerfallGameFiles', 'ARENA2'), platform);
    }
  }
  for (const dir of candidates) {
    if (isValidArena2Dir(dir, existsSync, readdirSync, platform)) return dir;
  }
  return null;
}

module.exports = {
  detectLocalArena2,
  isValidArena2Dir,
  candidatePaths,
  parseDfuSettingsArena2,
  parseSteamLibraryFolders,
  relatedParentDirs,
  REQUIRED_FILES,
};
