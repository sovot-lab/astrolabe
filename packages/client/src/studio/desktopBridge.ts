import { sha256Hex } from '@astrolabe/core';
import type { CompiledOutputFile, ForkHookCompileRequest } from '@astrolabe/targets';
import {
  DESKTOP_BRIDGE_NAME,
  type AppSettings,
  type DesktopBridge,
  type DiscoveredForkCandidate,
  type FolderEntry,
  type FolderRef,
  type ForkDirProfile,
  type GrantedPackFile,
  type PackFileRef,
  type ForkInspectionResult,
  type LiveForkCompileResult,
  type LiveForkTerrainResult,
  type OpenedFile,
  type SavedFile,
} from '../platform/types.ts';
import {
  exportPathKey,
  exportPlatform,
  planExportCleanup,
  readExportManifest,
  type ExportManifestFile,
  type ExportOwner,
  type ExportPlatform,
} from './app/exportPaths.ts';

const EXPORT_MANIFEST_NAME = '.astrolabe-export-manifest.json';

export interface ExportFolderIo {
  read(relativePath: string): Promise<Uint8Array | null>;
  write(relativePath: string, data: Uint8Array | string): Promise<void>;
  remove(relativePath: string): Promise<boolean>;
}

function getBridge(): DesktopBridge | null {
  const candidate = (window as unknown as Record<string, unknown>)[DESKTOP_BRIDGE_NAME];
  if (candidate && typeof candidate === 'object' && (candidate as { kind?: unknown }).kind === 'desktop') {
    return candidate as DesktopBridge;
  }
  return null;
}

export function isDesktopRuntime(): boolean {
  return getBridge() !== null;
}

export function reportUnsavedState(unsaved: boolean): void {
  void getBridge()?.setUnsaved?.(unsaved)?.catch(() => undefined);
}

export function flushDesktopStorage(): void {
  void getBridge()?.flushStorage?.()?.catch(() => undefined);
}

export async function folderAvailable(folderId: string): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge) return false;
  return bridge.folderAvailable(folderId);
}

export async function detectArena2Folder(): Promise<FolderRef | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  return bridge.detectArena2();
}

/** Asks the shell to reopen a chosen folder at the next launch; failing to is not fatal. */
export async function rememberFolder(kind: string, folderId: string): Promise<void> {
  try {
    await getBridge()?.rememberFolder?.(kind, folderId);
  } catch {
    // The folder stays usable for this session.
  }
}

export async function openArena2Folder(): Promise<FolderRef | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  return bridge.openFolder('Select Daggerfall ARENA2 Folder', 'read');
}

export async function listArena2Entries(folderId: string): Promise<FolderEntry[]> {
  const bridge = getBridge();
  if (!bridge) return [];
  return bridge.listFolder(folderId, '');
}

export async function readArena2File(folderId: string, name: string): Promise<Uint8Array | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  return bridge.readFolderFile(folderId, name);
}

export async function detectForkFolder(
  targetId: string,
): Promise<{ folder: FolderRef; profile: ForkDirProfile } | null> {
  const bridge = getBridge();
  if (!bridge?.detectForkDir) return null;
  return bridge.detectForkDir(targetId);
}

export async function openForkFolder(targetLabel = 'Fork'): Promise<FolderRef | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  return bridge.openFolder(`Select ${targetLabel} Folder`, 'read');
}

export async function inspectForkFolder(
  folderId: string,
  targetId: string,
): Promise<ForkDirProfile | null> {
  const bridge = getBridge();
  if (!bridge?.inspectForkDir) return null;
  return bridge.inspectForkDir(folderId, targetId);
}

export async function discoverNearbyForks(): Promise<DiscoveredForkCandidate[]> {
  const bridge = getBridge();
  if (!bridge?.discoverNearbyForks) return [];
  return bridge.discoverNearbyForks();
}

export async function grantDetectedFork(
  dir: string,
): Promise<{ folder: FolderRef; inspection: ForkInspectionResult } | null> {
  const bridge = getBridge();
  if (!bridge?.grantDetectedFork) return null;
  return bridge.grantDetectedFork(dir);
}

export async function inspectAnyForkFolder(folderId: string): Promise<ForkInspectionResult | null> {
  const bridge = getBridge();
  if (!bridge?.inspectAnyForkDir) return null;
  return bridge.inspectAnyForkDir(folderId);
}

export async function sampleForkTerrain(opts: {
  targetId: string;
  forkFolderId: string;
  arena2FolderId: string;
  px: number;
  py: number;
  hasLocation: boolean;
  locationRect?: { xMin: number; xMax: number; yMin: number; yMax: number } | null;
  climateType?: number;
}): Promise<LiveForkTerrainResult> {
  const bridge = getBridge();
  if (!bridge?.sampleForkTerrain) return { ok: false, error: 'Live fork worker unavailable' };
  return bridge.sampleForkTerrain(opts);
}

