import type { ForkTexturePackSpec } from '@astrolabe/targets';
import { UnityTextureBundle, textureNameCandidates } from '../formats/unityBundle/index.ts';
import type { AppSettings, FolderRef, GrantedPackFile, PackFileRef } from '../platform/types.ts';
import type { RgbaImage } from './assetSource.ts';
import {
  forgetDfmodPackFile,
  openDfmodPackFile,
  openTexturePackFolder,
  readDesktopSettings,
  readForkFile,
  readPackFileRange,
  statPackFile,
  updateDesktopSettings,
  writeDesktopSettings,
} from './desktopBridge.ts';

export type TexturePackMode = 'classic' | 'fork-default' | 'custom';
export const TEXTURE_PACK_MODES: readonly TexturePackMode[] = ['classic', 'fork-default', 'custom'];

const SETTINGS_KEY = 'texturePacks';
const MAX_USER_PACKS = 32;
const MISS_CACHE_LIMIT = 4096;

/** The fork the active target is linked to, as the manager sees it. */
export interface TexturePackForkContext {
  readonly targetId: string;
  readonly label: string;
  readonly folderId: string | null;
  readonly folderRevision: number;
  readonly packs: readonly ForkTexturePackSpec[];
}

/** A user-added pack kept in desktop settings: ids and display metadata only, never paths. */
export interface UserTexturePack {
  readonly id: string;
  readonly label: string;
  readonly kind: 'loose-dir' | 'dfmod';
  readonly folderId?: string;
  readonly fileId?: string;
  readonly priority: number;
}

export interface TexturePackView {
  readonly id: string;
  readonly label: string;
  readonly kind: ForkTexturePackSpec['kind'];
  readonly source: 'fork' | 'user';
  readonly priority: number;
  readonly enabled: boolean;
  /** True when the pack contributes textures in the current mode. */
  readonly active: boolean;
}

export interface TexturePackState {
  readonly mode: TexturePackMode;
  readonly forkLabel: string;
  readonly forkConnected: boolean;
  readonly packs: readonly TexturePackView[];
  readonly activePackIds: readonly string[];
  readonly revision: number;
  readonly scopeKey: string;
}

/** File and settings access; tests inject an in-memory version. */
export interface TexturePackIo {
  readFile(folderId: string, relativePath: string): Promise<Uint8Array | null>;
  statFile(ref: PackFileRef): Promise<{ size: number } | null>;
  readRange(ref: PackFileRef, offset: number, length: number): Promise<Uint8Array>;
  decodePng(bytes: Uint8Array): Promise<RgbaImage | null>;
  readSettings(): Promise<AppSettings>;
  writeSettings(settings: AppSettings): Promise<void>;
  openFolder(): Promise<FolderRef | null>;
  openDfmod(): Promise<GrantedPackFile | null>;
  forgetFile(fileId: string): Promise<boolean>;
}

/** Decodes PNG bytes through the browser image pipeline; null when unavailable or corrupt. */
export async function decodePngToRgba(bytes: Uint8Array): Promise<RgbaImage | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null;
  try {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return null;
    }
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, rgba: new Uint8Array(data.data.buffer) };
  } catch {
    return null;
  }
}

export const desktopTexturePackIo: TexturePackIo = {
  readFile: readForkFile,
  statFile: statPackFile,
  readRange: readPackFileRange,
  decodePng: decodePngToRgba,
  readSettings: readDesktopSettings,
  writeSettings: writeDesktopSettings,
  openFolder: openTexturePackFolder,
  openDfmod: openDfmodPackFile,
  forgetFile: forgetDfmodPackFile,
};

interface ResolvedPack {
  readonly key: string;
  readonly id: string;
  readonly label: string;
  readonly kind: ForkTexturePackSpec['kind'];
  readonly source: 'fork' | 'user';
  readonly priority: number;
  readonly enabledByDefault: boolean;
  /** Folder that loose files and the index live in. */
  readonly folderId: string | null;
  /** Folder-relative directory holding PNGs ('' for the folder root). */
  readonly dir: string;
  readonly indexPath?: string;
  readonly subDir?: string;
  readonly fileRef?: PackFileRef;
}

const EMPTY_FORK: TexturePackForkContext = { targetId: '', label: 'Fork', folderId: null, folderRevision: 0, packs: [] };

function isMode(v: unknown): v is TexturePackMode {
  return typeof v === 'string' && (TEXTURE_PACK_MODES as readonly string[]).includes(v);
}

