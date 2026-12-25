import {
  migrateDocumentToV4,
  BlobStore,
  packAstrolabeProjectV4,
  writeStoredArchiveZip,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import { getTargetProfile, type CompileInput, type CompileOptions, type CompileResult, type TargetId, type TargetProfile } from '@astrolabe/targets';
import { exportTargetToFolder, isDesktopRuntime, saveAstrolabeFile, saveZipFile } from '../desktopBridge.ts';
import type { AutosaveManager, AutosaveSnapshot } from './autosave.ts';

export interface ExportControllerHost {
  applyCompileResult(res: CompileResult): void;
  showToast(msg: string): void;
  syncUi(): void;
  currentProject?(): AstrolabeProjectV4;
}

/** The single .astrolabe writer: always astrolabe-doc/4, migrating the active document when no project is supplied. */
export function buildAstrolabeArchive(
  doc: AstrolabeDocument,
  blobs: BlobStore | Record<string, Uint8Array>,
  projectSnapshot?: AstrolabeProjectV4,
): Promise<Uint8Array> {
  return packAstrolabeProjectV4(projectSnapshot ?? migrateDocumentToV4(doc), blobs);
}

export type CompileFn = (target: TargetId, input: CompileInput, options?: CompileOptions) => Promise<CompileResult>;

/** Coordinates revision-guarded target compilation, folder export, and ZIP/Astrolabe packaging. */
export class ExportController {
  private readonly host: ExportControllerHost;
  private readonly compileFn: CompileFn;
  private compileSeq = 0;
  private lastCompileKey: string | null = null;
  /** Relinking or updating a fork registers a new profile object, which makes the last result stale. */
  private lastProfile: TargetProfile | null = null;

  constructor(
    host: ExportControllerHost,
    compileFn: CompileFn = (t, d, o) => getTargetProfile(t).compile(d, o),
  ) {
    this.host = host;
    this.compileFn = compileFn;
  }

  private compileKey(target: TargetId, stageId?: string, docRevision?: number): string | null {
    return docRevision === undefined ? null : `${target}|${stageId ?? ''}|${docRevision}`;
  }

  /** Compiles a project stage (or a document) and commits the result only if no newer revision started meanwhile. */
  async recompile(target: TargetId, input: CompileInput, options?: CompileOptions, docRevision?: number): Promise<boolean> {
    const seq = ++this.compileSeq;
    const profile = getTargetProfile(target);
    const result = await this.compileFn(target, input, options);
    if (seq !== this.compileSeq) return false;
    this.lastCompileKey = this.compileKey(target, options?.stageId, docRevision);
    this.lastProfile = profile;
    this.host.applyCompileResult(result);
    return true;
  }

  /** The single entry for Save and Export: failures become an error toast instead of an unhandled rejection. */
  async triggerExport(...args: Parameters<ExportController['runExport']>): Promise<void> {
    try {
      await this.runExport(...args);
    } catch (err) {
      this.host.showToast(`${args[0] === 'astrolabe' ? 'Save' : 'Export'} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async runExport(
    kind: 'astrolabe' | 'target',
    doc: AstrolabeDocument,
    target: TargetId,
    blobs: BlobStore | Record<string, Uint8Array>,
    compileResult: CompileResult | null,
    autosave: AutosaveManager,
    onSaved: () => void,
    projectSnapshot?: AstrolabeProjectV4,
    currentStageId?: string,
    docRevision?: number,
  ): Promise<void> {
    if (kind === 'astrolabe') {
      const epoch = autosave.epoch;
      const bytes = await buildAstrolabeArchive(doc, blobs, projectSnapshot);
      const name = `${doc.id}.astrolabe`;
      const saved = await saveAstrolabeFile(name, bytes);
      if (saved === 'cancelled') return;
      if (saved) {
        // Only what went into the file is saved. Later edits, or a project opened meanwhile, keep their state.
        if (autosave.epoch === epoch) {
          const current = this.host.currentProject?.() ?? projectSnapshot;
          if (projectSnapshot) autosave.markSaved(projectSnapshot);
          if (current === projectSnapshot) autosave.markClean();
        }
        onSaved();
        this.host.syncUi();
        this.host.showToast(`Saved ${saved.name}`);
        return;
      }
      this.downloadBlob(name, bytes);
      return;
    }

    const expectedKey = this.compileKey(target, currentStageId, docRevision);
    const cacheFresh =
      compileResult !== null &&
      compileResult.target === target &&
      (expectedKey === null || (this.lastCompileKey === expectedKey && this.lastProfile === getTargetProfile(target)));
    const res = cacheFresh
      ? compileResult
      : await this.compileFn(target, projectSnapshot ?? doc, { stageId: currentStageId, assetMode: doc.assetMode, getBlob: (hash) => (blobs instanceof BlobStore ? blobs.get(hash) : blobs[hash]) });
    const hookFailed = res.diagnostics.find((d) => d.severity === 'error' && d.code === 'FORK_HOOK_FAILED');
    if (hookFailed || res.files.length === 0) {
      this.host.showToast(hookFailed ? `Export aborted: ${hookFailed.message}` : 'Export aborted: target produced zero files.');
      return;
    }
    if (isDesktopRuntime()) {
      const folderExport = await exportTargetToFolder(res.files, { projectId: projectSnapshot?.id ?? doc.id, target });
      if (folderExport === 'cancelled') return;
      if (folderExport) {
        const cleanedNote = folderExport.removed > 0 ? ` (removed ${folderExport.removed} stale)` : '';
        const { kept } = folderExport;
        const more = kept.length > 3 ? ` and ${kept.length - 3} more` : '';
        const keptNote = kept.length > 0 ? `. Kept older files that could not be confirmed as unchanged exports of this project: ${kept.slice(0, 3).join(', ')}${more}` : '';
        this.host.showToast(`Exported ${folderExport.written} files to ${folderExport.folder.name}${cleanedNote}${keptNote}`);
        return;
      }
    }
    const zipBytes = writeStoredArchiveZip(res.files.map((f) => ({ name: f.path, data: f.bytes })));
    const name = `${doc.id}-${target}.zip`;
    const saved = await saveZipFile(name, zipBytes);
    if (saved === 'cancelled') return;
    if (saved) {
      this.host.showToast(`Saved ${saved.name}`);
      return;
    }
    this.downloadBlob(name, zipBytes);
  }

  downloadBlob(filename: string, bytes: Uint8Array): void {
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    this.host.showToast(`Packaged ${filename} (${bytes.byteLength} bytes)`);
  }
}

export type { AutosaveSnapshot };
