import fs from 'node:fs';
import path from 'node:path';

/** Optional local inputs for integration tests; each test skips when its input is absent. */
const REPO_ROOT = path.resolve(__dirname, '../../..');

const BUNNYFALL_RAW = process.env.ASTROLABE_BUNNYFALL_DIR || process.env.ASTROLABE_BUNNYFALL || '';
const BUNNYFALL_DIR = BUNNYFALL_RAW ? path.resolve(BUNNYFALL_RAW) : '';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ? path.resolve(process.env.ASTROLABE_ARENA2) : '';

export const BLOCKS_BSA_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';
export const WOODCROFT_ARCHIVE = path.join(REPO_ROOT, 'exports', 'woodcroft-reliquary-classic', 'woodcroft-reliquary.astrolabe');

export const HAS_BUNNYFALL = Boolean(BUNNYFALL_DIR) && fs.existsSync(path.join(BUNNYFALL_DIR, 'src', 'formats', 'blocksFile.js'));
export const HAS_BLOCKS_BSA = Boolean(BLOCKS_BSA_PATH) && fs.existsSync(BLOCKS_BSA_PATH);
export const HAS_WOODCROFT = fs.existsSync(WOODCROFT_ARCHIVE);

/** Loads a module from the local Bunnyfall checkout; call only when HAS_BUNNYFALL is true. */
export async function importBunnyfall(relPath: string): Promise<any> {
  const abs = path.join(BUNNYFALL_DIR, ...relPath.split('/')).replace(/\\/g, '/');
  return import(/* @vite-ignore */ abs);
}
