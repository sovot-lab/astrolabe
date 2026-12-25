/**
 * The desktop bridge contract: the only way the client reaches the machine (folders, files,
 * settings, version, and fork workers). Nothing else in the client calls Electron APIs directly.
 */
import type { ForkHookCompileRequest, ForkTexturePackSpec } from '@astrolabe/targets';

export interface FileFilter {
  readonly name: string;
  /** Extensions without the dot, for example ['json']. */
  readonly extensions: readonly string[];
}

export interface FolderRef {
  /**
   * What the platform calls the folder in later calls (listFolder, readFolderFile,
   * writeFolderFile). The full path on the desktop; a session token in the browser.
   */
  readonly id: string;
  /** Folder name for display. */
  readonly name: string;
  /** Full path on the desktop; null in the browser, which gives no paths. */
  readonly path: string | null;
}

export interface OpenFileOptions {
  readonly title?: string;
  readonly filters?: readonly FileFilter[];
}

export interface OpenedFile {
  readonly name: string;
  readonly path: string | null;
  readonly data: Uint8Array;
}

export interface SaveFileOptions {
  readonly title?: string;
  readonly suggestedName: string;
  readonly filters?: readonly FileFilter[];
  readonly data: Uint8Array | string;
}

export interface SavedFile {
  readonly name: string;
  readonly path: string | null;
}

export type AppSettings = Record<string, unknown>;

export interface FolderEntry {
  readonly name: string;
  readonly kind: 'file' | 'folder';
}

/** How a chosen folder may be used: the ARENA2 folder is only read; project folders are written. */
export type FolderAccess = 'read' | 'readwrite';

/** Capabilities detected inside a linked fork game directory. */
export interface ForkDirProfile {
  readonly targetId: string;
  readonly valid: boolean;
  readonly hasErosion: boolean;
  readonly hasRivers: boolean;
  readonly hasLandforms: boolean;
  readonly hasTerrainGen: boolean;
  readonly hasTextures: boolean;
  readonly erosionRelDir: string | null;
  readonly riversRelPath: string | null;
  readonly texturesRelDir: string | null;
  /** Texture packs found at known paths or declared by an astrolabe-fork/1 manifest. */
  readonly texturePacks?: readonly ForkTexturePackSpec[];
  readonly summary: string;
}

/** A .dfmod file the user granted; read only through byte ranges by its opaque id. */
export interface GrantedPackFile {
  readonly id: string;
  readonly name: string;
  readonly size: number;
}

/** Names a range-readable file: a granted .dfmod, or a file inside a granted fork folder. */
export type PackFileRef = { readonly fileId: string } | { readonly folderId: string; readonly relativePath: string };

export interface DiscoveredForkCandidate {
  readonly id: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly baseRuntime: 'bunnyfall' | 'dfu' | 'dfo';
  readonly dir: string;
  readonly folderName: string;
  readonly source: 'manifest' | 'detected' | 'custom';
  readonly summary: string;
  readonly hasTerrainHook: boolean;
  readonly hasCompilerHook: boolean;
}

export interface ForkInspectionResult {
  readonly valid: boolean;
  readonly error?: string;
  readonly source?: 'manifest' | 'detected' | 'custom';
  readonly id?: string;
  readonly name?: string;
  readonly shortLabel?: string;
  readonly baseRuntime?: 'bunnyfall' | 'dfu' | 'dfo';
  readonly hooks?: {
    readonly terrainAdapter?: string;
    readonly compilerAdapter?: string;
    readonly terrainCommand?: readonly string[];
    readonly compilerCommand?: readonly string[];
    readonly texturesDir?: string;
    readonly erosionDir?: string;
    readonly riversFile?: string;
    readonly exportSubdir?: string;
    readonly texturePacks?: readonly ForkTexturePackSpec[];
  };
  readonly texturePacks?: readonly ForkTexturePackSpec[];
  readonly texturePackErrors?: readonly string[];
  readonly hasCompilerHook?: boolean;
  readonly profile?: ForkDirProfile;
}

/** Exact pixel heightmap, tilemap, river mask, and foliage returned by a linked fork's terrainGen. */
export interface LiveForkTerrainResult {
  readonly ok: boolean;
  readonly samples?: Float32Array;
  readonly tilemap?: Uint8Array;
  readonly waterMask?: Uint8Array | null;
  readonly avg?: number;
  readonly naturePacked?: Float32Array;
  readonly worldClimate?: number;
  readonly hasErosion?: boolean;
  readonly hasRivers?: boolean;
  readonly hasRoads?: boolean;
  readonly engine?: 'live-fork-worker';
  readonly error?: string;
}

