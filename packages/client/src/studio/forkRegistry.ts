import {
  BUILTIN_FORK_REGISTRATIONS,
  PRIMARY_BUILTIN_TARGETS,
  registerDynamicTargetProfile,
  unregisterDynamicTargetProfile,
  type ExternalForkCompiler,
  type ForkHookCompileRequest,
  type ForkRegistration,
} from '@astrolabe/targets';
import type { DiscoveredForkCandidate, FolderRef, ForkDirProfile, ForkInspectionResult } from '../platform/types.ts';
import {
  compileForkViaHook,
  detectForkFolder,
  discoverNearbyForks,
  folderAvailable,
  inspectAnyForkFolder,
  openForkFolder,
  readDesktopSettings,
  rememberFolder,
  updateDesktopSettings,
  grantDetectedFork,
} from './desktopBridge.ts';
import type { ForkGroundSource } from './forkGroundSource.ts';

const SETTINGS_KEY = 'registeredForks';
const BROWSER_STORAGE_KEY = 'astrolabe.registeredForks.v1';
const DISMISSED_SETTINGS_KEY = 'dismissedAutoForks';
const DISMISSED_BROWSER_KEY = 'astrolabe.dismissedAutoForks.v1';

function isValidBaseRuntime(v: unknown): v is 'dfu' | 'dfo' | 'bunnyfall' {
  return v === 'dfu' || v === 'dfo' || v === 'bunnyfall';
}

/**
 * Brings a stored registration up to date with what its folder declares now. Presets without a
 * manifest keep their identity. Null when the folder's manifest names a different fork.
 */
function followManifest(reg: ForkRegistration, insp: ForkInspectionResult): ForkRegistration | null {
  if (insp.source === 'manifest') {
    if (insp.id !== reg.id) return null;
    return {
      ...reg,
      name: insp.name ?? reg.name,
      shortLabel: insp.shortLabel ?? reg.shortLabel,
      baseRuntime: insp.baseRuntime ?? reg.baseRuntime,
      hooks: insp.hooks,
      source: 'manifest',
    };
  }
  return reg.source === 'manifest' ? { ...reg, hooks: insp.hooks, source: insp.source ?? 'custom' } : reg;
}

/** Manages the open registry of active built-in and dynamically hooked forks. */
export class ForkRegistry {
  private readonly forkGround: ForkGroundSource;
  private added: ForkRegistration[] = [];
  private dismissedAutoForks = new Set<string>();
  nearbyForks: DiscoveredForkCandidate[] = [];
  private initPromise: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(forkGround: ForkGroundSource) {
    this.forkGround = forkGround;
    forkGround.relinkRegistered = (id, folder) => this.relink(id, folder);
  }

  /** Moves an added fork to another folder. Null when the id is not an added fork. */
  private async relink(id: string, folder: FolderRef): Promise<boolean | null> {
    const reg = this.added.find((f) => f.id === id);
    if (!reg) return null;
    const insp = await inspectAnyForkFolder(folder.id);
    if (!insp?.valid || !insp.profile || (id === 'bunnyfall' && insp.id !== id)) return false;
    let next = followManifest(reg, insp);
    if (!next) return false;
    if (insp.source !== 'manifest') next = { ...next, baseRuntime: insp.baseRuntime ?? next.baseRuntime, hooks: insp.hooks };
    await this.addCustomFork(next, folder, insp.profile);
    return true;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  listPrimaryForks(): ForkRegistration[] {
    return PRIMARY_BUILTIN_TARGETS.map((id) => BUILTIN_FORK_REGISTRATIONS[id]);
  }

  listAddedForks(): ForkRegistration[] {
    return [...this.added];
  }

  listVisibleForks(): ForkRegistration[] {
    const out: ForkRegistration[] = this.listPrimaryForks();
    const seen = new Set(out.map((f) => f.id));
    for (const f of this.added) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      out.push(f);
    }
    return out;
  }

  listUnaddedNearbyForks(): DiscoveredForkCandidate[] {
    const active = new Set(this.listVisibleForks().map((f) => f.id));
    return this.nearbyForks.filter((c) => !active.has(c.id));
  }

  getRegistration(id: string): ForkRegistration | undefined {
    return this.listVisibleForks().find((f) => f.id === id);
  }

  private makeCompilerBridge(reg: ForkRegistration): ExternalForkCompiler | undefined {
    const hasCompilerHook = Boolean(reg.hooks?.compilerAdapter || reg.hooks?.compilerCommand?.length);
    if (!hasCompilerHook || !reg.folderId) return undefined;
    const folderId = reg.folderId;
    return async (request: ForkHookCompileRequest): Promise<unknown> => {
      const res = await compileForkViaHook({ forkFolderId: folderId, request });
      if (!res.ok || !res.result) throw new Error(res.error || 'Fork compiler hook returned no result');
      return res.result;
    };
  }

