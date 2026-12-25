import {
  createBlankDungeonDocument,
  createTwoRoomCryptFixture,
  ProjectStore,
  unpackAstrolabeProjectV4,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type AuthoringStageKind,
  type StageEnvironment,
} from '@astrolabe/core';
import {
  applyWorldDataInsert,
  buildInsertNodesFromWorldDataJson,
  createDocumentFromWorldDataJson,
  detectWorldDataJsonKind,
  rmbImportNotice,
} from '@astrolabe/spatial';
import type { CompileResult, TargetId } from '@astrolabe/targets';
import type { AssetSource } from '../assetSource.ts';
import { openAstrolabeFile } from '../desktopBridge.ts';
import { computeOverworldPrefetchArgs } from '../render/overworldTerrain.ts';
import type { WebGL2DungeonViewport } from '../webglViewport.ts';
import type { AutosaveManager, RecoveryOffer } from './autosave.ts';
import type { EditorSessionStore } from './editorSessionStore.ts';
import { confirmReplace, replaceWhenConfirmed } from './sessionGuards.ts';

export interface DocumentControllerHost {
  readonly store: ProjectStore;
  readonly assets: AssetSource;
  readonly renderer: WebGL2DungeonViewport;
  readonly autosave: AutosaveManager;
  readonly session: EditorSessionStore;
  compileResult: CompileResult | null;
  libraryOpen: boolean;
  minimapOpen: boolean;
  missingPopoverOpen: boolean;
  recoverySnapshot: RecoveryOffer | null;
  setLastDocId(id: string): void;
  getStagesSnapshot?(): { currentStage: { kind: AuthoringStageKind; environment: StageEnvironment } };
  replaceProjectState(raw: AstrolabeProjectV4 | AstrolabeDocument, label: string): void;
  cancelPlacement(silent?: boolean): void;
  syncUi(): void;
  showToast(msg: string): void;
}

/** Handles ARENA2 connection, document replacement, open dialogs, and session recovery. */
export class DocumentController {
  private readonly host: DocumentControllerHost;
  private forkListenerBound = false;

  constructor(host: DocumentControllerHost) {
    this.host = host;
  }

  private bindForkReady(): void {
    if (this.forkListenerBound) return;
    this.forkListenerBound = true;
    this.host.assets.forkGround.onDataReady(() => {
      this.host.renderer.invalidateScene();
      this.host.syncUi();
      this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    });
  }

  async connectArena2Auto(): Promise<boolean> {
    this.bindForkReady();
    let arena2Ok = false;
    try {
      arena2Ok = await this.host.assets.connectAuto();
    } catch {
      arena2Ok = false;
    }
    await this.host.assets.forks.init();
    const autoAttached = await this.host.assets.forks.autoAttachDetectedForks();
    if (!arena2Ok && autoAttached.length > 0) {
      try {
        arena2Ok = await this.host.assets.connectAuto();
      } catch {
        arena2Ok = false;
      }
    }
    const active = ['dfu', 'dfo', ...this.host.assets.forks.listAddedForks().map((f) => f.id)];
    void this.host.assets.forkGround.detectAllAuto(active);
    const bfEntry = autoAttached.find((f) => f.id === 'bunnyfall');
    const attachedBunnyfall = Boolean(bfEntry);
    const bfName = bfEntry?.folderName ?? this.host.assets.forkGround.getState('bunnyfall').folder?.name ?? '';
    const bfLabel = bfName ? `Bunnyfall (${bfName})` : 'Bunnyfall';
    if (arena2Ok) {
      this.host.renderer.invalidateScene();
      this.host.session.setAssetMode('arena2');
      this.host.syncUi();
      this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
      const suffix = attachedBunnyfall ? ` · Auto-linked ${bfLabel}` : '';
      this.host.showToast(
        `Mounted ARENA2 (${this.host.assets.listClassicDungeons().length} dungeons, ${this.host.assets.listClassicRdbBlockNames().length} blocks)${suffix}`,
      );
    } else if (attachedBunnyfall) {
      this.host.syncUi();
      this.host.showToast(`Auto-linked ${bfLabel}`);
    }
    return arena2Ok;
  }

