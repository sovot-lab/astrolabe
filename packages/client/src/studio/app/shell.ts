import {
  buildPrimMesh,
  createBlankDungeonDocument,
  ProjectStore,
  serializeClipboardSubtrees, withPayloadBlobs,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type AuthoringStageKind,
  type ClassicPinComponent,
  type ClipboardPayload,
  type DocComponent,
  type DocNode,
  type EdgeAxis,
  type StageAmbientZone,
  type StageEnvironment,
  type StageGround,
  type StageLiquidPlane,
  type Vec3,
  type WaypointPathComponent,
} from '@astrolabe/core';
import { promoteClassicPinToSet } from '@astrolabe/spatial';
import { type CompileOptions, type CompileResult, type TargetId } from '@astrolabe/targets';
import { AssetSource } from '../assetSource.ts';
import { resolveProjectMusicBlob } from '../audio/soundEngine.ts';
import { connectLiveBridge, type LiveClientHandle } from '../liveClient.ts';
import { handleLiveCapture, handleLiveStudioCommand } from './liveStudioControl.ts';
import { renderAboutModal } from '../panels/aboutModal.ts';
import { renderAgentPanel } from '../panels/agentPanel.ts';
import { renderArtifactModal } from '../panels/artifactModal.ts';
import { renderInspectorPanel } from '../panels/inspectorPanel.ts';
import { renderEasyBuildBar } from '../panels/easyBuildBar.ts';
import { renderFlowGraphModal } from '../panels/flowGraphModal.ts';
import { renderLibraryPanel } from '../panels/libraryPanel.ts';
import { renderArena2OnboardingBanner } from '../panels/onboardingBanner.ts';
import { renderPaletteModal } from '../panels/paletteModal.ts';
import { renderReadabilityBar } from '../panels/readabilityBar.ts';
import { renderBottomDock, renderBreadcrumbBar, renderLensCard } from '../panels/stageBars.ts';
import { renderStartModal } from '../panels/startModal.ts';
import { renderTopbarPanel } from '../panels/topbarPanel.ts';
import { renderMinimap, renderViewCube, updateCompassNeedle } from '../panels/viewportWidgets.ts';
import { renderWalkHud } from '../panels/walkHud.ts';
import type { AgentLogEntry, InspectorTab, LibraryTab, StudioPanelHost, ToastSeverity } from '../panels/types.ts';
import type { SculptBrushState, ToolMode } from '../viewport/types.ts';
import { WebGL2DungeonViewport, type PickHit } from '../webglViewport.ts';
import { AutosaveManager, type RecoveryOffer } from './autosave.ts';
import { stitchClassicBlockToNode } from './classicStitcher.ts';
import { addPlacedNode } from '../panels/placeNode.ts';
import { createShellDom, runInlineDocumentAudit } from './domLayout.ts';
import { bindDisplayPrefsToSession } from './displayPrefs.ts';
import { bindViewportFileDrop, DocumentController } from './documentController.ts';
import { EditorSessionStore, type InteractionMode } from './editorSessionStore.ts';
import { clampNum, el } from './dom.ts';
import { captureFocus, deferWhileComposing } from './focusKeeper.ts';
import { bindSessionGuards, liveConsent } from './sessionGuards.ts';
import { EasyBuildController } from './easyBuildController.ts';
import { ExportController } from './exportController.ts';
import { bindShellKeyboard } from './keyboardController.ts';
import { deferWhilePressed } from './pressHold.ts';
import { focusedRoomId } from './roomFocus.ts';
import { StageController } from './stageController.ts';
import { pasteOrReport } from './pasteNotice.ts';
import {
  applyDragDelta,
  applyRotateDelta,
  applyScaleDelta,
  duplicateForShiftDrag,
  linkedTargetsOf,
  setClassicPinMode,
} from './transformController.ts';

export class AstrolabeV2Shell implements StudioPanelHost {
  readonly store: ProjectStore;
  readonly assets: AssetSource;
  readonly renderer: WebGL2DungeonViewport;
  readonly autosave: AutosaveManager;
  readonly easyBuild: EasyBuildController;
  readonly documents: DocumentController;
  readonly exports: ExportController;
  readonly stages: StageController;
  readonly session: EditorSessionStore;
  private readonly root: HTMLElement;

