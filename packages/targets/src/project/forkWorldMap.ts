/** Optional world map overrides an astrolabe-fork/1 manifest may declare for forks with a resized or re-zoned map. */
export interface ForkWorldMap {
  /** Map width in world pixels (positive integer). */
  readonly width?: number;
  /** Map height in world pixels (positive integer). */
  readonly height?: number;
  /** Number of political regions (positive integer). */
  readonly regionCount?: number;
  /** Display names for regions, index-aligned with region ids. */
  readonly regionNames?: readonly string[];
}

/** Upper bounds shared with packages/desktop/src/forkDetect.cjs; keep both copies equal. */
export const FORK_WORLD_MAP_LIMITS = {
  maxDimension: 16384,
  maxRegionCount: 1024,
  maxRegionNameLength: 64,
} as const;

export type ForkWorldMapResult = { ok: true; worldMap: ForkWorldMap } | { ok: false; error: string };

function positiveInt(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= max;
}

/** Validates a raw worldMap object; unknown keys are dropped, invalid, negative, NaN, or oversized fields are rejected. */
export function validateForkWorldMap(raw: unknown): ForkWorldMapResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'worldMap must be an object' };
  const r = raw as Record<string, unknown>;
  const out: { width?: number; height?: number; regionCount?: number; regionNames?: string[] } = {};
  for (const key of ['width', 'height'] as const) {
    if (r[key] === undefined) continue;
    if (!positiveInt(r[key], FORK_WORLD_MAP_LIMITS.maxDimension)) {
      return { ok: false, error: `worldMap.${key} must be a positive integer <= ${FORK_WORLD_MAP_LIMITS.maxDimension}` };
    }
    out[key] = r[key];
  }
  if (r.regionCount !== undefined) {
    if (!positiveInt(r.regionCount, FORK_WORLD_MAP_LIMITS.maxRegionCount)) {
      return { ok: false, error: `worldMap.regionCount must be a positive integer <= ${FORK_WORLD_MAP_LIMITS.maxRegionCount}` };
    }
    out.regionCount = r.regionCount;
  }
  if (r.regionNames !== undefined) {
    const names = r.regionNames;
    const limit = out.regionCount ?? FORK_WORLD_MAP_LIMITS.maxRegionCount;
    if (
      !Array.isArray(names) || names.length === 0 || names.length > limit ||
      !names.every((n) => typeof n === 'string' && n.trim() !== '' && n.trim().length <= FORK_WORLD_MAP_LIMITS.maxRegionNameLength)
    ) {
      return { ok: false, error: `worldMap.regionNames must be 1..${limit} non-empty strings of at most ${FORK_WORLD_MAP_LIMITS.maxRegionNameLength} characters` };
    }
    out.regionNames = names.map((n: string) => n.trim());
  }
  return { ok: true, worldMap: out };
}