function cleanUserPack(raw: unknown): UserTexturePack | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && /^user-[a-z0-9-]{1,64}$/.test(r.id) ? r.id : null;
  const label = typeof r.label === 'string' ? r.label.slice(0, 120) : '';
  if (!id || !label) return null;
  const priority = typeof r.priority === 'number' && Number.isFinite(r.priority) ? r.priority : 1000;
  if (r.kind === 'loose-dir' && typeof r.folderId === 'string' && r.folderId) {
    return { id, label, kind: 'loose-dir', folderId: r.folderId, priority };
  }
  if (r.kind === 'dfmod' && typeof r.fileId === 'string' && r.fileId) {
    return { id, label, kind: 'dfmod', fileId: r.fileId, priority };
  }
  return null;
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'pack';
}

/**
 * Texture replacement packs for the active target. Modes: `classic` shows ARENA2 only; `fork-default`
 * uses the linked fork's packs with their default enablement; `custom` layers fork and user packs with
 * per-pack toggles. Higher priority wins when two packs replace the same texture.
 */
export class TexturePackManager {
  private mode: TexturePackMode = 'fork-default';
  private readonly enabled = new Map<string, boolean>();
  private userPacks: UserTexturePack[] = [];
  private revision = 0;
  private readonly listeners = new Set<() => void>();
  private readonly indexCache = new Map<string, Promise<Set<string> | null>>();
  private readonly bundleCache = new Map<string, Promise<UnityTextureBundle | null>>();
  private readonly misses = new Set<string>();
  private loaded = false;

  constructor(
    private readonly getFork: () => TexturePackForkContext = () => EMPTY_FORK,
    private readonly io: TexturePackIo = desktopTexturePackIo,
  ) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Restores mode, toggles, and user packs from desktop settings. */
  async load(): Promise<void> {
    const settings = await this.io.readSettings().catch(() => ({}) as AppSettings);
    const raw = settings[SETTINGS_KEY];
    if (raw && typeof raw === 'object') {
      const r = raw as Record<string, unknown>;
      if (isMode(r.mode)) this.mode = r.mode;
      if (r.enabled && typeof r.enabled === 'object') {
        for (const [k, v] of Object.entries(r.enabled as Record<string, unknown>)) {
          if (typeof v === 'boolean') this.enabled.set(k, v);
        }
      }
      if (Array.isArray(r.userPacks)) {
        this.userPacks = r.userPacks.map(cleanUserPack).filter((p): p is UserTexturePack => p !== null).slice(0, MAX_USER_PACKS);
      }
    }
    this.loaded = true;
    this.bump(false);
  }

  getMode(): TexturePackMode {
    return this.mode;
  }

  setMode(mode: TexturePackMode): void {
    if (!isMode(mode)) throw new Error(`Unknown texture pack mode: ${String(mode)}`);
    if (mode === this.mode) return;
    this.mode = mode;
    this.bump(true);
  }

  /** Enables or disables one pack; toggling moves the switcher to Custom so the choice takes effect. */
  togglePack(id: string, enabled: boolean): void {
    const pack = this.allPacks().find((p) => p.id === id);
    if (!pack) throw new Error(`Unknown texture pack: ${id}`);
    this.enabled.set(pack.key, enabled);
    if (this.mode !== 'custom') this.mode = 'custom';
    this.bump(true);
  }

  async addUserFolder(): Promise<UserTexturePack | null> {
    const folder = await this.io.openFolder();
    if (!folder) return null;
    return this.addUserPack({ kind: 'loose-dir', label: folder.name, folderId: folder.id });
  }

  async addUserDfmod(): Promise<UserTexturePack | null> {
    const file = await this.io.openDfmod();
    if (!file) return null;
    return this.addUserPack({ kind: 'dfmod', label: file.name.replace(/\.dfmod$/i, ''), fileId: file.id });
  }

  /** Registers an already granted folder or file as a user pack (user packs sit above fork packs). */
  addUserPack(p: { kind: 'loose-dir' | 'dfmod'; label: string; folderId?: string; fileId?: string }): UserTexturePack {
    const existing = this.userPacks.find((u) => u.kind === p.kind && (p.kind === 'dfmod' ? u.fileId === p.fileId : u.folderId === p.folderId));
    if (existing) return existing;
    if (this.userPacks.length >= MAX_USER_PACKS) throw new Error(`At most ${MAX_USER_PACKS} user texture packs`);
    let id = `user-${slug(p.label)}`;
    for (let n = 2; this.userPacks.some((u) => u.id === id); n++) id = `user-${slug(p.label)}-${n}`;
    const priority = 1000 + this.userPacks.length * 10;
    const pack: UserTexturePack = p.kind === 'dfmod'
      ? { id, label: p.label, kind: 'dfmod', fileId: p.fileId, priority }
      : { id, label: p.label, kind: 'loose-dir', folderId: p.folderId, priority };
    if (!cleanUserPack(pack)) throw new Error('A user texture pack needs a granted folder or file');
    this.userPacks.push(pack);
    if (this.mode !== 'custom') this.mode = 'custom';
    this.bump(true);
    return pack;
  }