  target: TargetId = 'dfu';
  compileResult: CompileResult | null = null;
  libraryOpen = false;
  libraryTab: LibraryTab = 'dungeons';
  inspectorOpen = false;
  inspectorTab: InspectorTab = 'props';
  paletteOpen = false;
  startModalOpen = false;
  aboutModalOpen = false;
  flowGraphOpen = false;
  arena2BannerDismissed = false;
  arena2AutoChecked = false;
  agentPanelOpen = false;
  missingPopoverOpen = false;
  overlayPopoverOpen = false;
  stageMenuOpen = false;
  minimapOpen = false;
  followAgentCamera = false;
  patrolPreview = false;
  artifactPreviewPath: string | null = null;
  agentUrlInput = 'ws://127.0.0.1:8787';
  agentLog: AgentLogEntry[] = [];
  auditSummary: string | null = null;
  toastText: string | null = null;
  blockSearch = '';
  rmbSearch = '';
  dungeonSearch = '';
  assetSearch = '';
  hierarchySearch = '';
  hierarchyKindFilter = '';
  hierarchyPage = 0;
  stitchEdge: EdgeAxis = 'E';
  liveHandle: LiveClientHandle | null = null;
  liveStatus: 'disconnected' | 'connected' | 'closed' | 'error' = 'disconnected';
  arena2AutoPromise: Promise<boolean>;
  promptDraft = 'Build a 3-room crypt dungeon with patrolling skeletons, lever scripts, and a 260 HP lich boss.';
  mcpConfigPreview: string | null = null;
  recoverySnapshot: RecoveryOffer | null = null;
  clipboard: ClipboardPayload | null = null;
  private lastDocId = '';
  private preWalkPanels: { library: boolean; inspector: boolean; agent: boolean } | null = null;
  preWalkStageId: string | null = null;
  private pulseTimer: number | null = null;

  private canvas!: HTMLCanvasElement;
  private overlayCanvas!: HTMLCanvasElement;
  private stageEl!: HTMLElement;
  private topbarEl!: HTMLElement;
  private lensEl!: HTMLElement;
  private breadcrumbEl!: HTMLElement;
  private walkHudEl!: HTMLElement;
  private walkDebugCardEl!: HTMLElement;
  private walkCrosshairEl!: HTMLElement;
  private viewCubeEl!: HTMLElement;
  private minimapEl!: HTMLElement;
  private artifactModalEl!: HTMLElement;
  private startModalEl!: HTMLElement;
  private aboutModalEl!: HTMLElement;
  private onboardingBannerEl!: HTMLElement;
  private placementBannerEl!: HTMLElement;
  private libraryEl!: HTMLElement;
  private inspectorEl!: HTMLElement;
  private agentPanelEl!: HTMLElement;
  private readabilityEl!: HTMLElement;
  private easyBuildEl!: HTMLElement;
  private dockEl!: HTMLElement;
  private paletteEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private activeGesture = false;
  private suppressStoreRender = false;

  constructor(root: HTMLElement, initialDoc: AstrolabeDocument = createBlankDungeonDocument({ assetMode: 'fallback' })) {
    this.root = root;
    this.store = new ProjectStore(initialDoc);
    this.session = new EditorSessionStore({ assetMode: this.store.assetMode });
    this.lastDocId = this.store.activeDoc.id;
    this.assets = new AssetSource();
    this.autosave = new AutosaveManager(undefined, 'astrolabe.v2.autosave', 1500, undefined, (msg) => this.showToast(msg));
    this.easyBuild = new EasyBuildController(this);
    this.exports = new ExportController({
      applyCompileResult: (res) => {
        this.compileResult = res;
        this.syncUi();
        this.renderer.render(this.store.activeDoc, this.compileResult);
      },
      showToast: (msg) => this.showToast(msg),
      syncUi: () => this.syncUi(),
      currentProject: () => this.store.snapshot,
    });
    this.documents = new DocumentController(this);
    try {
      this.arena2BannerDismissed = window.localStorage.getItem('astrolabe.v2.arena2BannerDismissed') === '1';
    } catch {
      this.arena2BannerDismissed = false;
    }
    this.recoverySnapshot = this.autosave.takePreviousSession();

    this.assets.onMissingChange(() => {
      if (this.topbarEl) renderTopbarPanel(this, this.topbarEl);
    });
    this.buildDom();
    bindViewportFileDrop(this.canvas?.parentElement ?? null, this.documents, this);
    this.renderer = new WebGL2DungeonViewport(this.canvas, this.overlayCanvas, this.assets, {
      onSelect: (nodeId, faceIndex, additive) => this.handleViewportSelect(nodeId, faceIndex, additive),
      onGestureStart: (label) => this.beginGesture(label),
      onGestureEnd: () => this.endGesture(),
      onDuplicateBeforeDrag: (nodeId) => this.duplicateForShiftDrag(nodeId),
      onDragDelta: (nodeId, axis, delta) => this.applyDragDelta(nodeId, axis, delta),
      onRotateDelta: (nodeId, axis, deltaDeg) => this.applyRotateDelta(nodeId, axis, deltaDeg),
      onScaleDelta: (nodeId, axis, deltaScale) => this.applyScaleDelta(nodeId, axis, deltaScale),
      onWaypointMove: (nodeId, pointIndex, worldPos, finished) => this.applyWaypointMove(nodeId, pointIndex, worldPos, finished),
      isTargetPickActive: () => Boolean(this.pendingTargetPick),
      onPlaceAtPoint: (pos, keepArmed) => this.handlePlaceAtPoint(pos, keepArmed),
      onPlaceHover: (pos) => this.easyBuild.updateMagneticHover(pos),
      onSelectSocket: (sid) => this.easyBuild.selectSocket(sid),
      onFrame: () => updateCompassNeedle(this, this.viewCubeEl),
      onWalkHudChange: () => renderWalkHud(this, this.walkHudEl, this.walkDebugCardEl, this.walkCrosshairEl),
      onTerrainSculpt: (worldPos, finished, strengthScale) => this.stages.applyTerrainSculptStroke(worldPos, finished, strengthScale),
    });
    this.renderer.setBlobProvider((h) => this.store.blobs.get(h));
    this.renderer.walkRuntime.setMusicResolver((ref) => resolveProjectMusicBlob(this.store.activeDoc, ref, this.store.blobs, this.store.snapshot.assets));
    this.renderer.sampleLandHeight = (x, z) => this.stages.sampleActiveLandHeight(x, z);
    this.renderer.readability = this.session.readability;
    bindDisplayPrefsToSession(this.session, () => { this.syncUi(); this.renderer.render(this.store.activeDoc, this.compileResult); });
    this.session.subscribe((change) => {
      if (change.kind === 'selection') {
        this.renderer.selectedNodeId = this.session.selectedNodeId;
        this.renderer.selectedNodeIds = new Set(this.session.selectedNodeIds);
      } else if (change.kind === 'mode') {
        this.exitInteraction(change.prev);
      } else if (change.kind === 'assetMode') {
        this.store.assetMode = change.assetMode;
        this.renderer.render(this.store.activeDoc, this.compileResult);
        void this.recompile();
      }
    });
    this.stages = new StageController(this);
    this.renderer.frameDocument(this.store.activeDoc);
    this.autosave.markSaved(this.store.snapshot);
    bindSessionGuards(this);

    this.store.subscribe((_project, _stageId, label) => {
      // The editor session owns the workstation asset mode; the store only mirrors it into views.
      this.store.assetMode = this.session.assetMode;
      const doc = this.store.activeDoc;
      if (doc.id !== this.lastDocId || doc.rootOrder.length === 0) {
        this.lastDocId = doc.id;
        this.assets.clearMissingAssets();
        this.missingPopoverOpen = false;
      }
      this.reconcileSelection();
      this.stages.syncAfterHistoryStep(label);
      if (!this.suppressStoreRender) this.renderer.render(doc, this.compileResult);
      // Gesture steps count too: committing a gesture emits nothing.
      if (label !== 'Load document' && this.autosave.hasUnsaved(this.store.snapshot)) {
        this.autosave.scheduleSave(() => this.stages.projectStore.snapshot, (h) => this.store.blobs.get(h));
      }
      if (this.activeGesture) return;
      void this.recompile();
    });
    this.bindKeyboard();
    window.addEventListener('resize', () => {
      if (window.innerWidth < 1024 && this.agentPanelOpen && this.inspectorOpen) {
        this.inspectorOpen = false;
        this.syncUi();
      } else {
        this.updateLayoutFlags();
      }
      this.renderer.render(this.store.activeDoc, this.compileResult);
    });
    void this.recompile();
    this.assets.forks.onChange(() => void this.recompile());
    this.arena2AutoPromise = this.connectArena2Auto().finally(() => {
      this.arena2AutoChecked = true;
      this.syncUi();
    });
  }