/** Sends an astrolabe-hook-compile/1 request to the linked fork's compiler hook in the desktop worker. */
export async function compileForkViaHook(opts: {
  forkFolderId: string;
  request: ForkHookCompileRequest;
}): Promise<LiveForkCompileResult> {
  const bridge = getBridge();
  if (!bridge?.compileForkHook) return { ok: false, error: 'Fork compiler hook unavailable' };
  return bridge.compileForkHook(opts);
}

export async function readForkFile(folderId: string, relativePath: string): Promise<Uint8Array | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  return bridge.readFolderFile(folderId, relativePath);
}

/** Opens a user-chosen loose PNG texture pack folder read-only. */
export async function openTexturePackFolder(): Promise<FolderRef | null> {
  const bridge = getBridge();
  if (!bridge?.openTexturePackDir) return null;
  return bridge.openTexturePackDir('Choose a Loose PNG Texture Pack Folder');
}

/** Opens a user-chosen .dfmod file as a granted handle (name, id, and byte size; no bulk read). */
export async function openDfmodPackFile(): Promise<GrantedPackFile | null> {
  const bridge = getBridge();
  if (!bridge?.openDfmodFile) return null;
  return bridge.openDfmodFile();
}

export async function forgetDfmodPackFile(fileId: string): Promise<boolean> {
  const bridge = getBridge();
  if (!bridge?.forgetPackFile) return false;
  return bridge.forgetPackFile(fileId);
}

export async function statPackFile(ref: PackFileRef): Promise<{ name: string; size: number } | null> {
  const bridge = getBridge();
  if (!bridge?.statPackFile) return null;
  return bridge.statPackFile(ref);
}

/** Reads one byte range of a granted .dfmod or a fork file; the desktop caps each read. */
export async function readPackFileRange(ref: PackFileRef, offset: number, length: number): Promise<Uint8Array> {
  const bridge = getBridge();
  if ('fileId' in ref) {
    if (!bridge?.readPackRange) throw new Error('Range reads need the desktop app');
    return bridge.readPackRange(ref.fileId, offset, length);
  }
  if (!bridge?.readForkRange) throw new Error('Range reads need the desktop app');
  return bridge.readForkRange(ref.folderId, ref.relativePath, offset, length);
}

export async function readDesktopSettings(): Promise<AppSettings> {
  const bridge = getBridge();
  if (!bridge) return {};
  return bridge.readSettings();
}

export async function writeDesktopSettings(settings: AppSettings): Promise<void> {
  const bridge = getBridge();
  if (!bridge) return;
  await bridge.writeSettings(settings);
}

let settingsQueue: Promise<unknown> = Promise.resolve();

/**
 * Sets one settings key. Updates run one at a time, so no module overwrites another's change, and a
 * failed read writes nothing, so the other keys survive.
 */
export function updateDesktopSettings(
  key: string,
  value: unknown,
  io: { read(): Promise<AppSettings>; write(settings: AppSettings): Promise<void> } = { read: readDesktopSettings, write: writeDesktopSettings },
): Promise<void> {
  const run = settingsQueue.then(async () => io.write({ ...(await io.read()), [key]: value }));
  settingsQueue = run.catch(() => undefined);
  return run;
}

/** The browser build's file picker. Resolves null on cancel. Must run inside a user gesture. */
function pickBrowserFile(accept: string): Promise<OpenedFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.style.display = 'none';
    const done = (): File | undefined => {
      input.remove();
      return input.files?.[0];
    };
    input.oncancel = () => {
      done();
      resolve(null);
    };
    input.onchange = () => {
      const file = done();
      if (!file) return resolve(null);
      file.arrayBuffer().then((buf) => resolve({ name: file.name, path: file.name, data: new Uint8Array(buf) }), reject);
    };
    document.body.appendChild(input);
    input.click();
  });
}

export async function openAstrolabeFile(): Promise<OpenedFile | null> {
  const bridge = getBridge();
  if (!bridge) return pickBrowserFile('.astrolabe,.zip,.json');
  return bridge.openFile({
    title: 'Open Astrolabe Archive or WorldData JSON',
    filters: [{ name: 'Astrolabe or WorldData', extensions: ['astrolabe', 'zip', 'json'] }],
  });
}

/** Null means there is no desktop shell. */
export async function openWorldDataJsonFile(): Promise<OpenedFile | 'cancelled' | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  return (await bridge.openFile({
    title: 'Import WorldData .RDB.json or .RMB.json',
    filters: [{ name: 'WorldData JSON', extensions: ['json'] }],
  })) ?? 'cancelled';
}