  async autoDetectInstalls(): Promise<{ arena2: boolean; bunnyfall: boolean }> {
    this.bindForkReady();
    await this.host.assets.forks.init();
    const hadArena2 = this.host.assets.connected;
    let arena2Ok = hadArena2;
    if (!arena2Ok) {
      try {
        arena2Ok = await this.host.assets.connectAuto();
      } catch {
        arena2Ok = false;
      }
    }
    const autoAttached = await this.host.assets.forks.autoAttachDetectedForks({ includeDismissed: true });
    if (!arena2Ok && autoAttached.length > 0) {
      try {
        arena2Ok = await this.host.assets.connectAuto();
      } catch {
        arena2Ok = false;
      }
    }
    const active = ['dfu', 'dfo', ...this.host.assets.forks.listAddedForks().map((f) => f.id)];
    await this.host.assets.forkGround.detectAllAuto(active, true);
    const bfState = this.host.assets.forkGround.getState('bunnyfall');
    const bunnyfallOk = bfState.connected;
    const textureChanged = autoAttached.some((f) => this.host.assets.forkGround.getState(f.id).profile?.hasTextures);
    if (textureChanged) this.host.assets.clearDecodedTextureCache();
    if (arena2Ok && !hadArena2) {
      this.host.session.setAssetMode('arena2');
    }
    if (arena2Ok || autoAttached.length > 0 || textureChanged) {
      this.host.renderer.invalidateScene();
      this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    }
    this.host.syncUi();
    const a2Name = this.host.assets.folder?.name ?? '';
    const bfName = bfState.folder?.name ?? '';
    const a2Label = a2Name ? `ARENA2 (${a2Name})` : 'ARENA2';
    const bfLabel = bfName ? `Bunnyfall (${bfName})` : 'Bunnyfall';
    if (arena2Ok && bunnyfallOk) {
      this.host.showToast(`Auto-detected ${a2Label} and ${bfLabel}`);
    } else if (arena2Ok) {
      this.host.showToast(`Auto-detected ${a2Label}. Bunnyfall not found`);
    } else if (bunnyfallOk) {
      this.host.showToast(`Auto-detected ${bfLabel}. ARENA2 not found`);
    } else {
      this.host.showToast('ARENA2 and Bunnyfall not found in standard folders');
    }
    return { arena2: arena2Ok, bunnyfall: bunnyfallOk };
  }