  private handleViewportSelect(nodeId: string | null, faceIndex?: number, additive?: boolean): void {
    const pick = this.pendingTargetPick;
    if (pick) {
      if (!nodeId) return;
      this.session.setMode('idle');
      pick.onPicked(nodeId);
      this.syncUi();
      return;
    }
    if (additive && nodeId) {
      this.session.toggleInSelection(nodeId);
      this.inspectorOpen = true;
      if (window.innerWidth < 1024) this.agentPanelOpen = false;
    } else {
      this.session.selectOnly(nodeId);
      if (nodeId) {
        this.inspectorOpen = true;
        if (window.innerWidth < 1024) this.agentPanelOpen = false;
        if (typeof faceIndex === 'number') this.renderer.selectedFaceIndex = faceIndex;
      }
    }
    this.syncUi();
  }

  private duplicateForShiftDrag(nodeId: string): string | null {
    return duplicateForShiftDrag(this, nodeId);
  }

  private applyDragDelta(nodeId: string, axis: 'x' | 'y' | 'z', delta: number): void {
    applyDragDelta(this, nodeId, axis, delta);
  }

  private applyRotateDelta(nodeId: string, axis: 'x' | 'y' | 'z', deltaDeg: number): void {
    applyRotateDelta(this, nodeId, axis, deltaDeg);
  }

  private applyScaleDelta(nodeId: string, axis: 'x' | 'y' | 'z', deltaScale: number): void {
    applyScaleDelta(this, nodeId, axis, deltaScale);
  }

  beginGesture(label: string): void {
    this.activeGesture = true;
    this.store.beginGesture(label);
  }

  endGesture(): void {
    this.activeGesture = false;
    this.store.commitGesture();
    void this.recompile();
  }