export interface LiveForkCompileResult {
  readonly ok: boolean;
  readonly result?: {
    readonly target: string;
    readonly label: string;
    readonly files: ReadonlyArray<{ path: string; mime: string; bytes: Uint8Array }>;
    readonly diagnostics: unknown[];
    readonly ledger: unknown[];
    readonly summary: unknown;
    readonly manifest: Record<string, unknown>;
  };
  readonly error?: string;
}

/** The object the desktop preload script puts on `window` (see packages/desktop/preload.cjs). */
export interface DesktopBridge {
  readonly kind: 'desktop';
  openFolder(title?: string, access?: FolderAccess): Promise<FolderRef | null>;
  openFile(options?: OpenFileOptions): Promise<OpenedFile | null>;
  saveFile(options: SaveFileOptions): Promise<SavedFile | null>;
  readSettings(): Promise<AppSettings>;
  writeSettings(settings: AppSettings): Promise<void>;
  folderAvailable(folderId: string): Promise<boolean>;
  listFolder(folderId: string, relativePath?: string): Promise<FolderEntry[]>;
  readFolderFile(folderId: string, relativePath: string): Promise<Uint8Array | null>;
  writeFolderFile(folderId: string, relativePath: string, data: Uint8Array | string): Promise<void>;
  removeFolderFile(folderId: string, relativePath: string): Promise<boolean>;
  appVersion(): Promise<string>;
  /** Tells the shell whether closing the window would lose work. */
  setUnsaved?(unsaved: boolean): Promise<void>;
  /** Writes page storage to disk now, so an autosave survives a hard kill. */
  flushStorage?(): Promise<void>;
  /** Finds an ARENA2 folder in the standard install places and opens it read-only, or null. */
  detectArena2(): Promise<FolderRef | null>;
  /** Reopens this granted folder at the next launch. */
  rememberFolder?(kind: string, folderId: string): Promise<boolean>;
  /** Finds and inspects a local game install folder for a target fork. */
  detectForkDir?(targetId: string): Promise<{ folder: FolderRef; profile: ForkDirProfile } | null>;
  /** Inspects a granted fork game directory for live ground capabilities. */
  inspectForkDir?(folderId: string, targetId: string): Promise<ForkDirProfile | null>;
  /** Lists nearby unadded forks detected on disk without executing any hooks. */
  discoverNearbyForks?(): Promise<DiscoveredForkCandidate[]>;
  /** Grants read-only access to a previously discovered fork directory. */
  grantDetectedFork?(dir: string): Promise<{ folder: FolderRef; inspection: ForkInspectionResult } | null>;
  /** Inspects any granted directory for an astrolabe-fork.json manifest or fork signature. */
  inspectAnyForkDir?(folderId: string): Promise<ForkInspectionResult>;
  /** Executes a linked fork's live terrainGen module or hook in the background worker. */
  sampleForkTerrain?(opts: {
    targetId: string;
    forkFolderId: string;
    arena2FolderId: string;
    px: number;
    py: number;
    hasLocation: boolean;
    locationRect?: { xMin: number; xMax: number; yMin: number; yMax: number } | null;
    climateType?: number;
  }): Promise<LiveForkTerrainResult>;
  /** Executes a linked fork's external compiler hook in the background worker. */
  compileForkHook?(opts: {
    forkFolderId: string;
    request: ForkHookCompileRequest;
  }): Promise<LiveForkCompileResult>;
  /** Lets the user choose a loose PNG texture pack folder and grants it read-only. */
  openTexturePackDir?(title?: string): Promise<FolderRef | null>;
  /** Lets the user choose a .dfmod file; returns its granted handle without reading the file. */
  openDfmodFile?(): Promise<GrantedPackFile | null>;
  /** Revokes a granted .dfmod handle. */
  forgetPackFile?(fileId: string): Promise<boolean>;
  /** Name and byte size of a granted .dfmod or a file inside a granted folder, or null when missing. */
  statPackFile?(ref: PackFileRef): Promise<{ name: string; size: number } | null>;
  /** Reads a byte range (length capped by the desktop) from a granted .dfmod. */
  readPackRange?(fileId: string, offset: number, length: number): Promise<Uint8Array>;
  /** Reads a byte range (length capped by the desktop) from a file inside a granted fork folder. */
  readForkRange?(folderId: string, relativePath: string, offset: number, length: number): Promise<Uint8Array>;
  /** Captures the rendered Electron window as PNG when running inside desktop shell. */
  captureWindow?(): Promise<{ ok: boolean; mime?: 'image/png'; dataBase64?: string; width?: number; height?: number; error?: string }>;
}

export const DESKTOP_BRIDGE_NAME = 'astrolabePlatform';
