import type {
  AuthoringStageKind,
  ClassicPinComponent,
  ClipboardPayload,
  DocNode,
  ProjectStore,
  EdgeAxis,
  StageAmbientZone,
  StageEnvironment,
  StageGround,
  StageLiquidPlane,
  StageScene,
  TerrainBrushMode,
} from '@astrolabe/core';
import type { CompileOptions, CompileResult, TargetId } from '@astrolabe/targets';
import type { AssetSource } from '../assetSource.ts';
import type { RecoveryOffer } from '../app/autosave.ts';
import type { EasyBuildController } from '../app/easyBuildController.ts';
import type { EditorSessionStore } from '../app/editorSessionStore.ts';
import type { ToolMode } from '../viewport/types.ts';
import type { WebGL2DungeonViewport } from '../webglViewport.ts';

export type LibraryTab = 'dungeons' | 'blocks' | 'rmb' | 'assets' | 'scenario' | 'kits' | 'parts';
export type InspectorTab = 'props' | 'tree' | 'files';
export type ToastSeverity = 'info' | 'warn' | 'error';

export interface AgentLogEntry {
  label: string;
  time: string;
  nodeIds?: string[];
}

export interface StudioSculptBrushState {
  active: boolean;
  mode: TerrainBrushMode | 'paintSplat' | 'scatter';
  radiusM: number;
  strength: number;
  targetHeight: number;
  splatIndex?: number;
  scatterPreset?: 'trees' | 'bushes' | 'rocks';
  scatterCount?: number;
}

export interface StudioPanelHost {
  readonly store: ProjectStore;
  readonly assets: AssetSource;
  readonly renderer: WebGL2DungeonViewport;
  readonly easyBuild: EasyBuildController;
  /** Selection, interaction mode, asset mode, and readability flags; never saved. */
  readonly session: EditorSessionStore;
  target: TargetId;
  compileResult: CompileResult | null;
  selectedNodeId: string | null;
  readonly selectedNodeIds: ReadonlySet<string>;
  libraryOpen: boolean;
  libraryTab: LibraryTab;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  paletteOpen: boolean;
  startModalOpen: boolean;
  aboutModalOpen: boolean;
  flowGraphOpen?: boolean;
  arena2BannerDismissed: boolean;
  arena2AutoChecked: boolean;
  readonly glRenderer: string;
  agentPanelOpen: boolean;
  missingPopoverOpen: boolean;
  overlayPopoverOpen: boolean;
  stageMenuOpen: boolean;
  minimapOpen: boolean;
  followAgentCamera: boolean;
  patrolPreview: boolean;
  artifactPreviewPath: string | null;
  agentUrlInput: string;
  agentLog: AgentLogEntry[];
  auditSummary: string | null;
  blockSearch: string;
  rmbSearch: string;
  dungeonSearch: string;
  assetSearch: string;
  hierarchySearch: string;
  hierarchyKindFilter: string;
  hierarchyPage: number;
  stitchEdge: EdgeAxis;
  liveStatus: 'disconnected' | 'connected' | 'closed' | 'error';
  promptDraft: string;
  mcpConfigPreview: string | null;
  recoverySnapshot: RecoveryOffer | null;
  clipboard: ClipboardPayload | null;

  syncUi(): void;
  /** Shows a transient banner; `warn` and `error` use the rust border, `info` (default) stays neutral. */
  showToast(msg: string, severity?: ToastSeverity): void;
  selectNodes(ids: string[]): void;
  copySelection(): number;
  pasteClipboard(): string[];
  setTarget(t: TargetId): void;
  setTool(tool: ToolMode): void;
  toggleWalkMode(preferStartingSpawn?: boolean): void;
  resetWalkSimulation(): void;
  startPlacement(
    label: string,
    createNode: (pos: [number, number, number]) => DocNode | DocNode[],
    modelId?: number,
  ): void;
  startTargetPick(label: string, onPicked: (nodeId: string) => void): void;
  cancelTargetPick(silent?: boolean): void;
  openArtifactPreview(path: string): void;
  closeArtifactPreview(): void;
  toggleFlowGraph?(open?: boolean): void;
  defaultParentRoomId(): string | null;
  handleOpenAstrolabe(): Promise<void>;
  triggerExport(kind: 'astrolabe' | 'target'): Promise<void>;
  recoverAutosave(): void;
  dismissAutosave(): void;
  dismissArena2Banner(): void;
  connectArena2(): Promise<boolean>;
  autoDetectInstalls?(): Promise<{ arena2: boolean; bunnyfall: boolean }>;
  connectForkFolder(targetId: TargetId): Promise<boolean>;
  loadWoodcroftReliquary(): boolean;
  createNewBlankDungeon(): void;
  loadTwoRoomCrypt(): void;
  loadClassicDungeon(queryOrRegion: string | number, locationId?: number): boolean;
  loadClassicBlock(blockName: string): boolean;
  loadClassicRmbBlock(blockName: string): boolean;
  compileOptions(): CompileOptions;
  getStagesSnapshot(): {
    entryStageId: string;
    activeStageId: string;
    stages: StageScene[];
    currentStage: StageScene;
  };
  switchStage(stageId: string): boolean;
  createNewStage(kind: AuthoringStageKind, name?: string): StageScene;
  deleteStage(stageId: string): boolean;
  updateStageEnvironment(patch: {
    name?: string;
    skybox?: StageEnvironment['atmosphere']['skybox'];
    weather?: StageEnvironment['atmosphere']['weather'];
    timeOfDayHours?: number | null;
    groundMode?: StageGround['mode'];
    padHalfExtentM?: number;
    padY?: number;
  }): void;
  updateStageLiquids(nextLiquids: StageLiquidPlane[]): void;
  updateStageAmbientZones?(nextZones: StageAmbientZone[]): void;
  enableSculptableLand(): void;
  getSculptBrush(): StudioSculptBrushState;
  setSculptBrush(brush: StudioSculptBrushState): void;
  importCustomMeshFile(
    name: string,
    bytes: Uint8Array,
  ): Promise<{ nodeId: string; assetHash: string; vertexCount: number; triangleCount: number }>;
  importWorldDataJson?(
    raw: unknown,
    filename: string,
    mode: 'new' | 'insert',
    opts?: { gridX?: number; gridZ?: number },
  ): { kind: 'rdb' | 'rmb'; blockName: string; rootNodeId: string } | null;
  updateOverworldSlot(patch: {
    pixelX?: number;
    pixelY?: number;
    regionIndex?: number;
    worldClimate?: number;
    entranceBlock?: string;
    showSurroundings?: boolean;
  }): void;
  openSlottedExteriorStage(): boolean;
  openOrCreateBuildingInterior(buildingNodeId: string): boolean;
  stitchClassicBlock(anchorNode: DocNode, edge: EdgeAxis, preferredBlockName?: string): string | null;
  runInlineAudit(): string;
  connectLiveBridge(wsUrl: string): boolean;
  disconnectLiveBridge(): void;
  undoLastAgentTurn(): boolean;
  setClassicPinMode(node: DocNode, mode: ClassicPinComponent['mode']): void;
  promoteClassicPinToSet(node: DocNode): DocNode['components'] | undefined;
  setQrcOverride(source?: string): void;
  linkedTargetsOf(nodeId: string): string[];
  beginGesture(label: string): void;
  endGesture(): void;
  markPromptBuilt(summary: string, nodeIds?: string[]): void;
}