  private applyWaypointMove(nodeId: string, pointIndex: number, worldPos: Vec3, finished: boolean): void {
    const node = this.store.activeDoc.nodes[nodeId];
    const wpIdx = node ? node.components.findIndex((c) => c.kind === 'waypointPath') : -1;
    if (!node || wpIdx < 0) return void (finished && this.activeGesture && this.endGesture());
    const wp = node.components[wpIdx] as WaypointPathComponent;
    const prev = wp.points[pointIndex];
    if (!prev) return void (finished && this.activeGesture && this.endGesture());
    const changed = !node.locked && (prev[0] !== worldPos[0] || prev[1] !== worldPos[1] || prev[2] !== worldPos[2]);
    if (changed) {
      if (!finished && !this.activeGesture) this.beginGesture(`Move waypoint ${pointIndex + 1}`);
      const nextPoints = wp.points.map((pt, idx) => (idx === pointIndex ? ([worldPos[0], worldPos[1], worldPos[2]] as Vec3) : pt));
      const nextComps = node.components.map((c, idx) => (idx === wpIdx ? { ...wp, points: nextPoints } : c));
      this.renderer.invalidateScene();
      if (finished && !this.activeGesture) this.store.updateNode(nodeId, { components: nextComps }, `Move waypoint ${pointIndex + 1}`);
      else this.store.updateNodeCoalesced(nodeId, { components: nextComps }, `Move waypoint ${pointIndex + 1}`);
    }
    if (finished) {
      if (this.activeGesture) this.endGesture();
      this.syncUi();
    } else if (changed && this.inspectorOpen && this.selectedNodeId === nodeId) {
      renderInspectorPanel(this, this.inspectorEl);
    }
  }

  private reconcileSelection(): void {
    const doc = this.store.activeDoc;
    this.session.reconcileSelection((id) => Boolean(doc.nodes[id]));
    const sel = this.selectedNodeId ? doc.nodes[this.selectedNodeId] : undefined;
    const prim = sel?.components.find((c) => c.kind === 'prim');
    const mesh = sel?.components.find((c) => c.kind === 'mesh');
    const faceCount = prim?.kind === 'prim' ? buildPrimMesh(prim).faces.length : mesh?.kind === 'mesh' ? mesh.faces.length : 1;
    this.renderer.selectedFaceIndex = clampNum(Math.round(this.renderer.selectedFaceIndex), 0, Math.max(0, faceCount - 1));
  }

  get glRenderer(): string {
    return this.renderer.diagnostics.glRenderer;
  }

  get isWebGL2(): boolean {
    return this.renderer.diagnostics.isWebGL2;
  }

  get drawCalls(): number {
    return this.renderer.diagnostics.drawCalls;
  }

  get meshCount(): number {
    return this.renderer.diagnostics.meshCount;
  }

  get readabilityState() {
    return { ...this.session.readability };
  }

  get selectedNodeId(): string | null {
    return this.session.selectedNodeId;
  }

  set selectedNodeId(id: string | null) {
    this.session.selectOnly(id);
  }

  get selectedNodeIds(): ReadonlySet<string> {
    return this.session.selectedNodeIds;
  }

  private get pendingPlacement(): Extract<InteractionMode, { kind: 'place' }> | null {
    const mode = this.session.mode;
    return mode !== 'idle' && mode.kind === 'place' ? mode : null;
  }

  private get pendingTargetPick(): Extract<InteractionMode, { kind: 'pickTarget' }> | null {
    const mode = this.session.mode;
    return mode !== 'idle' && mode.kind === 'pickTarget' ? mode : null;
  }

  selectNodes(ids: string[]): void {
    this.session.setSelection(ids.filter((id) => Boolean(this.store.activeDoc.nodes[id])));
    if (this.selectedNodeId) this.inspectorOpen = true;
    this.syncUi();
    this.renderer.render(this.store.activeDoc, this.compileResult);
  }

  copySelection(): number {
    const ids = this.selectedNodeIds.size > 0
      ? [...this.selectedNodeIds]
      : this.selectedNodeId
        ? [this.selectedNodeId]
        : [];
    if (ids.length === 0) return 0;
    const payload = serializeClipboardSubtrees(this.store.activeDoc, ids, this.store.currentStageId);
    if (payload.rootIds.length === 0) return 0;
    this.clipboard = withPayloadBlobs(payload, this.store.blobs);
    this.showToast(`Copied ${payload.rootIds.length} node(s)`);
    return payload.rootIds.length;
  }

  pasteClipboard(): string[] {
    if (!this.clipboard || this.clipboard.rootIds.length === 0) return [];
    const sameStage = this.clipboard.sourceStageId === this.store.currentStageId;
    const offset: Vec3 = sameStage ? [1, 0, 1] : [0, 0, 0];
    const pasted = pasteOrReport(this, this.clipboard, {
      targetStageId: this.store.currentStageId,
      offset,
    });
    if (pasted.length === 0) return [];
    this.selectNodes(pasted);
    this.renderer.invalidateScene();
    this.showToast(`Pasted ${pasted.length} node(s)`);
    return pasted;
  }

  pickAtScreen(px: number, py: number, additive = false): PickHit | null {
    const hit = this.renderer.pickAtScreen(px, py);
    if (hit) {
      if (additive) this.session.addToSelection(hit.nodeId);
      else this.session.selectOnly(hit.nodeId);
      this.renderer.selectedFaceIndex = hit.faceIndex;
      this.inspectorOpen = true;
      this.syncUi();
      this.renderer.render(this.store.activeDoc, this.compileResult);
    }
    return hit;
  }