  async removeUserPack(id: string): Promise<boolean> {
    const pack = this.userPacks.find((p) => p.id === id);
    if (!pack) return false;
    this.userPacks = this.userPacks.filter((p) => p.id !== id);
    this.enabled.delete(`user:${id}`);
    this.bundleCache.delete(`user:${id}`);
    if (pack.fileId && !this.userPacks.some((u) => u.fileId === pack.fileId)) await this.io.forgetFile(pack.fileId).catch(() => false);
    this.bump(true);
    return true;
  }

  getState(): TexturePackState {
    const fork = this.getFork();
    const active = new Set(this.activePacks().map((p) => p.key));
    const packs = this.allPacks().map((p) => ({
      id: p.id,
      label: p.label,
      kind: p.kind,
      source: p.source,
      priority: p.priority,
      enabled: this.isEnabled(p),
      active: active.has(p.key),
    }));
    return {
      mode: this.mode,
      forkLabel: fork.label,
      forkConnected: Boolean(fork.folderId),
      packs,
      activePackIds: this.activePacks().map((p) => p.id),
      revision: this.revision,
      scopeKey: this.getScopeKey(),
    };
  }

  /**
   * Identifies the texture set: target, mode, ordered enabled packs, pack revision, and fork folder.
   * Any change means previously decoded textures belong to another scope.
   */
  getScopeKey(): string {
    const fork = this.getFork();
    const ids = this.activePacks().map((p) => p.key).join(',');
    return `${fork.targetId}|${this.mode}|${ids}|r${this.revision}|${fork.folderId ?? 'none'}:${fork.folderRevision}`;
  }

  /** Highest-priority replacement for archive/record (frame 0), or null to fall back to ARENA2. */
  async lookup(archive: number, record: number): Promise<RgbaImage | null> {
    for (const pack of this.activePacks()) {
      const missKey = `${pack.key}:${pack.folderId}:${archive}:${record}`;
      if (this.misses.has(missKey)) continue;
      const img = await this.resolveIn(pack, archive, record).catch(() => null);
      if (img) return img;
      if (this.misses.size >= MISS_CACHE_LIMIT) this.misses.clear();
      this.misses.add(missKey);
    }
    return null;
  }

  private bump(persist: boolean): void {
    this.revision++;
    this.misses.clear();
    if (persist && this.loaded) void this.persist();
    for (const cb of this.listeners) cb();
  }

  private async persist(): Promise<void> {
    const value = { mode: this.mode, enabled: Object.fromEntries(this.enabled), userPacks: this.userPacks };
    const io = { read: () => this.io.readSettings(), write: (s: AppSettings) => this.io.writeSettings(s) };
    await updateDesktopSettings(SETTINGS_KEY, value, io).catch(() => undefined);
  }

  private isEnabled(p: ResolvedPack): boolean {
    return this.enabled.get(p.key) ?? p.enabledByDefault;
  }

  private allPacks(): ResolvedPack[] {
    const fork = this.getFork();
    const out: ResolvedPack[] = [];
    if (fork.folderId) {
      for (const s of fork.packs) {
        const dfmod = s.kind === 'dfmod';
        out.push({
          key: `fork:${fork.targetId}:${s.id}`,
          id: s.id,
          label: s.label,
          kind: s.kind,
          source: 'fork',
          priority: s.priority ?? 0,
          enabledByDefault: s.enabledByDefault !== false,
          folderId: fork.folderId,
          dir: dfmod ? '' : s.path,
          indexPath: s.indexPath,
          subDir: s.subDir,
          fileRef: dfmod ? { folderId: fork.folderId, relativePath: s.path } : undefined,
        });
      }
    }
    for (const u of this.userPacks) {
      out.push({
        key: `user:${u.id}`,
        id: u.id,
        label: u.label,
        kind: u.kind,
        source: 'user',
        priority: u.priority,
        enabledByDefault: true,
        folderId: u.folderId ?? null,
        dir: '',
        fileRef: u.fileId ? { fileId: u.fileId } : undefined,
      });
    }
    return out;
  }

