import { getTargetProfile, type BaseRuntimeId, type ForkHooksSpec, type ForkRegistration, type TargetId } from '@astrolabe/targets';
import {
  decodeErosionTileAsync,
  decodeRiversAsync,
  erosionTileCoordsForPixel,
  type RiverNetIndex,
} from '../formats/forkGround.ts';
import type { LocationTileRect } from '@astrolabe/core';
import type { FolderRef, ForkDirProfile, LiveForkTerrainResult } from '../platform/types.ts';
import {
  detectForkFolder,
  inspectAnyForkFolder,
  inspectForkFolder,
  openForkFolder,
  readForkFile,
  rememberFolder,
  sampleForkTerrain,
} from './desktopBridge.ts';

export type ForkEngineKind = 'live-fork-worker' | 'ts-fallback' | 'arena2-base';

export interface ForkInstallState {
  targetId: TargetId;
  connected: boolean;
  folder: FolderRef | null;
  profile: ForkDirProfile | null;
  riversLoading: boolean;
  liveEngine: ForkEngineKind;
  statusLabel: string;
}

const DEFAULT_SHORT_NAMES: Record<string, string> = {
  bunnyfall: 'Bunnyfall',
  dfu: 'DFU',
  dfo: 'DFO',
};

function makeEmptyState(targetId: TargetId, shortName?: string): ForkInstallState {
  const label = shortName || DEFAULT_SHORT_NAMES[targetId] || getTargetProfile(targetId).shortLabel;
  return {
    targetId,
    connected: false,
    folder: null,
    profile: null,
    riversLoading: false,
    liveEngine: 'arena2-base',
    statusLabel: `${label} Not Linked (ARENA2 Base)`,
  };
}

function buildConnectedLabel(shortName: string, folder: FolderRef, profile: ForkDirProfile): string {
  return `${shortName} · ${folder.name} (${profile.summary})`;
}

export function formatLocRectKey(rect: LocationTileRect | null | undefined): string {
  if (!rect) return 'none';
  return `${rect.xMin},${rect.xMax},${rect.yMin},${rect.yMax}`;
}

/** A failed live terrain request is asked again once this long has passed. */
const LIVE_RETRY_MS = 10_000;

/** Manages built-in and dynamically added fork installs, worker terrain/hooks, and texture overrides. */
export class ForkGroundSource {
  revision = 0;
  private readonly generation = new Map<string, number>([['dfu', 0], ['dfo', 0]]);
  private readonly states = new Map<string, ForkInstallState>([
    ['dfu', makeEmptyState('dfu', 'DFU')],
    ['dfo', makeEmptyState('dfo', 'DFO')],
  ]);
  private readonly forkMeta = new Map<string, { shortLabel: string; baseRuntime: BaseRuntimeId; hooks?: ForkHooksSpec }>([
    ['dfu', { shortLabel: 'DFU', baseRuntime: 'dfu' }],
    ['dfo', { shortLabel: 'DFO', baseRuntime: 'dfo' }],
  ]);
  private readonly liveTerrainCache = new Map<string, LiveForkTerrainResult>();
  private readonly liveTerrainFailures = new Map<string, { error: string; retryAt: number }>();
  /** The last ARENA2 folder a caller named; callers without one reuse it, and samples are keyed by it. */
  private arena2Id = '';
  private readonly liveTerrainPending = new Map<string, Promise<void>>();
  private readonly erosionCache = new Map<string, Map<string, Float32Array | null>>();
  private readonly erosionPending = new Map<string, Promise<void>>();
  private readonly riverCache = new Map<string, RiverNetIndex | null>();
  private readonly riverPending = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  private detectPromise: Promise<void> | null = null;
  /** Set by ForkRegistry so a relinked fork updates its registration and compiler hook. Null means not registered. */
  relinkRegistered: ((targetId: TargetId, folder: FolderRef) => Promise<boolean | null>) | null = null;