  connectLiveBridge(wsUrl: string): boolean {
    this.agentUrlInput = wsUrl;
    this.liveHandle?.close();
    this.liveHandle = connectLiveBridge(
      wsUrl,
      this.store,
      (state, label, diff) => {
        this.liveStatus = state;
        if (label) {
          const ids = diff?.changedNodeIds ?? [];
          this.markPromptBuilt(label, ids);
          if (ids.length > 0 && ids.length <= 12) {
            this.renderer.recentAgentNodeIds = new Set(ids);
            if (this.pulseTimer !== null) window.clearTimeout(this.pulseTimer);
            this.pulseTimer = window.setTimeout(() => {
              this.renderer.recentAgentNodeIds.clear();
              this.renderer.render(this.store.activeDoc, this.compileResult);
            }, 2600);
          } else {
            this.renderer.recentAgentNodeIds.clear();
          }
          if (ids.length > 0 && this.followAgentCamera) {
            const targetNode = this.store.activeDoc.nodes[ids[0]!];
            if (targetNode) this.renderer.focusOnNode(targetNode);
            else if (diff?.addedRoots) this.renderer.frameDocument(this.store.activeDoc);
          }
          this.renderer.invalidateScene();
          this.renderer.render(this.store.activeDoc, this.compileResult);
          this.showToast(`Live agent: ${label}`);
        }
        this.syncUi();
      },
      (req) => handleLiveCapture(this, req),
      (cmd) => handleLiveStudioCommand(this, cmd),
      (msg) => this.stages.applyRemoteSync(msg),
      (error) => this.showToast(`Ignored live agent update: ${error}`),
      liveConsent(this),
    );
    return true;
  }

  disconnectLiveBridge(): void {
    this.liveHandle?.close();
    this.liveHandle = null;
    this.liveStatus = 'disconnected';
    this.syncUi();
    this.showToast('Disconnected agent bridge');
  }

  undoLastAgentTurn(): boolean {
    this.store.commitGesture();
    if (this.store.getHistoryEntries().at(-1)?.origin !== 'agent' || !this.store.undo()) return false;
    this.agentLog.shift();
    this.renderer.invalidateScene();
    this.renderer.render(this.store.activeDoc, this.compileResult);
    this.syncUi();
    this.showToast('Undid last turn');
    return true;
  }

  markPromptBuilt(summary: string, nodeIds?: string[]): void {
    this.agentLog.unshift({
      label: summary,
      time: new Date().toLocaleTimeString('en-US', { hour12: false }),
      nodeIds,
    });
    if (this.agentLog.length > 14) this.agentLog.length = 14;
  }

  runInlineAudit(): string {
    this.auditSummary = runInlineDocumentAudit(this.store, this.compileResult);
    this.syncUi();
    return this.auditSummary;
  }

  linkedTargetsOf(nodeId: string): string[] {
    return linkedTargetsOf(this, nodeId);
  }

  async connectArena2Auto(): Promise<boolean> {
    return this.documents.connectArena2Auto();
  }

  async connectArena2(): Promise<boolean> { return this.documents.connectArena2(); }
  async autoDetectInstalls(): Promise<{ arena2: boolean; bunnyfall: boolean }> { return this.documents.autoDetectInstalls(); }
  async connectForkFolder(t: TargetId): Promise<boolean> { return this.documents.connectForkFolder(t); }

  loadClassicDungeon(queryOrRegion: string | number, locationId?: number): boolean {
    return this.documents.loadClassicDungeon(queryOrRegion, locationId);
  }

  loadClassicBlock(blockName: string): boolean {
    return this.documents.loadClassicBlock(blockName);
  }

  loadWoodcroftReliquary(): boolean {
    return this.documents.loadWoodcroftReliquary();
  }

  createNewBlankDungeon(): void {
    this.documents.createNewBlankDungeon();
  }

  loadTwoRoomCrypt(): void { this.documents.loadTwoRoomCrypt(); }
  replaceProjectState(raw: AstrolabeProjectV4 | AstrolabeDocument, label: string): void { this.stages.replaceProject(raw, label); }
  getStagesSnapshot() { return this.stages.getSnapshot(); }
  switchStage(stageId: string): boolean { return this.stages.switchStage(stageId); }
  createNewStage(kind: AuthoringStageKind, name?: string) { return this.stages.createNewStage(kind, name); }
  deleteStage(stageId: string): boolean { return this.stages.deleteStage(stageId); }
  updateStageEnvironment(patch: { name?: string; skybox?: StageEnvironment['atmosphere']['skybox']; weather?: StageEnvironment['atmosphere']['weather']; timeOfDayHours?: number | null; groundMode?: StageGround['mode']; padHalfExtentM?: number; padY?: number }) { this.stages.updateStageEnvironment(patch); }
  updateStageLiquids(nextLiquids: StageLiquidPlane[]): void { this.stages.updateStageLiquids(nextLiquids); }
  updateStageAmbientZones(nextZones: StageAmbientZone[]): void { this.stages.updateStageAmbientZones(nextZones); }
  toggleFlowGraph(open?: boolean): void { this.flowGraphOpen = open ?? !this.flowGraphOpen; this.syncUi(); }
  enableSculptableLand(): void { this.stages.enableSculptableLand(); }
  getSculptBrush() { return this.stages.getSculptBrush(); }
  setSculptBrush(brush: SculptBrushState): void { this.stages.setSculptBrush(brush); }
  importCustomMeshFile(name: string, bytes: Uint8Array) { return this.stages.importCustomMeshFile(name, bytes); }
  importWorldDataJson(raw: unknown, filename: string, mode: 'new' | 'insert', opts?: { gridX?: number; gridZ?: number }) { return this.documents.requestWorldDataImport(raw, filename, mode, opts); }
  setSuppressRender(v: boolean): void { this.suppressStoreRender = v; }
  updateOverworldSlot(patch: { pixelX?: number; pixelY?: number; regionIndex?: number; worldClimate?: number; entranceBlock?: string; showSurroundings?: boolean }) { this.stages.updateOverworldSlot(patch); }
  openSlottedExteriorStage(): boolean { return this.stages.openSlottedExteriorStage(); }
  loadClassicRmbBlock(blockName: string): boolean { return this.stages.loadClassicRmbBlock(blockName); }
  openOrCreateBuildingInterior(buildingNodeId: string): boolean { return this.stages.openOrCreateBuildingInterior(buildingNodeId); }

