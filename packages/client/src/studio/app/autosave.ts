import { normalizeProjectV4, projectAssetHashes, sha256Hex, validateProjectV4, type AstrolabeProjectV4 } from '@astrolabe/core';
import { indexedDbBlobBackend, type BlobBackend } from './autosaveBlobs.ts';

export type BlobLookup = (hash: string) => Uint8Array | undefined;

/** A session offered for recovery. A project too large for the slot is read from blob storage on demand. */
export interface RecoveryOffer {
  savedAt: string;
  title: string;
  project?: AstrolabeProjectV4;
  projectKey?: string;
  /** Storage key of the recovery slot and of its blobs; absent for snapshots built by hand. */
  slot?: string;
  blobKey?: string;
}

/** A recovered session, always upgraded to a validated v4 project. */
export interface AutosaveSnapshot extends RecoveryOffer {
  project: AstrolabeProjectV4;
}

/** Stored astrolabe-doc/4 autosave payload. */
interface StoredAutosave {
  savedAt: string;
  title: string;
  projectJson?: string;
  /** Entry of the blob record holding the project JSON, when the slot cannot. */
  projectKey?: string;
  blobKey?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis !== 'undefined' && 'localStorage' in globalThis ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

const MAX_RECOVERY_SLOTS = 8;
const PROJECT_ENTRY = 'project:';

function slotHeader(raw: string): Partial<StoredAutosave> | null {
  try {
    return JSON.parse(raw) as Partial<StoredAutosave>;
  } catch {
    return null;
  }
}

/**
 * Writes the current session to one live slot, keeps earlier sessions in separate recovery slots,
 * and tracks which project object counts as saved.
 */
export class AutosaveManager {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly blobKey: string;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly maxBytes: number;
  private readonly onError?: (reason: string) => void;
  private readonly blobBackend: BlobBackend | null;
  private blobQueue: Promise<unknown> = Promise.resolve();
  /** What the backend holds under blobKey once the queue drains, and which of those writes have finished. */
  private record: Record<string, Uint8Array> = {};
  private readonly durable = new Set<string>();
  private generation = 0;
  private writtenGeneration = 0;
  /** Blob record entry the live slot's project is read from, if any. */
  private liveProjectKey: string | undefined;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: (() => void) | null = null;
  private pendingSince = 0;
  private offeredBlobKey: string | null = null;
  private baseline: AstrolabeProjectV4 | null | undefined;
  /** Counts whole-project replacements, so a save that started before one cannot mark the new project. */
  epoch = 0;
  onStateChange?: () => void;
  /** Runs after each write or removal, so the desktop shell can put it on disk. */
  onStored?: () => void;
  lastError: string | null = null;

