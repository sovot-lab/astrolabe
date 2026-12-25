import { REGION_COUNT, REGION_NAMES } from '@astrolabe/core';
import type { ForkRegistration } from '../types.ts';
import { validateForkWorldMap, type ForkWorldMap } from './forkWorldMap.ts';

/** Environment variable the desktop shell reads for a local Tamriel Unbound fork folder. */
export const TAMRIEL_UNBOUND_ENV_KEY = 'ASTROLABE_TAMRIEL_UNBOUND_DIR';

/**
 * Default world map for Tamriel Unbound. These are the classic Daggerfall map dimensions and region table, which
 * every DFU-based fork can load; a fork that resizes or re-zones the map overrides them through
 * buildTamrielUnboundManifest() or its own astrolabe-fork.json.
 */
export const TAMRIEL_UNBOUND_WORLD_MAP: ForkWorldMap = {
  width: 1000,
  height: 500,
  regionCount: REGION_COUNT,
  regionNames: REGION_NAMES,
};

/** Built-in fork profile for Tamriel Unbound on the DFU runtime base. */
export const TAMRIEL_UNBOUND_PROFILE = {
  id: 'tamriel-unbound',
  name: 'Tamriel Unbound',
  shortLabel: 'TU',
  baseRuntime: 'dfu',
  envKey: TAMRIEL_UNBOUND_ENV_KEY,
} as const;

/** The astrolabe-fork/1 manifest a Tamriel Unbound folder can ship as astrolabe-fork.json. */
export interface TamrielUnboundManifest {
  schema: 'astrolabe-fork/1';
  id: typeof TAMRIEL_UNBOUND_PROFILE.id;
  name: typeof TAMRIEL_UNBOUND_PROFILE.name;
  shortLabel: typeof TAMRIEL_UNBOUND_PROFILE.shortLabel;
  baseRuntime: typeof TAMRIEL_UNBOUND_PROFILE.baseRuntime;
  worldMap: ForkWorldMap;
}

/** Builds a valid astrolabe-fork/1 manifest; worldMap overrides merge over the defaults and are validated. */
export function buildTamrielUnboundManifest(overrides?: Partial<ForkWorldMap>): TamrielUnboundManifest {
  const merged = { ...TAMRIEL_UNBOUND_WORLD_MAP, ...(overrides ?? {}) };
  if (overrides?.regionCount !== undefined && overrides.regionNames === undefined) {
    merged.regionNames = REGION_NAMES.slice(0, Math.min(REGION_NAMES.length, overrides.regionCount));
  }
  const checked = validateForkWorldMap(merged);
  if (!checked.ok) throw new Error(`Invalid Tamriel Unbound worldMap: ${checked.error}`);
  return {
    schema: 'astrolabe-fork/1',
    id: TAMRIEL_UNBOUND_PROFILE.id,
    name: TAMRIEL_UNBOUND_PROFILE.name,
    shortLabel: TAMRIEL_UNBOUND_PROFILE.shortLabel,
    baseRuntime: TAMRIEL_UNBOUND_PROFILE.baseRuntime,
    worldMap: checked.worldMap,
  };
}

/** ForkRegistration for registerDynamicTargetProfile(); exports keep the DFU layout the companion runtime reads. */
export function tamrielUnboundRegistration(overrides?: Partial<ForkWorldMap>): ForkRegistration {
  const manifest = buildTamrielUnboundManifest(overrides);
  return {
    id: manifest.id,
    name: manifest.name,
    shortLabel: manifest.shortLabel,
    baseRuntime: manifest.baseRuntime,
    source: 'manifest',
    worldMap: manifest.worldMap,
  };
}