  stitchClassicBlock(anchorNode: DocNode, edge: EdgeAxis, preferredBlockName?: string): string | null {
    const res = stitchClassicBlockToNode(this.store, this.assets, anchorNode.id, edge, preferredBlockName);
    if (!res) {
      this.showToast(`Adjacent cell along ${edge} is already occupied`);
      return null;
    }
    this.session.selectOnly(res.nodeId);
    this.renderer.invalidateScene();
    this.inspectorOpen = true;
    this.syncUi();
    this.showToast(res.isClassic ? `Stitched ${res.blockName} (${edge})` : `Snapped ${res.blockName}`);
    return res.nodeId;
  }

  promoteClassicPinToSet(node: DocNode): DocComponent[] | undefined {
    return promoteClassicPinToSet(node);
  }

  setClassicPinMode(node: DocNode, mode: ClassicPinComponent['mode']): void {
    setClassicPinMode(this, node, mode);
  }

  setQrcOverride(source?: string): void {
    this.store.setQrcOverride(source);
    const cleared = source === undefined || source.trim() === '';
    void this.recompile();
    this.syncUi();
    this.showToast(cleared ? 'Reverted DFU QRC quest to auto' : 'Saved DFU QRC override');
  }

  recoverAutosave(): void {
    void this.documents.recoverAutosave();
  }

  dismissAutosave(): void {
    this.documents.dismissAutosave();
  }

  dismissArena2Banner(): void {
    this.arena2BannerDismissed = true;
    try {
      window.localStorage.setItem('astrolabe.v2.arena2BannerDismissed', '1');
    } catch {
      // Ignore storage access errors in restricted webviews.
    }
    this.syncUi();
  }

  showToast(msg: string, severity: ToastSeverity = 'info'): void {
    this.toastText = msg;
    this.toastEl.textContent = msg;
    this.toastEl.classList.toggle('is-warn', severity === 'warn');
    this.toastEl.classList.toggle('is-error', severity === 'error');
    this.toastEl.hidden = false;
    window.setTimeout(() => {
      if (this.toastText === msg) {
        this.toastText = null;
        this.toastEl.hidden = true;
      }
    }, 2800);
  }

  /** Active stage and session asset mode for compiling the whole v4 project in `store.snapshot`. */
  compileOptions(): CompileOptions {
    return { stageId: this.store.currentStageId, assetMode: this.session.assetMode, getBlob: (hash) => this.store.blobs.get(hash) };
  }

  private async recompile(): Promise<void> {
    await this.exports.recompile(this.target, this.store.snapshot, this.compileOptions(), this.store.version);
  }

  private buildDom(): void {
    Object.assign(this, createShellDom(this.root));
  }

  setLastDocId(id: string): void {
    this.lastDocId = id;
  }

  private bindKeyboard(): void {
    const self = this;
    bindShellKeyboard({
      store: this.store,
      renderer: this.renderer,
      easyBuild: this.easyBuild,
      get compileResult() { return self.compileResult; },
      session: this.session,
      get selectedNodeId() { return self.selectedNodeId; },
      get selectedNodeIds() { return self.selectedNodeIds; },
      get paletteOpen() { return self.paletteOpen; },
      set paletteOpen(v) { self.paletteOpen = v; },
      get startModalOpen() { return self.startModalOpen; },
      set startModalOpen(v) { self.startModalOpen = v; },
      get aboutModalOpen() { return self.aboutModalOpen; },
      set aboutModalOpen(v) { self.aboutModalOpen = v; },
      get flowGraphOpen() { return self.flowGraphOpen; },
      set flowGraphOpen(v) { self.flowGraphOpen = v; },
      get libraryOpen() { return self.libraryOpen; },
      set libraryOpen(v) { self.libraryOpen = v; },
      get artifactPreviewPath() { return self.artifactPreviewPath; },
      hasPendingTargetPick: () => Boolean(this.pendingTargetPick),
      hasPendingPlacement: () => Boolean(this.pendingPlacement),
      selectNodes: (ids) => this.selectNodes(ids),
      copySelection: () => this.copySelection(),
      pasteClipboard: () => this.pasteClipboard(),
      setTool: (tool) => this.setTool(tool),
      toggleWalkMode: () => this.toggleWalkMode(),
      renderWalkHud: () => renderWalkHud(this, this.walkHudEl, this.walkDebugCardEl, this.walkCrosshairEl, true),
      toggleFlowGraph: (open) => this.toggleFlowGraph(open),
      closeArtifactPreview: () => this.closeArtifactPreview(),
      cancelTargetPick: () => this.cancelTargetPick(),
      cancelPlacement: () => this.cancelPlacement(),
      onPortalTraverse: (req) => this.stages.traversePortalInWalkMode(req),
      syncUi: () => this.syncUi(),
      showToast: (msg) => this.showToast(msg),
      triggerExport: (kind) => this.triggerExport(kind),
    });
  }