  constructor(
    storage: StorageLike | null | undefined = defaultStorage(),
    key = 'astrolabe.v2.autosave',
    debounceMs = 1500,
    maxBytes = 64 * 1024 * 1024,
    onError?: (reason: string) => void,
    blobBackend: BlobBackend | null = indexedDbBlobBackend(),
    maxWaitMs = 5000,
  ) {
    this.blobBackend = blobBackend;
    this.storage = storage ?? null;
    this.key = key;
    // Blobs go under a per-session key, so this session never overwrites the ones a recovery slot points at.
    this.blobKey = `${key}.blobs.${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.debounceMs = debounceMs;
    this.maxWaitMs = maxWaitMs;
    this.maxBytes = maxBytes;
    this.onError = onError;
  }

  /** True when the project differs from the one last saved, opened, or created. */
  hasUnsaved(project: AstrolabeProjectV4): boolean {
    return this.baseline !== undefined && project !== this.baseline;
  }

  markSaved(project: AstrolabeProjectV4): void {
    this.baseline = project;
    this.onStateChange?.();
  }

  markUnsaved(): void {
    this.baseline = null;
    this.onStateChange?.();
  }

  /** A whole new project took over: drop this session's slot and count the project as saved. */
  replaced(project: AstrolabeProjectV4): void {
    this.epoch++;
    this.markClean();
    this.markSaved(project);
  }

  /** Debounces a save with a maximum wait; the getter runs when it fires so the latest project is written. */
  scheduleSave(getProject: () => AstrolabeProjectV4, lookup?: BlobLookup): void {
    if (!this.storage) return;
    const now = Date.now();
    if (this.pending === null) this.pendingSince = now;
    this.pending = () => this.flushSave(getProject(), lookup);
    if (this.timer !== null) clearTimeout(this.timer);
    const delay = Math.max(0, Math.min(this.debounceMs, this.pendingSince + this.maxWaitMs - now));
    this.timer = setTimeout(() => this.flushPending(), delay);
  }

  /** Runs a debounced save now, as when the page is hidden or closed. */
  flushPending(): void {
    const run = this.pending;
    this.cancelPending();
    run?.();
  }

  private cancelPending(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pending = null;
  }

  /**
   * Writes the JSON slot at once when its blobs are already stored, and otherwise after they are,
   * so the slot never refers to a missing blob. A project too large for the slot goes into blob storage,
   * which may not finish while the page closes. False when the session cannot be saved.
   */
  flushSave(project: AstrolabeProjectV4, lookup?: BlobLookup): boolean {
    if (!this.storage) return false;
    try {
      validateProjectV4(project);
      const blobs = this.collectBlobs(project, lookup);
      const projectJson = JSON.stringify(project);
      if (projectJson.length > this.maxBytes) {
        this.lastError = `Autosave skipped: project size (${projectJson.length} bytes) exceeds ${this.maxBytes} byte cap.`;
        this.onError?.(this.lastError);
        return false;
      }
      const header: StoredAutosave = {
        savedAt: new Date().toISOString(),
        title: project.title,
        ...(Object.keys(blobs).length > 0 ? { blobKey: this.blobKey } : {}),
      };
      const generation = ++this.generation;
      this.lastError = null;
      this.afterStored(blobs, () => {
        try {
          this.writeSlot(generation, { ...header, projectJson }, blobs);
        } catch (err) {
          if (!this.blobBackend) throw err;
          const projectKey = `${PROJECT_ENTRY}${generation}`;
          const entries = { ...blobs, [projectKey]: new TextEncoder().encode(projectJson) };
          this.afterStored(entries, () => this.writeSlot(generation, { ...header, blobKey: this.blobKey, projectKey }, entries));
        }
      });
      return true;
    } catch (err) {
      this.fail(err);
      return false;
    }
  }

  /** Runs commit now when every entry is stored, and otherwise once it is. */
  private afterStored(entries: Record<string, Uint8Array>, commit: () => void): void {
    const keys = Object.keys(entries);
    const stored = (): boolean => keys.every((k) => this.durable.has(k));
    if (stored()) {
      commit();
      return;
    }
    // Project entries the live slot does not point at are dropped here, so failed saves cannot pile up.
    const kept = Object.entries(this.record).filter(([k]) => !k.startsWith(PROJECT_ENTRY) || k === this.liveProjectKey);
    this.putBlobs({ ...Object.fromEntries(kept), ...entries });
    this.blobQueue = this.blobQueue.then(() => (stored() ? commit() : undefined)).catch((err) => this.fail(err));
  }

  private writeSlot(generation: number, payload: StoredAutosave, needed: Record<string, Uint8Array>): void {
    if (generation <= this.writtenGeneration) return;
    this.storeLive(JSON.stringify(payload));
    this.writtenGeneration = generation;
    this.liveProjectKey = payload.projectKey;
    this.onStored?.();
    const used = payload.projectKey ? needed : Object.fromEntries(Object.entries(needed).filter(([k]) => !k.startsWith(PROJECT_ENTRY)));
    if (generation === this.generation && Object.keys(this.record).some((h) => !Object.hasOwn(used, h))) this.putBlobs(used);
  }

  private fail(err: unknown): void {
    this.lastError = `Autosave failed: ${err instanceof Error ? err.message : String(err)}`;
    this.onError?.(this.lastError);
  }

  private collectBlobs(project: AstrolabeProjectV4, lookup?: BlobLookup): Record<string, Uint8Array> {
    const blobs: Record<string, Uint8Array> = {};
    for (const hash of projectAssetHashes(project)) {
      const data = lookup?.(hash);
      if (!data) throw new Error(`Autosave cannot store asset blob '${hash}'`);
      blobs[hash] = data;
    }
    if (Object.keys(blobs).length > 0 && !this.blobBackend) throw new Error('Autosave needs IndexedDB to keep binary assets');
    return blobs;
  }

  private putBlobs(next: Record<string, Uint8Array>): void {
    const backend = this.blobBackend;
    if (!backend) return;
    this.record = next;
    for (const hash of this.durable) if (!Object.hasOwn(next, hash)) this.durable.delete(hash);
    this.blobQueue = this.blobQueue
      .then(async () => {
        if (Object.keys(next).length > 0) await backend.save(this.blobKey, next);
        else await backend.clear(this.blobKey);
        for (const hash of Object.keys(next)) if (Object.hasOwn(this.record, hash)) this.durable.add(hash);
      })
      .catch((err) => {
        this.durable.clear();
        // A failed cleanup loses nothing, so only a failed write is reported.
        if (Object.keys(next).length > 0) this.fail(err);
      });
  }

  /** Resolves when every queued blob write or clear has finished, including ones queued meanwhile. */
  async settled(): Promise<void> {
    let queued: Promise<unknown>;
    do {
      queued = this.blobQueue;
      await queued;
    } while (queued !== this.blobQueue);
  }

  /** The offered session's project, read from blob storage when the slot does not hold it. */
  async loadRecoveryProject(offer: RecoveryOffer): Promise<AstrolabeProjectV4> {
    if (offer.project) return offer.project;
    await this.settled();
    const stored = offer.blobKey ? await this.blobBackend?.load(offer.blobKey) : null;
    const data = stored && offer.projectKey ? stored[offer.projectKey] : undefined;
    if (!data) throw new Error('Autosave is missing the project data');
    return normalizeProjectV4(JSON.parse(new TextDecoder().decode(data)));
  }

  /** Loads and verifies every blob the recovered project needs; throws when any is absent or altered. */
  async loadRecoveryBlobs(project: AstrolabeProjectV4, blobKey = this.offeredBlobKey ?? this.blobKey): Promise<Record<string, Uint8Array>> {
    const hashes = projectAssetHashes(project);
    if (hashes.length === 0) return {};
    await this.blobQueue;
    const stored = (await this.blobBackend?.load(blobKey)) ?? {};
    const out: Record<string, Uint8Array> = {};
    for (const hash of hashes) {
      const data = Object.hasOwn(stored, hash) ? stored[hash] : undefined;
      if (!data || (await sha256Hex(data)) !== hash) throw new Error(`Autosave is missing asset blob '${hash}'`);
      out[hash] = data;
    }
    return out;
  }

  /** Discards this session's autosave; recovery slots from earlier sessions stay. */
  markClean(): void {
    this.cancelPending();
    this.lastError = null;
    this.writtenGeneration = ++this.generation;
    this.liveProjectKey = undefined;
    if (!this.storage) return;
    this.putBlobs({});
    try {
      this.storage.removeItem(this.key);
      this.onStored?.();
    } catch {
      // Ignore storage errors during cleanup.
    }
  }

  /** At startup: moves whatever the live slot holds to a recovery slot, then returns the newest one. */
  takePreviousSession(): RecoveryOffer | null {
    this.claimLiveSlot();
    return this.nextRecovery();
  }

  /** Reads a live slot that holds its own project, without moving it; null if absent or invalid. */
  readRecovery(): AutosaveSnapshot | null {
    const found = this.readSlot(this.key);
    return found?.project ? { ...found, project: found.project } : null;
  }

  private recoverySlot(index: number): string {
    return `${this.key}.recovery.${index}`;
  }

  private usedRecoverySlots(): number[] {
    const used: number[] = [];
    for (let i = 1; i <= MAX_RECOVERY_SLOTS; i++) if (this.storage?.getItem(this.recoverySlot(i))) used.push(i);
    return used;
  }

  /** Writes the live slot. When storage is full, older recovery slots give way, but never the newest one. */
  private storeLive(raw: string): void {
    const storage = this.storage!;
    const older = this.usedRecoverySlots().slice(0, -1);
    const removed: Array<[string, string]> = [];
    for (;;) {
      try {
        storage.setItem(this.key, raw);
        break;
      } catch (err) {
        const index = older.shift();
        if (index === undefined) {
          for (const [slot, old] of removed) storage.setItem(slot, old);
          throw err;
        }
        const slot = this.recoverySlot(index);
        removed.push([slot, storage.getItem(slot)!]);
        storage.removeItem(slot);
      }
    }
    for (const [, old] of removed) this.clearSlotBlobs(old);
  }

  private clearSlotBlobs(raw: string): void {
    const blobKey = slotHeader(raw)?.blobKey;
    const backend = this.blobBackend;
    if (!backend || !blobKey || blobKey === this.blobKey) return;
    this.blobQueue = this.blobQueue.then(() => backend.clear(blobKey)).catch(() => undefined);
  }

  /** Returns the index for the next recovery slot, dropping the oldest and closing gaps when the last index is taken. */
  private nextRecoveryIndex(storage: StorageLike): number {
    const used = this.usedRecoverySlots();
    if ((used.at(-1) ?? 0) < MAX_RECOVERY_SLOTS) return (used.at(-1) ?? 0) + 1;
    if (used.length === MAX_RECOVERY_SLOTS) {
      const oldest = this.recoverySlot(used.shift()!);
      const raw = storage.getItem(oldest)!;
      storage.removeItem(oldest);
      this.clearSlotBlobs(raw);
    }
    used.forEach((from, i) => {
      if (from === i + 1) return;
      const raw = storage.getItem(this.recoverySlot(from))!;
      storage.removeItem(this.recoverySlot(from));
      storage.setItem(this.recoverySlot(i + 1), raw);
    });
    return used.length + 1;
  }

  private claimLiveSlot(): void {
    const storage = this.storage;
    try {
      const raw = storage?.getItem(this.key);
      if (!storage || !raw) return;
      const slot = this.recoverySlot(this.nextRecoveryIndex(storage));
      try {
        storage.setItem(slot, raw);
      } catch {
        // No room for two copies: free the live slot first, and put it back if the move still fails.
        storage.removeItem(this.key);
        try {
          storage.setItem(slot, raw);
        } catch (err) {
          storage.setItem(this.key, raw);
          throw err;
        }
      }
      storage.removeItem(this.key);
    } catch (err) {
      this.lastError = `Autosave recovery skipped: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  /** The newest readable recovery slot, or null. */
  nextRecovery(): RecoveryOffer | null {
    for (const index of this.usedRecoverySlots().reverse()) {
      const slot = this.recoverySlot(index);
      const found = this.readSlot(slot);
      if (found) return { ...found, slot };
    }
    return null;
  }

  private readSlot(slot: string): RecoveryOffer | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(slot);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredAutosave>;
      if (typeof parsed.savedAt !== 'string') return null;
      const projectKey = typeof parsed.projectKey === 'string' ? parsed.projectKey : undefined;
      const project = typeof parsed.projectJson === 'string' ? normalizeProjectV4(JSON.parse(parsed.projectJson)) : undefined;
      if (!project && !projectKey) return null;
      if (!this.blobBackend && (!project || projectAssetHashes(project).length > 0)) return null;
      // Slots written without a blob key kept their blobs under the live key.
      const blobKey = typeof parsed.blobKey === 'string' ? parsed.blobKey : this.key;
      this.offeredBlobKey = blobKey;
      return {
        savedAt: parsed.savedAt,
        title: typeof parsed.title === 'string' ? parsed.title : project?.title || 'Recovered Session',
        ...(project ? { project } : { projectKey }),
        blobKey,
      };
    } catch (err) {
      this.lastError = `Autosave recovery skipped: ${err instanceof Error ? err.message : String(err)}`;
      return null;
    }
  }

  /** Removes one recovery slot and its blobs, after Restore or Dismiss. */
  dismissRecovery(snapshot: RecoveryOffer): void {
    const { slot } = snapshot;
    if (!this.storage || !slot) return;
    try {
      // Another tab can renumber the slots, so the content must still be the session that was offered.
      const raw = this.storage.getItem(slot);
      if (!raw || slotHeader(raw)?.savedAt !== snapshot.savedAt) return;
      this.storage.removeItem(slot);
      this.onStored?.();
      this.clearSlotBlobs(raw);
    } catch {
      // Ignore storage errors during cleanup.
    }
  }
}