  onDataReady(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyReady(): void {
    this.revision++;
    for (const cb of this.listeners) cb();
  }

  private setBounded<K, V>(map: Map<K, V>, key: K, val: V, maxEntries: number): void {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  private getGen(targetId: string): number {
    return this.generation.get(targetId) ?? 0;
  }

  private bumpGen(targetId: string): number {
    const next = this.getGen(targetId) + 1;
    this.generation.set(targetId, next);
    return next;
  }

  registerForkMeta(reg: ForkRegistration): void {
    this.forkMeta.set(reg.id, {
      shortLabel: reg.shortLabel,
      baseRuntime: reg.baseRuntime,
      hooks: reg.hooks,
    });
    if (!this.states.has(reg.id)) {
      this.states.set(reg.id, makeEmptyState(reg.id, reg.shortLabel));
    }
    if (!this.generation.has(reg.id)) {
      this.generation.set(reg.id, 0);
    }
  }

  getForkMeta(targetId: TargetId): { shortLabel: string; baseRuntime: BaseRuntimeId; hooks?: ForkHooksSpec } {
    const baseRuntime: BaseRuntimeId = targetId === 'bunnyfall' ? 'bunnyfall' : targetId === 'dfo' ? 'dfo' : 'dfu';
    return (
      this.forkMeta.get(targetId) ?? {
        shortLabel: DEFAULT_SHORT_NAMES[targetId] ?? getTargetProfile(targetId).shortLabel,
        baseRuntime,
      }
    );
  }

  attachGrantedFolder(
    targetId: TargetId,
    folder: FolderRef,
    profile: ForkDirProfile,
    baseRuntime: BaseRuntimeId,
    hooks?: ForkHooksSpec,
    shortLabel?: string,
  ): void {
    const resolvedShort = shortLabel || this.getForkMeta(targetId).shortLabel;
    this.forkMeta.set(targetId, { shortLabel: resolvedShort, baseRuntime, hooks });
    this.bumpGen(targetId);
    this.erosionCache.delete(targetId);
    this.riverCache.delete(targetId);
    this.dropLiveTerrain(targetId);
    this.states.set(targetId, {
      targetId,
      connected: true,
      folder,
      profile,
      riversLoading: false,
      liveEngine: profile.hasTerrainGen
        ? 'live-fork-worker'
        : profile.hasErosion || profile.hasRivers
          ? 'ts-fallback'
          : 'arena2-base',
      statusLabel: buildConnectedLabel(resolvedShort, folder, profile),
    });
    this.notifyReady();
  }

  removeForkState(targetId: string): void {
    if (targetId === 'dfu' || targetId === 'dfo') return;
    this.bumpGen(targetId);
    this.states.delete(targetId);
    this.forkMeta.delete(targetId);
    this.erosionCache.delete(targetId);
    this.riverCache.delete(targetId);
    this.dropLiveTerrain(targetId);
    this.notifyReady();
  }

  private dropLiveTerrain(targetId: string): void {
    for (const map of [this.liveTerrainCache, this.liveTerrainFailures]) {
      for (const k of map.keys()) {
        if (k.startsWith(`${targetId}:`)) map.delete(k);
      }
    }
  }

  /** The bunnyfall and dfo runtimes read ARENA2 themselves; fork terrain hooks do not have to. */
  private needsArena2(targetId: TargetId): boolean {
    const { baseRuntime, hooks } = this.getForkMeta(targetId);
    return (baseRuntime === 'bunnyfall' || baseRuntime === 'dfo') && !hooks?.terrainAdapter && !hooks?.terrainCommand?.length;
  }

  private showLiveStatus(targetId: TargetId, error: string | null): void {
    const st = this.getState(targetId);
    if (!st.folder || !st.profile) return;
    const base = buildConnectedLabel(this.getForkMeta(targetId).shortLabel, st.folder, st.profile);
    const statusLabel = error === null ? base : `${base} · Live terrain failed: ${error}`;
    if (statusLabel === st.statusLabel) return;
    this.states.set(targetId, { ...st, statusLabel });
    this.notifyReady();
  }

  /** Changes whenever the target's linked folder is attached, replaced, or dropped. */
  folderRevision(targetId: TargetId): number {
    return this.getGen(targetId);
  }

  getState(targetId: TargetId): ForkInstallState {
    const cur = this.states.get(targetId);
    if (cur) return cur;
    const fresh = makeEmptyState(targetId, this.getForkMeta(targetId).shortLabel);
    this.states.set(targetId, fresh);
    return fresh;
  }

  getErosionTiles(targetId: TargetId): ReadonlyMap<string, Float32Array | null> | undefined {
    return this.erosionCache.get(targetId);
  }

  getRiverNet(targetId: TargetId): RiverNetIndex | null {
    return this.riverCache.get(targetId) ?? null;
  }

  private liveCacheKey(targetId: TargetId, folderId: string, px: number, py: number, locKey: string): string {
    return `${targetId}:${folderId}:${this.arena2Id}:${px}:${py}:${locKey}`;
  }

  getLiveTerrainSample(targetId: TargetId, px: number, py: number, locKey: string): LiveForkTerrainResult | null {
    const st = this.states.get(targetId);
    if (!st || !st.connected || !st.folder) return null;
    return this.liveTerrainCache.get(this.liveCacheKey(targetId, st.folder.id, px, py, locKey)) ?? null;
  }

  detectAllAuto(activeTargets: readonly string[] = ['dfu', 'dfo'], force = false): Promise<void> {
    if (force) this.detectPromise = null;
    if (this.detectPromise) return this.detectPromise;
    const toProbe = [...new Set(activeTargets)].filter((id) => id === 'dfu' || id === 'dfo' || id === 'bunnyfall');
    this.detectPromise = (async () => {
      const results = await Promise.all(
        toProbe.map(async (tid) => ({
          tid,
          hit: await detectForkFolder(tid),
        })),
      );
      let changed = false;
      for (const { tid, hit } of results) {
        if (!hit || !hit.profile.valid) continue;
        if (this.getState(tid).connected) continue;
        this.bumpGen(tid);
        const meta = this.getForkMeta(tid);
        this.states.set(tid, {
          targetId: tid,
          connected: true,
          folder: hit.folder,
          profile: hit.profile,
          riversLoading: false,
          liveEngine: hit.profile.hasTerrainGen ? 'live-fork-worker' : 'ts-fallback',
          statusLabel: buildConnectedLabel(meta.shortLabel, hit.folder, hit.profile),
        });
        changed = true;
      }
      if (changed) this.notifyReady();
    })();
    return this.detectPromise;
  }

  async connectInteractive(targetId: TargetId): Promise<boolean | null> {
    const meta = this.getForkMeta(targetId);
    const folder = await openForkFolder(meta.shortLabel);
    if (!folder) return null;
    const relinked = (await this.relinkRegistered?.(targetId, folder)) ?? null;
    if (relinked !== null) {
      if (relinked) await rememberFolder(targetId, folder.id);
      return relinked;
    }
    let profile: ForkDirProfile | null = null;
    if (targetId === 'dfu' || targetId === 'dfo' || targetId === 'bunnyfall') {
      profile = await inspectForkFolder(folder.id, targetId);
    } else {
      const insp = await inspectAnyForkFolder(folder.id);
      profile = insp?.valid && insp.profile ? insp.profile : null;
      if (insp?.valid && insp.baseRuntime) {
        this.forkMeta.set(targetId, {
          shortLabel: meta.shortLabel,
          baseRuntime: insp.baseRuntime,
          hooks: insp.hooks ?? meta.hooks,
        });
      }
    }
    if (!profile || !profile.valid) return false;

    const updatedMeta = this.getForkMeta(targetId);
    this.attachGrantedFolder(targetId, folder, profile, updatedMeta.baseRuntime, updatedMeta.hooks, updatedMeta.shortLabel);

    await rememberFolder(targetId, folder.id);

    return true;
  }

  scheduleLiveTerrainPrefetch(
    targetId: TargetId,
    arena2FolderId: string | null,
    px: number,
    py: number,
    locationRect?: LocationTileRect | null,
    climateType?: number,
  ): void {
    void this.ensurePixelReady(targetId, px, py, { arena2FolderId, locationRect, climateType });
  }

  schedulePixelPrefetch(targetId: TargetId, px: number, py: number): void {
    void this.ensurePixelReady(targetId, px, py);
  }

  async ensurePixelReady(
    targetId: TargetId,
    px: number,
    py: number,
    opts?: {
      arena2FolderId?: string | null;
      locationRect?: LocationTileRect | null;
      climateType?: number;
    },
  ): Promise<void> {
    if (!this.getState(targetId).connected) {
      await this.detectAllAuto();
    }
    const st = this.getState(targetId);
    if (!st.connected || !st.folder || !st.profile) return;

    const gen = this.getGen(targetId);
    const folderId = st.folder.id;
    if (opts?.arena2FolderId) this.arena2Id = opts.arena2FolderId;
    const arena2FolderId = this.arena2Id;

    if (st.profile.hasTerrainGen && (arena2FolderId || !this.needsArena2(targetId))) {
      const locKey = formatLocRectKey(opts?.locationRect);
      const cacheKey = this.liveCacheKey(targetId, folderId, px, py, locKey);
      const failed = this.liveTerrainFailures.get(cacheKey);
      const due = !this.liveTerrainCache.has(cacheKey) && !(failed && Date.now() < failed.retryAt);
      let pending = due ? this.liveTerrainPending.get(cacheKey) : undefined;
      if (due && !pending) {
        const fail = (error: string) => {
          this.liveTerrainFailures.delete(cacheKey);
          this.setBounded(this.liveTerrainFailures, cacheKey, { error, retryAt: Date.now() + LIVE_RETRY_MS }, 48);
          this.showLiveStatus(targetId, error);
        };
        pending = (async () => {
          try {
            const res = await sampleForkTerrain({
              targetId,
              forkFolderId: folderId,
              arena2FolderId,
              px,
              py,
              hasLocation: Boolean(opts?.locationRect),
              locationRect: opts?.locationRect ?? null,
              climateType: opts?.climateType,
            });
            if (gen !== this.getGen(targetId)) return;
            if (res.ok && res.samples && res.tilemap) {
              this.liveTerrainFailures.delete(cacheKey);
              this.setBounded(this.liveTerrainCache, cacheKey, res, 48);
              this.states.set(targetId, { ...this.getState(targetId), liveEngine: 'live-fork-worker' });
              this.showLiveStatus(targetId, null);
              this.notifyReady();
              return;
            }
            fail(res.error || 'The fork returned no terrain');
          } catch (err) {
            if (gen !== this.getGen(targetId)) return;
            fail(err instanceof Error ? err.message : String(err));
          } finally {
            this.liveTerrainPending.delete(cacheKey);
          }
        })();
        this.liveTerrainPending.set(cacheKey, pending);
      }
      if (pending) await pending;
      if (this.liveTerrainCache.get(cacheKey)?.ok) return;
    }

    const tasks: Promise<void>[] = [];
    let loadedAny = false;

    if (st.profile.hasErosion && st.profile.erosionRelDir) {
      let targetTiles = this.erosionCache.get(targetId);
      if (!targetTiles) {
        targetTiles = new Map();
        this.erosionCache.set(targetId, targetTiles);
      }
      const coords = erosionTileCoordsForPixel(px, py);
      for (const c of coords) {
        if (targetTiles.has(c.fileName)) continue;
        const pKey = `${targetId}:${gen}:${c.fileName}`;
        let pending = this.erosionPending.get(pKey);
        if (!pending) {
          const relPath = `${st.profile.erosionRelDir}/${c.fileName}`;
          pending = (async () => {
            try {
              const bytes = await readForkFile(folderId, relPath);
              const decoded = bytes ? await decodeErosionTileAsync(bytes) : null;
              if (gen !== this.getGen(targetId)) return;
              targetTiles!.set(c.fileName, decoded);
              if (decoded) loadedAny = true;
            } catch {
              if (gen === this.getGen(targetId)) targetTiles!.set(c.fileName, null);
            } finally {
              this.erosionPending.delete(pKey);
            }
          })();
          this.erosionPending.set(pKey, pending);
        }
        tasks.push(pending);
      }
    }

    if (st.profile.hasRivers && st.profile.riversRelPath && !this.riverCache.has(targetId)) {
      const rKey = `${targetId}:${gen}`;
      let rPending = this.riverPending.get(rKey);
      if (!rPending) {
        const relPath = st.profile.riversRelPath;
        this.states.set(targetId, { ...st, riversLoading: true });
        rPending = (async () => {
          try {
            const bytes = await readForkFile(folderId, relPath);
            const net = bytes ? await decodeRiversAsync(bytes) : null;
            if (gen !== this.getGen(targetId)) return;
            this.riverCache.set(targetId, net);
            if (net) loadedAny = true;
          } catch {
            if (gen === this.getGen(targetId)) this.riverCache.set(targetId, null);
          } finally {
            if (gen === this.getGen(targetId)) {
              const cur = this.getState(targetId);
              this.states.set(targetId, { ...cur, riversLoading: false });
            }
            this.riverPending.delete(rKey);
          }
        })();
        this.riverPending.set(rKey, rPending);
      }
      tasks.push(rPending);
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
      if (loadedAny && gen === this.getGen(targetId)) {
        this.states.set(targetId, { ...this.getState(targetId), liveEngine: 'ts-fallback' });
        this.notifyReady();
      }
    }
  }
}