  setTarget(t: TargetId): void {
    this.target = t;
    this.assets.activeTargetId = t;
    void this.documents.ensureForkGroundReady(t);
    void this.recompile();
  }

  setTool(tool: ToolMode): void {
    if (tool === 'walk') {
      this.toggleWalkMode();
      return;
    }
    this.session.leaveMode('walk');
    if (tool !== 'place' && this.pendingPlacement) this.cancelPlacement(true);
    if (tool === 'place') this.libraryOpen = true;
    this.renderer.tool = tool;
    this.syncUi();
    this.renderer.render(this.store.activeDoc, this.compileResult);
  }

  toggleWalkMode(preferStartingSpawn = true): void {
    if (this.session.is('walk')) {
      this.session.setMode('idle');
    } else {
      this.preWalkStageId = this.stages.projectStore.currentStageId;
      this.session.setMode({ kind: 'walk' });
      this.preWalkPanels = { library: this.libraryOpen, inspector: this.inspectorOpen, agent: this.agentPanelOpen };
      this.libraryOpen = false;
      this.inspectorOpen = false;
      this.agentPanelOpen = false;
      this.missingPopoverOpen = false;
      this.overlayPopoverOpen = false;
      this.stageMenuOpen = false;
      if (this.patrolPreview) {
        this.patrolPreview = false;
        this.renderer.setPatrolPreview(false);
      }
      this.renderer.enterWalkMode(this.store.activeDoc, this.compileResult, preferStartingSpawn);
      this.stages.syncWalkEnvironment();
      this.renderer.walkRuntime.sim.enterStage(this.store.currentStageId);
    }
    this.syncUi();
    this.renderer.render(this.store.activeDoc, this.compileResult);
  }

  resetWalkSimulation(): void {
    this.renderer.walkRuntime.reset();
    this.stages.syncWalkEnvironment();
    this.renderer.walkRuntime.sim.enterStage(this.store.currentStageId);
    this.renderer.walkRuntime.setMessage('Simulation reset.');
    renderWalkHud(this, this.walkHudEl, this.walkDebugCardEl, this.walkCrosshairEl, true);
    this.renderer.render(this.store.activeDoc, this.compileResult);
  }

  /** Tears down renderer and panel state for the interaction mode that just ended. */
  private exitInteraction(prev: InteractionMode): void {
    if (prev === 'idle') return;
    if (prev.kind === 'walk') {
      if (this.renderer.walkMode) this.renderer.exitWalkMode();
      this.renderer.tool = 'select';
      if (this.preWalkStageId && this.preWalkStageId !== this.stages.projectStore.currentStageId) {
        const restoreId = this.preWalkStageId;
        this.preWalkStageId = null;
        this.stages.switchStage(restoreId);
      } else {
        this.preWalkStageId = null;
      }
      if (this.preWalkPanels) {
        this.libraryOpen = this.preWalkPanels.library;
        this.inspectorOpen = this.preWalkPanels.inspector;
        this.agentPanelOpen = this.preWalkPanels.agent;
        this.preWalkPanels = null;
      }
    } else if (prev.kind === 'place') {
      this.clearPlacementPreview();
    } else if (prev.kind === 'easyBuild') {
      this.easyBuild.hoveredModelId = null;
    }
  }

  private clearPlacementPreview(): void {
    this.renderer.ghostPreview = null;
    this.easyBuild.clearMagneticPlacement();
    if (this.renderer.tool === 'place') this.renderer.tool = 'select';
  }

  startTargetPick(label: string, onPicked: (nodeId: string) => void): void {
    this.session.setMode({ kind: 'pickTarget', label, onPicked });
    this.renderer.tool = 'select';
    this.syncUi();
  }

  cancelTargetPick(silent = false): void {
    const had = this.session.leaveMode('pickTarget');
    if (!silent) {
      this.syncUi();
      if (had) this.showToast('Cancelled target pick');
    }
  }

  openArtifactPreview(path: string): void {
    this.artifactPreviewPath = path;
    renderArtifactModal(this, this.artifactModalEl);
  }

  closeArtifactPreview(): void {
    this.artifactPreviewPath = null;
    renderArtifactModal(this, this.artifactModalEl);
  }