export async function saveAstrolabeFile(suggestedName: string, data: Uint8Array): Promise<SavedFile | 'cancelled' | null> {
  const bridge = getBridge();
  if (bridge) {
    return (await bridge.saveFile({
      title: 'Save Astrolabe Archive',
      suggestedName,
      filters: [{ name: 'Astrolabe Archive', extensions: ['astrolabe'] }],
      data,
    })) ?? 'cancelled';
  }
  return null;
}

export async function saveZipFile(suggestedName: string, data: Uint8Array): Promise<SavedFile | 'cancelled' | null> {
  const bridge = getBridge();
  if (bridge) {
    return (await bridge.saveFile({
      title: 'Save Target Export ZIP',
      suggestedName,
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
      data,
    })) ?? 'cancelled';
  }
  return null;
}

/**
 * Writes target export files FIRST and removes stale files only after all replacement writes succeed.
 * A stale file goes only if this project and target wrote it and its bytes are unchanged; `kept`
 * names the older files left in place because that could not be proven.
 */
export async function exportFilesWithManifestCleanup(
  io: ExportFolderIo,
  files: readonly CompiledOutputFile[],
  platform: ExportPlatform = exportPlatform(),
  owner: ExportOwner = { projectId: '', target: '' },
): Promise<{ written: number; removed: number; kept: string[] }> {
  if (files.length === 0) {
    throw new Error('Refusing to export zero files and clear prior export manifest.');
  }
  const nextPaths = files.map((f) => f.path);
  planExportCleanup(nextPaths, [], platform);

  let rawPrev: Uint8Array | null = null;
  try {
    rawPrev = await io.read(EXPORT_MANIFEST_NAME);
  } catch {
    // An unreadable manifest proves nothing, so nothing it named is removed.
  }
  const prev = readExportManifest(rawPrev);
  const isMine = (r: ExportOwner) => r.projectId === owner.projectId && r.target === owner.target;
  const others = prev.exports.filter((r) => !isMine(r));
  const claimed = new Set(others.flatMap((r) => r.files.map((f) => exportPathKey(f.path, platform))));
  const mine = new Map(prev.exports.filter(isMine).flatMap((r) => r.files.map((f) => [f.path, f.sha256] as const)));
  const stale = planExportCleanup(nextPaths, [...new Set([...mine.keys(), ...prev.unproven])], platform);

  const record = { ...owner, files: [] as Array<{ path: string; sha256: string }> };
  for (const file of files) {
    await io.write(file.path, file.bytes);
    record.files.push({ path: file.path, sha256: await sha256Hex(file.bytes) });
  }
  const nextManifest: ExportManifestFile = { version: 2, exports: [...others, record] };
  await io.write(EXPORT_MANIFEST_NAME, JSON.stringify(nextManifest, null, 2) + '\n');

  let removed = 0;
  const kept: string[] = [];
  for (const oldPath of stale) {
    if (claimed.has(exportPathKey(oldPath, platform))) continue;
    try {
      const bytes = await io.read(oldPath);
      if (!bytes) continue;
      if (mine.get(oldPath) !== (await sha256Hex(bytes))) kept.push(oldPath);
      else if (await io.remove(oldPath)) removed++;
    } catch {
      // Cleanup is best effort once the replacement manifest is committed.
      kept.push(oldPath);
    }
  }
  return { written: files.length, removed, kept };
}

export async function captureDesktopWindowPng(): Promise<{
  ok: boolean;
  mime?: 'image/png';
  dataBase64?: string;
  width?: number;
  height?: number;
  error?: string;
}> {
  const bridge = getBridge();
  if (!bridge || typeof bridge.captureWindow !== 'function') {
    return { ok: false, error: 'Desktop window capture unavailable outside Electron shell' };
  }
  return bridge.captureWindow();
}

export async function exportTargetToFolder(
  files: readonly CompiledOutputFile[],
  owner: ExportOwner,
): Promise<{ folder: FolderRef; written: number; removed: number; kept: string[] } | 'cancelled' | null> {
  const bridge = getBridge();
  if (!bridge) return null;
  const folder = await bridge.openFolder('Choose Export Destination Folder', 'readwrite');
  if (!folder) return 'cancelled';
  const res = await exportFilesWithManifestCleanup(
    {
      read: (rel) => bridge.readFolderFile(folder.id, rel),
      write: (rel, data) => bridge.writeFolderFile(folder.id, rel, data),
      remove: (rel) => bridge.removeFolderFile(folder.id, rel),
    },
    files,
    exportPlatform(),
    owner,
  );
  return { folder, ...res };
}