  /** Packs that contribute in the current mode, highest priority first. */
  private activePacks(): ResolvedPack[] {
    if (this.mode === 'classic') return [];
    const all = this.allPacks();
    const chosen = this.mode === 'fork-default'
      ? all.filter((p) => p.source === 'fork' && p.enabledByDefault)
      : all.filter((p) => this.isEnabled(p));
    return chosen.sort((a, b) => b.priority - a.priority || (a.source === b.source ? 0 : a.source === 'user' ? -1 : 1));
  }

  private async resolveIn(pack: ResolvedPack, archive: number, record: number): Promise<RgbaImage | null> {
    if (pack.kind === 'dfmod') {
      const bundle = await this.openBundle(pack);
      const tex = bundle ? await bundle.getDfuTexture(archive, record, 0) : null;
      return tex ? { width: tex.width, height: tex.height, rgba: tex.rgba } : null;
    }
    if (!pack.folderId) return null;
    const names = textureNameCandidates(archive, record, 0);
    let candidates = names;
    if (pack.kind === 'index-json') {
      const index = await this.loadIndex(pack);
      if (index) candidates = names.filter((n) => index.has(n.toLowerCase()));
    }
    for (const name of candidates) {
      const rel = pack.dir ? `${pack.dir}/${name}.png` : `${name}.png`;
      const bytes = await this.io.readFile(pack.folderId, rel);
      if (!bytes) continue;
      const img = await this.io.decodePng(bytes);
      if (img) return img;
    }
    return null;
  }

  /** Texture names one mod of a pack index lists; null means the index is unusable and loose lookup applies. */
  private loadIndex(pack: ResolvedPack): Promise<Set<string> | null> {
    const cacheKey = `${pack.folderId}:${pack.indexPath}:${pack.subDir ?? ''}`;
    let pending = this.indexCache.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        if (!pack.folderId || !pack.indexPath) return null;
        const bytes = await this.io.readFile(pack.folderId, pack.indexPath);
        if (!bytes) return null;
        const doc = JSON.parse(new TextDecoder().decode(bytes)) as { Mods?: unknown };
        const mods = Array.isArray(doc.Mods) ? (doc.Mods as Array<Record<string, unknown>>) : [];
        const want = pack.subDir ?? '.';
        const mod = mods.find((m) => m.dir === want) ?? (mods.length === 1 ? mods[0] : undefined);
        const textures = (mod?.index as { textures?: unknown } | undefined)?.textures;
        if (!Array.isArray(textures)) return null;
        const names = new Set<string>();
        for (const t of textures) {
          const name = Array.isArray(t) ? t[0] : t;
          if (typeof name === 'string') names.add(name.toLowerCase());
        }
        return names;
      })().catch(() => null);
      this.indexCache.set(cacheKey, pending);
    }
    return pending;
  }

  private openBundle(pack: ResolvedPack): Promise<UnityTextureBundle | null> {
    const ref = pack.fileRef;
    if (!ref) return Promise.resolve(null);
    const cacheKey = 'fileId' in ref ? pack.key : `${pack.key}:${ref.folderId}`;
    let pending = this.bundleCache.get(cacheKey);
    if (!pending) {
      pending = (async () => {
        const stat = await this.io.statFile(ref);
        if (!stat || stat.size <= 0) return null;
        return UnityTextureBundle.open({ size: stat.size, read: (offset, length) => this.io.readRange(ref, offset, length) });
      })().catch(() => null);
      this.bundleCache.set(cacheKey, pending);
    }
    return pending;
  }
}

/** Fork packs for a linked folder; older profiles without packs fall back to their loose textures folder. */
export function forkPacksFromProfile(profile: {
  texturePacks?: readonly ForkTexturePackSpec[];
  texturesRelDir: string | null;
} | null | undefined): readonly ForkTexturePackSpec[] {
  if (!profile) return [];
  if (profile.texturePacks?.length) return profile.texturePacks;
  if (!profile.texturesRelDir) return [];
  return [{ id: 'fork-textures', label: 'Fork Textures', kind: 'loose-dir', path: profile.texturesRelDir, enabledByDefault: true, priority: 100, source: 'fork' }];
}

/** Console and smoke-test handle exposed as `window.__astrolabeV2.texturePacks`. */
export interface TexturePackDebugApi {
  getState(): TexturePackState;
  setMode(mode: TexturePackMode): TexturePackState;
  togglePack(id: string, enabled: boolean): TexturePackState;
}

export function createTexturePackDebugApi(manager: TexturePackManager): TexturePackDebugApi {
  return {
    getState: () => manager.getState(),
    setMode: (mode) => {
      manager.setMode(mode);
      return manager.getState();
    },
    togglePack: (id, enabled) => {
      manager.togglePack(id, enabled);
      return manager.getState();
    },
  };
}