  private applyRegistration(reg: ForkRegistration, profile?: ForkDirProfile): void {
    this.forkGround.registerForkMeta(reg);
    registerDynamicTargetProfile(reg, this.makeCompilerBridge(reg));
    if (reg.folderId && profile) {
      const folder: FolderRef = {
        id: reg.folderId,
        name: reg.folderName || reg.shortLabel,
        path: reg.folderId,
      };
      this.forkGround.attachGrantedFolder(reg.id, folder, profile, reg.baseRuntime, reg.hooks, reg.shortLabel);
    }
  }

  private async persist(): Promise<void> {
    const clean = this.added.map((f) => ({
      id: f.id,
      name: f.name,
      shortLabel: f.shortLabel,
      baseRuntime: f.baseRuntime,
      folderId: f.folderId,
      folderName: f.folderName,
      source: f.source,
      hooks: f.hooks,
    }));
    const dismissed = [...this.dismissedAutoForks];
    try {
      await updateDesktopSettings(SETTINGS_KEY, clean);
      await updateDesktopSettings(DISMISSED_SETTINGS_KEY, dismissed);
    } catch {
      // Ignore desktop settings persistence error.
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BROWSER_STORAGE_KEY, JSON.stringify(clean));
        localStorage.setItem(DISMISSED_BROWSER_KEY, JSON.stringify(dismissed));
      }
    } catch {
      // Ignore storage quota or SSR absence.
    }
  }

  private async loadStoredDismissed(): Promise<Set<string>> {
    let raw: unknown = null;
    try {
      const settings = await readDesktopSettings();
      if (Array.isArray(settings[DISMISSED_SETTINGS_KEY])) {
        raw = settings[DISMISSED_SETTINGS_KEY];
      }
    } catch {
      // Fallback below.
    }
    if (!raw) {
      try {
        if (typeof localStorage !== 'undefined') {
          const text = localStorage.getItem(DISMISSED_BROWSER_KEY);
          if (text) raw = JSON.parse(text);
        }
      } catch {
        raw = null;
      }
    }
    const out = new Set<string>();
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string' && item.trim() !== '') out.add(item.trim());
      }
    }
    return out;
  }

  private async loadStored(): Promise<ForkRegistration[]> {
    let raw: unknown = null;
    try {
      const settings = await readDesktopSettings();
      if (Array.isArray(settings[SETTINGS_KEY])) {
        raw = settings[SETTINGS_KEY];
      }
    } catch {
      // Fallback below.
    }
    if (!raw) {
      try {
        if (typeof localStorage !== 'undefined') {
          const text = localStorage.getItem(BROWSER_STORAGE_KEY);
          if (text) raw = JSON.parse(text);
        }
      } catch {
        raw = null;
      }
    }
    if (!Array.isArray(raw)) return [];

    const out: ForkRegistration[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      if (typeof o.id !== 'string' || !o.id || o.id === 'dfu' || o.id === 'dfo') continue;
      if (typeof o.name !== 'string' || !o.name.trim()) continue;
      if (!isValidBaseRuntime(o.baseRuntime)) continue;
      out.push({
        id: o.id,
        name: o.name.trim(),
        shortLabel: typeof o.shortLabel === 'string' && o.shortLabel.trim() ? o.shortLabel.trim() : o.name.trim(),
        baseRuntime: o.baseRuntime,
        folderId: typeof o.folderId === 'string' ? o.folderId : undefined,
        folderName: typeof o.folderName === 'string' ? o.folderName : undefined,
        source: o.source === 'manifest' || o.source === 'detected' || o.source === 'custom' ? o.source : 'custom',
        hooks: o.hooks && typeof o.hooks === 'object' ? (o.hooks as ForkRegistration['hooks']) : undefined,
      });
    }
    return out;
  }

  init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      this.dismissedAutoForks = await this.loadStoredDismissed();
      const stored = await this.loadStored();
      let changed = false;
      for (let reg of stored) {
        if (!this.added.some((a) => a.id === reg.id)) {
          this.added.push(reg);
        }
        let prof: ForkDirProfile | undefined;
        if (reg.folderId && (await folderAvailable(reg.folderId))) {
          const insp = await inspectAnyForkFolder(reg.folderId);
          if (insp?.valid && insp.profile) {
            prof = insp.profile;
            const next = followManifest(reg, insp);
            const at = this.added.indexOf(reg);
            if (next && at >= 0 && JSON.stringify(next) !== JSON.stringify(reg)) {
              this.added[at] = reg = next;
              changed = true;
            }
          }
        }
        this.applyRegistration(reg, prof);
      }
      if (changed) await this.persist();
      await this.refreshNearby();
      this.emit();
    })();
    return this.initPromise;
  }

  async refreshNearby(): Promise<DiscoveredForkCandidate[]> {
    try {
      this.nearbyForks = await discoverNearbyForks();
    } catch {
      this.nearbyForks = [];
    }
    return this.nearbyForks;
  }

  /** Opens an OS folder picker, inspects manifest or fork signatures, and adds the fork. */
  async addForkFromPicker(): Promise<{ ok: boolean; registration?: ForkRegistration; error?: string }> {
    const folder = await openForkFolder('Game or Fork');
    if (!folder) return { ok: false, error: 'Cancelled' };
    const insp = await inspectAnyForkFolder(folder.id);
    if (!insp || !insp.valid || !insp.id || !insp.name || !insp.shortLabel || !insp.baseRuntime) {
      return { ok: false, error: insp?.error || 'Could not inspect fork folder' };
    }
    if (insp.id === 'dfu' || insp.id === 'dfo') {
      // If user picked a DFU/DFO folder through + Fork, attach it directly to that built-in runtime.
      if (insp.profile) {
        this.forkGround.attachGrantedFolder(insp.id, folder, insp.profile, insp.baseRuntime, insp.hooks, insp.shortLabel);
        await rememberFolder(insp.id, folder.id);
      }
      const builtin = BUILTIN_FORK_REGISTRATIONS[insp.id];
      this.emit();
      return { ok: true, registration: builtin };
    }
    const reg: ForkRegistration = {
      id: insp.id,
      name: insp.name,
      shortLabel: insp.shortLabel,
      baseRuntime: insp.baseRuntime,
      folderId: folder.id,
      folderName: folder.name,
      source: insp.source ?? 'custom',
      hooks: insp.hooks,
    };
    await this.addCustomFork(reg, folder, insp.profile);
    return { ok: true, registration: reg };
  }

  async addDetectedFork(cand: DiscoveredForkCandidate): Promise<{ ok: boolean; registration?: ForkRegistration; error?: string }> {
    const granted = await grantDetectedFork(cand.dir);
    if (!granted || !granted.inspection.valid) {
      return { ok: false, error: granted?.inspection?.error || `Failed to attach ${cand.name}` };
    }
    const insp = granted.inspection;
    const reg: ForkRegistration = {
      id: insp.id ?? cand.id,
      name: insp.name ?? cand.name,
      shortLabel: insp.shortLabel ?? cand.shortLabel,
      baseRuntime: insp.baseRuntime ?? cand.baseRuntime,
      folderId: granted.folder.id,
      folderName: granted.folder.name,
      source: insp.source ?? cand.source,
      hooks: insp.hooks,
    };
    await this.addCustomFork(reg, granted.folder, insp.profile);
    return { ok: true, registration: reg };
  }

  /**
   * Auto-attaches discovered built-in forks (Bunnyfall by default) without running fork code.
   */
  async autoAttachDetectedForks(opts?: {
    includeDismissed?: boolean;
    targetIds?: readonly string[];
  }): Promise<ForkRegistration[]> {
    const targetIds = opts?.targetIds ?? ['bunnyfall'];
    await this.refreshNearby();
    const attached: ForkRegistration[] = [];
    for (const id of targetIds) {
      if (!opts?.includeDismissed && this.dismissedAutoForks.has(id)) continue;
      if (opts?.includeDismissed) this.dismissedAutoForks.delete(id);
      if (this.added.some((f) => f.id === id) && this.forkGround.getState(id).connected) continue;
      const cand = this.nearbyForks.find((c) => c.id === id);
      if (cand) {
        const res = await this.addDetectedFork(cand);
        if (res.ok && res.registration) {
          if (id === 'bunnyfall' && res.registration.folderId) {
            await rememberFolder('bunnyfall', res.registration.folderId);
          }
          attached.push(res.registration);
          continue;
        }
      }
      if (id === 'bunnyfall') {
        const hit = await detectForkFolder(id);
        if (hit?.profile?.valid) {
          const reg = await this.addCustomFork(BUILTIN_FORK_REGISTRATIONS.bunnyfall, hit.folder, hit.profile);
          await rememberFolder('bunnyfall', hit.folder.id);
          attached.push(reg);
        }
      }
    }
    return attached;
  }

  async addCustomFork(
    reg: ForkRegistration,
    folder?: FolderRef,
    profile?: ForkDirProfile,
    externalCompiler?: ExternalForkCompiler,
  ): Promise<ForkRegistration> {
    const normalized: ForkRegistration = {
      ...reg,
      folderId: folder?.id ?? reg.folderId,
      folderName: folder?.name ?? reg.folderName,
    };
    this.dismissedAutoForks.delete(normalized.id);
    const idx = this.added.findIndex((f) => f.id === normalized.id);
    if (idx >= 0) this.added[idx] = normalized;
    else this.added.push(normalized);

    this.forkGround.registerForkMeta(normalized);
    registerDynamicTargetProfile(normalized, externalCompiler ?? this.makeCompilerBridge(normalized));
    if (folder && profile) {
      this.forkGround.attachGrantedFolder(
        normalized.id,
        folder,
        profile,
        normalized.baseRuntime,
        normalized.hooks,
        normalized.shortLabel,
      );
    }
    await this.persist();
    this.emit();
    return normalized;
  }

  async removeFork(id: string): Promise<boolean> {
    if (id === 'dfu' || id === 'dfo') return false;
    const before = this.added.length;
    this.added = this.added.filter((f) => f.id !== id);
    if (this.added.length === before) return false;
    this.dismissedAutoForks.add(id);
    unregisterDynamicTargetProfile(id);
    this.forkGround.removeForkState(id);
    await this.persist();
    this.emit();
    return true;
  }
}