  startPlacement(label: string, createNode: (pos: Vec3) => DocNode | DocNode[], modelId?: number): void {
    this.session.setMode({ kind: 'place', label, createNode });
    this.libraryOpen = false;
    this.renderer.tool = 'place';
    const ct = this.renderer.camera.target;
    this.renderer.ghostPreview = { pos: [Number(ct[0].toFixed(2)), 0, Number(ct[2].toFixed(2))], label };
    this.easyBuild.armPlacementModel(modelId);
    this.syncUi();
    this.renderer.render(this.store.activeDoc, this.compileResult);
  }

  cancelPlacement(silent = false): void {
    const hadPending = this.session.leaveMode('place');
    this.clearPlacementPreview();
    if (!silent) {
      this.syncUi();
      this.renderer.render(this.store.activeDoc, this.compileResult);
      if (hadPending) this.showToast('Cancelled placement');
    }
  }

  private handlePlaceAtPoint(pos: [number, number, number], keepArmed: boolean): void {
    const pending = this.pendingPlacement;
    if (!pending) return;
    const [node, ...children] = [pending.createNode(pos.map((v) => clampNum(Number(v.toFixed(2)), -10000, 10000)) as Vec3)].flat();
    if (!node) return;
    if (!this.easyBuild.resolveMagneticPlacement(node)) return;
    const label = pending.label;
    if (!this.store.activeDoc.nodes[node.id]) {
      addPlacedNode(this, node, children);
    }
    if (!keepArmed) this.session.setMode('idle');
    this.selectNodes([node.id]);
    this.renderer.invalidateScene();
    this.showToast(keepArmed ? `Stamped ${label}` : `Placed ${label}`);
  }

  defaultParentRoomId(): string | null {
    return focusedRoomId(this.store.activeDoc, this.selectedNodeId);
  }

  async handleOpenAstrolabe(): Promise<void> {
    await this.documents.handleOpenAstrolabe();
  }

  async triggerExport(kind: 'astrolabe' | 'target'): Promise<void> {
    await this.exports.triggerExport(
      kind,
      this.store.activeDoc,
      this.target,
      this.store.blobs,
      this.compileResult,
      this.autosave,
      () => {},
      this.stages.projectStore.snapshot,
      this.stages.projectStore.currentStageId,
      this.store.version,
    );
  }

  private updateLayoutFlags(): void {
    if (!this.stageEl) return;
    this.stageEl.classList.toggle('has-inspector', this.inspectorOpen);
    this.stageEl.classList.toggle('has-agent-panel', this.agentPanelOpen);
    this.stageEl.classList.toggle('has-selection', Boolean(this.selectedNodeId) && !this.renderer.walkMode);
    this.stageEl.classList.toggle('is-narrow', window.innerWidth < 1024);
  }

  private renderPlacementBanner(): void {
    if (!this.placementBannerEl) return;
    if (this.pendingTargetPick) {
      this.placementBannerEl.hidden = false;
      this.placementBannerEl.replaceChildren();
      const msg = el('span', 'placement-banner-text', `Picking target for ${this.pendingTargetPick.label} · Click object in viewport · Esc to cancel`);
      this.placementBannerEl.append(msg, this.cancelBannerButton(() => this.cancelTargetPick()));
      return;
    }
    if (!this.pendingPlacement || this.renderer.tool !== 'place') {
      this.placementBannerEl.hidden = true;
      return;
    }
    this.placementBannerEl.hidden = false;
    this.placementBannerEl.replaceChildren();
    const msg = el('span', 'placement-banner-text', `Placing ${this.pendingPlacement.label} · Click viewport to place · Shift+Click to stamp · Esc to cancel`);
    this.placementBannerEl.append(msg, this.cancelBannerButton(() => this.cancelPlacement()));
  }

  private cancelBannerButton(onClick: () => void): HTMLButtonElement {
    const btn = el('button', 'solid', 'Cancel');
    btn.id = 'placement-cancel-btn';
    btn.onclick = onClick;
    return btn;
  }

  syncUi(): void {
    if (deferWhileComposing(document, () => this.syncUi()) || deferWhilePressed(document, () => this.syncUi())) return;
    const restoreFocus = captureFocus(document);
    this.updateLayoutFlags();
    renderTopbarPanel(this, this.topbarEl);
    renderLensCard(this, this.lensEl);
    renderBreadcrumbBar(this, this.breadcrumbEl);
    renderWalkHud(this, this.walkHudEl, this.walkDebugCardEl, this.walkCrosshairEl);
    renderViewCube(this, this.viewCubeEl);
    renderMinimap(this, this.minimapEl);
    this.renderPlacementBanner();
    renderLibraryPanel(this, this.libraryEl);
    renderInspectorPanel(this, this.inspectorEl);
    renderAgentPanel(this, this.agentPanelEl);
    this.easyBuild.refresh();
    renderEasyBuildBar(this, this.easyBuildEl);
    renderReadabilityBar(this, this.readabilityEl);
    renderBottomDock(this, this.dockEl);
    renderArena2OnboardingBanner(this, this.onboardingBannerEl);
    restoreFocus();
    renderPaletteModal(this, this.paletteEl);
    renderArtifactModal(this, this.artifactModalEl);
    renderStartModal(this, this.startModalEl);
    renderAboutModal(this, this.aboutModalEl);
    renderFlowGraphModal(this);
  }
}