  async connectArena2(): Promise<boolean> {
    let ok: boolean | null;
    try {
      ok = await this.host.assets.connectInteractive();
    } catch (err) {
      this.host.showToast(`Could not load ARENA2: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
    if (ok === null) return false;
    if (!ok) {
      this.host.showToast('BLOCKS.BSA and ARCH3D.BSA not found in this folder');
      return false;
    }
    this.host.renderer.invalidateScene();
    this.host.session.setAssetMode('arena2');
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    this.host.showToast(`Loaded ARENA2 (${this.host.assets.listClassicRdbBlockNames().length} RDB blocks)`);
    return true;
  }

  async ensureForkGroundReady(targetId: TargetId): Promise<void> {
    const doc = this.host.store.activeDoc;
    const cur = this.host.getStagesSnapshot?.().currentStage;
    const pf = computeOverworldPrefetchArgs(doc, cur?.kind ?? 'dungeon', cur?.environment ?? null);
    await this.host.assets.forkGround.ensurePixelReady(targetId, pf.px, pf.py, {
      arena2FolderId: this.host.assets.folder?.id ?? null,
      locationRect: pf.locationRect,
      climateType: pf.climateType,
    });
  }

  async connectForkFolder(targetId: TargetId): Promise<boolean> {
    this.bindForkReady();
    const ok = await this.host.assets.forkGround.connectInteractive(targetId);
    if (ok === null) return false;
    if (!ok) {
      this.host.showToast(`Could not link ${targetId.toUpperCase()} folder (check directory contents)`);
      return false;
    }
    if (targetId === 'dfu' || this.host.assets.forkGround.getState(targetId).profile?.hasTextures) {
      this.host.assets.clearDecodedTextureCache();
    }
    await this.ensureForkGroundReady(targetId);
    this.host.renderer.invalidateScene();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    this.host.showToast(this.host.assets.forkGround.getState(targetId).statusLabel);
    return true;
  }

  /** Replaces the whole session; blobs default to empty so nothing leaks between documents. */
  replaceLoadedDocument(
    doc: AstrolabeDocument | AstrolabeProjectV4,
    label: string,
    selectId: string | null,
    blobs: Record<string, Uint8Array> = {},
  ): void {
    const h = this.host;
    new ProjectStore(doc); // Throws on a document that cannot load, before the open project or its blobs change.
    h.session.leaveMode('walk');
    h.cancelPlacement(true);
    h.session.selectOnly(selectId);
    h.renderer.invalidateScene();
    h.assets.clearMissingAssets();
    h.missingPopoverOpen = false;
    h.store.blobs.replaceFromRecord(blobs);
    h.setLastDocId(doc.id);
    h.replaceProjectState(doc, label);
    h.renderer.frameDocument(h.store.activeDoc);
    h.libraryOpen = false;
    h.autosave.replaced(h.store.snapshot);
    h.syncUi();
    h.renderer.render(h.store.activeDoc, h.compileResult);
  }

  /** Asks first when unsaved work would be lost; every replacement below goes through here or confirmReplace. */
  private replace(run: () => void): void {
    replaceWhenConfirmed(this.host, run);
  }

  loadClassicDungeon(queryOrRegion: string | number, locationId?: number): boolean {
    const doc =
      typeof queryOrRegion === 'string'
        ? this.host.assets.loadClassicDungeonByName(queryOrRegion)
        : this.host.assets.loadClassicDungeonDocument(queryOrRegion, locationId ?? 0);
    if (!doc) return false;
    this.replace(() => {
      this.replaceLoadedDocument(doc, `Open ${doc.title}`, doc.focusNodeId || (doc.rootOrder[0] ?? null));
      this.host.showToast(`Opened ${doc.title}`);
    });
    return true;
  }

  loadClassicBlock(blockName: string): boolean {
    const doc = this.host.assets.loadClassicBlockDocument(blockName);
    if (!doc) return false;
    this.replace(() => {
      this.replaceLoadedDocument(doc, `Load ${blockName}`, doc.rootOrder[0] ?? null);
      this.host.showToast(`Opened ${blockName}`);
    });
    return true;
  }

  loadWoodcroftReliquary(): boolean {
    const doc = this.host.assets.loadWoodcroftReliquaryDocument();
    if (!doc) return false;
    this.replace(() => {
      this.replaceLoadedDocument(doc, 'Load Woodcroft Reliquary', doc.focusNodeId || (doc.rootOrder[0] ?? null));
      this.host.showToast('Loaded Woodcroft Reliquary (ARENA2)');
    });
    return true;
  }

  createNewBlankDungeon(): void {
    this.replace(() => {
      const blank = createBlankDungeonDocument({ assetMode: this.host.assets.connected ? 'arena2' : 'fallback' });
      this.replaceLoadedDocument(blank, 'New Blank Dungeon', null);
      this.host.minimapOpen = false;
      this.host.syncUi();
      this.host.showToast('Started new blank dungeon');
    });
  }

  loadTwoRoomCrypt(): void {
    this.replace(() => {
      const fixture = createTwoRoomCryptFixture();
      if (this.host.assets.connected) fixture.assetMode = 'arena2';
      this.replaceLoadedDocument(fixture, 'Reset Two-Room Crypt', null);
    });
  }

  async handleOpenAstrolabe(): Promise<void> {
    try {
      const file = await openAstrolabeFile();
      if (!file) return;
      await this.openAstrolabeBytes(file.data, file.name);
    } catch (err) {
      this.host.showToast(`Open failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Opens an astrolabe-doc/4 archive (or loose .RDB.json / .RMB.json WorldData file). */
  async openAstrolabeBytes(bytes: Uint8Array, name: string): Promise<void> {
    if (name.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as unknown;
      if (detectWorldDataJsonKind(parsed, name)) {
        if (await confirmReplace(this.host)) this.importWorldDataJson(parsed, name, 'new');
        return;
      }
    }
    const { project, blobs } = await unpackAstrolabeProjectV4(bytes);
    const entry = project.stages[project.entryStageId]!;
    if (!(await confirmReplace(this.host))) return;
    this.replaceLoadedDocument(project, `Open ${name}`, entry.focusNodeId ?? null, blobs.toRecord());
    this.host.showToast(project.stageOrder.length > 1 ? `Opened ${name} (${project.stageOrder.length} stages)` : `Opened ${name}`);
  }

  /** The import entry for UI callers. Returns null when a replacing import waits for the user to confirm. */
  requestWorldDataImport(
    raw: unknown,
    filename: string,
    mode: 'new' | 'insert',
    opts?: { gridX?: number; gridZ?: number },
  ): ReturnType<DocumentController['importWorldDataJson']> | null {
    const answer = mode === 'new' ? confirmReplace(this.host) : true;
    if (answer === true) return this.importWorldDataJson(raw, filename, mode, opts);
    void answer
      .then((ok) => (ok ? this.importWorldDataJson(raw, filename, mode, opts) : undefined))
      .catch((err) => this.host.showToast(`Import failed: ${err instanceof Error ? err.message : String(err)}`));
    return null;
  }

  private rmbNotice(blockName: string): string {
    return rmbImportNotice(blockName, this.host.assets.getBlocksBsa()?.findByName(blockName) !== undefined);
  }

  importWorldDataJson(
    raw: unknown,
    filename: string,
    mode: 'new' | 'insert',
    opts?: { gridX?: number; gridZ?: number },
  ): { kind: 'rdb' | 'rmb'; blockName: string; rootNodeId: string } {
    if (mode === 'new') {
      const built = createDocumentFromWorldDataJson(raw, filename);
      if (this.host.assets.connected) built.doc.assetMode = 'arena2';
      const isRmb = built.kind === 'rmb';
      if (isRmb && this.host.assets.connected) this.host.session.setAssetMode('arena2');
      this.replaceLoadedDocument(isRmb ? built.project : built.doc, `Import ${built.blockName}`, built.doc.rootOrder[0] ?? null, isRmb ? { [built.asset.hash]: built.asset.bytes } : {});
      if (isRmb) this.host.showToast(this.rmbNotice(built.blockName));
      else this.host.showToast(`Opened ${built.blockName} (${built.kind.toUpperCase()} JSON)`);
      return { kind: built.kind, blockName: built.blockName, rootNodeId: built.doc.rootOrder[0] ?? '' };
    }
    const inserted = buildInsertNodesFromWorldDataJson(raw, filename, this.host.store.activeDoc, { ...opts, skybox: this.host.store.currentStage.environment.atmosphere.skybox });
    if (inserted.kind === 'rmb') this.host.store.blobs.putSyncHash(inserted.asset.hash, inserted.asset.bytes);
    this.host.store.transact(`Insert ${inserted.blockName}`, (doc) => applyWorldDataInsert(doc, inserted));
    this.host.session.setSelection([inserted.rootNode.id], inserted.rootNode.id);
    this.host.renderer.invalidateScene();
    this.host.renderer.focusOnNode(inserted.rootNode);
    this.host.syncUi();
    if (inserted.kind === 'rmb') this.host.showToast(this.rmbNotice(inserted.blockName));
    else this.host.showToast(`Inserted ${inserted.blockName} (${inserted.kind.toUpperCase()} JSON)`);
    return { kind: inserted.kind, blockName: inserted.blockName, rootNodeId: inserted.rootNode.id };
  }

  /** Restores only when every blob is present; the recovery slot goes away once the live slot holds the work. */
  async recoverAutosave(): Promise<void> {
    const h = this.host;
    const snap = h.recoverySnapshot;
    if (!snap) return;
    try {
      const project = await h.autosave.loadRecoveryProject(snap);
      const blobs = await h.autosave.loadRecoveryBlobs(project, snap.blobKey);
      if (!(await confirmReplace(h))) return;
      const entry = project.stages[project.entryStageId]!;
      this.replaceLoadedDocument(project, `Recover ${project.title}`, entry.focusNodeId ?? null, blobs);
      h.autosave.markUnsaved();
      const written = h.autosave.flushSave(h.store.snapshot, (hash) => h.store.blobs.get(hash));
      await h.autosave.settled();
      if (written && h.autosave.lastError === null) h.autosave.dismissRecovery(snap);
      h.recoverySnapshot = h.autosave.nextRecovery();
      h.syncUi();
      h.showToast(`Restored autosave (${project.title})`);
    } catch (err) {
      h.showToast(`Recovery failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  dismissAutosave(): void {
    const h = this.host;
    if (h.recoverySnapshot) h.autosave.dismissRecovery(h.recoverySnapshot);
    h.recoverySnapshot = h.autosave.nextRecovery();
    h.syncUi();
  }
}

/** Binds drops on the viewport: .astrolabe archives, loose .RDB.json and .RMB.json blocks, and meshes. */
export function bindViewportFileDrop(
  targetEl: HTMLElement | null,
  docCtrl: DocumentController,
  host: {
    store: ProjectStore;
    showToast: (msg: string) => void;
    importCustomMeshFile: (name: string, bytes: Uint8Array) => Promise<unknown>;
  },
): void {
  if (!targetEl) return;
  targetEl.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  targetEl.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const low = file.name.toLowerCase();
    e.preventDefault();
    const isMesh = /\.(obj|glb|gltf)$/.test(low);
    if (!isMesh && !/\.(astrolabe|zip|json)$/.test(low)) {
      host.showToast(`Cannot import ${file.name}. Drop a .astrolabe, .zip, .json, .obj, or .glb file.`);
      return;
    }
    void (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isMesh) {
          await host.importCustomMeshFile(file.name, bytes);
          return;
        }
        if (!low.endsWith('.json')) {
          await docCtrl.openAstrolabeBytes(bytes, file.name);
          return;
        }
        const parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as unknown;
        if (!detectWorldDataJsonKind(parsed, file.name)) {
          host.showToast(`Ignored ${file.name}: not a recognized .RDB.json or .RMB.json block.`);
          return;
        }
        const empty = Object.keys(host.store.activeDoc.nodes).length === 0;
        const mode: 'new' | 'insert' = empty || e.shiftKey ? 'new' : 'insert';
        docCtrl.requestWorldDataImport(parsed, file.name, mode);
      } catch (err) {
        host.showToast(`${isMesh ? 'Mesh import' : 'Drop'} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
  });
}
