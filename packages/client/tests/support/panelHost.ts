import { vi } from 'vitest';
import {
  createTwoRoomCryptFixture,
  ProjectStore,
  type StageAmbientZone,
} from '@astrolabe/core';
import type { CompileResult } from '@astrolabe/targets';
import { EditorSessionStore } from '../../src/studio/app/editorSessionStore.ts';
import { AmbientSoundMixer } from '../../src/studio/audio/soundEngine.ts';
import { ActionPreviewController } from '../../src/studio/render/actionPreview.ts';
import type { StudioPanelHost } from '../../src/studio/panels/types.ts';

/** Shared StudioPanelHost harness over the Two-Room Crypt fixture for panel rendering tests. */
export function createFakeCompileResult(withTriggerDelta = true): CompileResult {
  return {
    target: 'dfu',
    label: 'DFU',
    files: [{ path: 'dungeon.json', bytes: new Uint8Array([123, 125]), mime: 'application/json' }],
    diagnostics: [
      {
        code: 'DFU_TRIGGER_GRID_ROUNDING',
        severity: 'warn',
        nodeId: 'trig-1',
        message: 'Trigger snaps to classic grid cell.',
      },
    ],
    ledger: withTriggerDelta
      ? [
          {
            nodeId: 'trig-1',
            nodeName: 'Entry Trigger',
            componentKind: 'trigger',
            disposition: 'adapted',
            areaFromM2: 10.24,
            areaToM2: 6.0,
          },
        ]
      : [],
    summary: {
      nativeCount: 8,
      adaptedCount: 1,
      unsupportedCount: 0,
      runtimeRequiredCount: 0,
      scoreLabel: '89% native',
    },
  } as unknown as CompileResult;
}

export function createPanelHost(): {
  host: StudioPanelHost;
  store: ProjectStore;
  session: EditorSessionStore;
} {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const stageList = Object.values(store.snapshot.stages);
  const stage = store.currentStage;

  const host: StudioPanelHost = {
    store,
    assets: {
      connected: false,
      activeTargetId: 'dfu',
      folder: null,
      clearMissingAssets: vi.fn(),
      getMissingAssets: () => [],
      getBlocksBsa: () => null,
      getArch3dMesh: () => null,
      getRegionAt: () => 17,
      getClimateAt: () => 223,
      listNotableOverworldSlots: () => [],
      listSoundCatalog: () => [],
      listAvailableArch3dProps: () => [],
      listClassicDungeons: () => [],
      listClassicRdbBlockNames: () => [],
      listClassicRmbBlockNames: () => [],
      getTextureThumbnailUrl: async () => '',
      getArch3dThumbnailUrl: async () => '',
      forks: {
        listVisibleForks: () => [
          { id: 'dfu', shortLabel: 'DFU', name: 'Daggerfall Unity', baseRuntime: 'dfu' },
        ],
        listUnaddedNearbyForks: () => [],
        listAddedForks: () => [],
        refreshNearby: async () => undefined,
        addForkFromPicker: async () => ({ ok: false, error: 'Cancelled' }),
        addDetectedFork: async () => ({ ok: false, error: 'Nope' }),
        removeFork: async () => undefined,
      },
      forkGround: {
        ensurePixelReady: vi.fn(async () => undefined),
        getState: () => ({ connected: false, statusLabel: 'Base', riversLoading: false }),
      },
    } as unknown as StudioPanelHost['assets'],
    renderer: {
      walkMode: false,
      tool: 'select',
      snapStepM: 0.25,
      subSelect: 'whole',
      camera: {
        yaw: Math.PI * 0.5,
        pitch: 0.45,
        dist: 20,
        target: [0, 0, 0],
        walkPos: [0, 1.65, 0],
        walkYaw: 0,
        walkPitch: 0,
      },
      invalidateScene: vi.fn(),
      frameDocument: vi.fn(),
      render: vi.fn(),
      focusOnNode: vi.fn(),
      setCameraView: vi.fn(),
      getFloorBookmarks: () => [],
      actionPreview: new ActionPreviewController(),
      walkRuntime: {
        ambientMixer: new AmbientSoundMixer(),
        snapshotHud: () => ({
          flyMode: false,
          pointerLocked: false,
          grounded: true,
          keys: [],
          completedBeats: [],
          killedCount: 0,
          prompt: null,
          message: null,
          canSimulateKill: false,
          canSimulateTrigger: false,
          playerHp: 100,
          playerMaxHp: 100,
        }),
        flyMode: false,
        velY: 0,
        attack: vi.fn(),
        simulateKill: vi.fn(),
        simulateTrigger: vi.fn(),
      },
    } as unknown as StudioPanelHost['renderer'],
    easyBuild: {
      enabled: false,
      toggle: vi.fn(),
      hasMagneticPlacement: () => false,
    } as unknown as StudioPanelHost['easyBuild'],
    session,
    target: 'dfu',
    compileResult: createFakeCompileResult(true),
    get selectedNodeId() {
      return session.selectedNodeId;
    },
    set selectedNodeId(id: string | null) {
      session.selectOnly(id);
    },
    get selectedNodeIds() {
      return session.selectedNodeIds;
    },
    libraryOpen: false,
    libraryTab: 'parts',
    inspectorOpen: true,
    inspectorTab: 'props',
    paletteOpen: false,
    startModalOpen: false,
    aboutModalOpen: false,
    flowGraphOpen: false,
    arena2BannerDismissed: true,
    arena2AutoChecked: true,
    glRenderer: 'TestGL',
    agentPanelOpen: false,
    missingPopoverOpen: false,
    overlayPopoverOpen: false,
    stageMenuOpen: false,
    minimapOpen: false,
    followAgentCamera: false,
    patrolPreview: false,
    artifactPreviewPath: null,
    agentUrlInput: '',
    agentLog: [],
    auditSummary: null,
    blockSearch: '',
    rmbSearch: '',
    dungeonSearch: '',
    assetSearch: '',
    hierarchySearch: '',
    hierarchyKindFilter: '',
    hierarchyPage: 0,
    stitchEdge: 'E',
    liveStatus: 'disconnected',
    promptDraft: '',
    mcpConfigPreview: null,
    recoverySnapshot: null,
    clipboard: null,
    syncUi: vi.fn(),
    showToast: vi.fn(),
    selectNodes: (ids) => session.setSelection(ids),
    copySelection: () => 0,
    pasteClipboard: () => [],
    setTarget: vi.fn(),
    setTool: vi.fn(),
    toggleWalkMode: vi.fn(),
    toggleFlowGraph: vi.fn(),
    resetWalkSimulation: vi.fn(),
    startPlacement: vi.fn(),
    startTargetPick: vi.fn(),
    cancelTargetPick: vi.fn(),
    openArtifactPreview: vi.fn(),
    closeArtifactPreview: vi.fn(),
    defaultParentRoomId: () => null,
    handleOpenAstrolabe: async () => undefined,
    triggerExport: async () => undefined,
    recoverAutosave: vi.fn(),
    dismissAutosave: vi.fn(),
    dismissArena2Banner: vi.fn(),
    connectArena2: async () => false,
    connectForkFolder: async () => false,
    loadWoodcroftReliquary: () => false,
    createNewBlankDungeon: vi.fn(),
    loadTwoRoomCrypt: vi.fn(),
    loadClassicDungeon: () => false,
    loadClassicBlock: () => false,
    loadClassicRmbBlock: () => false,
    compileOptions: () => ({ stageId: store.currentStageId, assetMode: 'fallback' }),
    getStagesSnapshot: () => ({
      entryStageId: store.snapshot.entryStageId,
      stages: stageList,
      activeStageId: stage.id,
      currentStage: store.currentStage,
    }),
    switchStage: vi.fn(),
    createNewStage: vi.fn(),
    deleteStage: vi.fn(),
    updateStageEnvironment: vi.fn(),
    updateStageLiquids: vi.fn(),
    updateStageAmbientZones: (zones: StageAmbientZone[]) => {
      store.transactStage('Update ambient zones', (draft) => {
        draft.environment.atmosphere.ambientZones = zones.length > 0 ? zones : undefined;
      });
    },
    enableSculptableLand: vi.fn(),
    getSculptBrush: () => ({ active: false, mode: 'raise', radiusM: 4, strength: 1, targetHeight: 0 }),
    setSculptBrush: vi.fn(),
    importCustomMeshFile: async () => ({ nodeId: 'imported-1', assetHash: 'abc', vertexCount: 0, triangleCount: 0 }),
    updateOverworldSlot: vi.fn(),
    openSlottedExteriorStage: () => false,
    openOrCreateBuildingInterior: () => false,
    stitchClassicBlock: () => null,
    runInlineAudit: () => '',
    connectLiveBridge: () => false,
    disconnectLiveBridge: vi.fn(),
    undoLastAgentTurn: () => false,
    setClassicPinMode: vi.fn(),
    promoteClassicPinToSet: () => undefined,
    setQrcOverride: vi.fn(),
    linkedTargetsOf: () => [],
    beginGesture: vi.fn(),
    endGesture: vi.fn(),
    markPromptBuilt: vi.fn(),
  };

  return { host, store, session };
}
