// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createTwoRoomCryptFixture,
  decodePoimBlob,
  decodeTerrainBlob,
  ProjectStore,
  sha256Hex,
  type PoimMeshComponent,
  type StageLiquidPlane,
} from '@astrolabe/core';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { sha256HexSync, StageController, type StageControllerHost } from '../src/studio/app/stageController.ts';
import { renderInspectorPanel } from '../src/studio/panels/inspectorPanel.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import {
  buildLiquidPlanesSection,
  buildPoimMeshSection,
  buildTerrainSculptSection,
} from '../src/studio/panels/liquidSculptPanel.ts';
import { buildStageEnvironmentSection } from '../src/studio/panels/stageInspectorSection.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function makeFakeRenderer() {
  const walkLiquids: StageLiquidPlane[][] = [];
  return {
    camera: { yaw: 0, pitch: 0.4, dist: 20, target: [4, 1, 2] as [number, number, number], walkPos: [0, 1.65, 0] as [number, number, number], walkYaw: 0, walkPitch: 0 },
    subSelect: 'whole' as const,
    sculptBrush: null as unknown,
    walkRuntime: {
      setStageLiquids: vi.fn((liquids: readonly StageLiquidPlane[]) => {
        walkLiquids.push(liquids.map((l) => ({ ...l })));
      }),
      sim: { resetForStageSwitch: vi.fn() },
      velY: 0,
      grounded: true,
      setMessage: vi.fn(),
    },
    walkLiquids,
    applyStageEnvironment: vi.fn(),
    invalidateScene: vi.fn(),
    frameDocument: vi.fn(),
    render: vi.fn(),
    focusOnNode: vi.fn(),
    spatialWorld: { floorsAt: () => [], findWalkSpawn: () => ({ pos: [0, 1.65, 0] as [number, number, number] }) },
  };
}

function createHarness() {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const renderer = makeFakeRenderer();
  const toasts: string[] = [];
  let suppressRender = false;
  let syncCount = 0;

  const stageHost: StageControllerHost = {
    store,
    assets: {
      connected: false,
      activeTargetId: 'dfu',
      folder: null,
      clearMissingAssets: vi.fn(),
      getBlocksBsa: () => null,
      getArch3dMesh: () => null,
      getRegionAt: () => 17,
      getClimateAt: () => 223,
      forkGround: { ensurePixelReady: vi.fn(async () => undefined), getState: () => ({ connected: false, statusLabel: 'Base', riversLoading: false }) },
      listNotableOverworldSlots: () => [],
      getTextureThumbnailUrl: async () => '',
    } as unknown as StageControllerHost['assets'],
    renderer: renderer as unknown as StageControllerHost['renderer'],
    autosave: { scheduleSave: vi.fn(), markClean: vi.fn() } as unknown as StageControllerHost['autosave'],
    session,
    compileResult: null,
    inspectorOpen: true,
    libraryOpen: true,
    missingPopoverOpen: false,
    recoverySnapshot: null,
    setLastDocId: vi.fn(),
    cancelPlacement: vi.fn(),
    syncUi: () => {
      syncCount++;
    },
    showToast: (msg) => toasts.push(msg),
    selectNodes: (ids) => {
      session.setSelection(ids);
    },
    setSuppressRender: (v) => {
      suppressRender = v;
    },
  };

  const controller = new StageController(stageHost);

  const panelHost: StudioPanelHost = {
    store,
    assets: stageHost.assets,
    renderer: stageHost.renderer,
    easyBuild: {} as StudioPanelHost['easyBuild'],
    session,
    target: 'dfu',
    compileResult: null,
    get selectedNodeId() {
      return session.selectedNodeId;
    },
    set selectedNodeId(id: string | null) {
      session.selectOnly(id);
    },
    get selectedNodeIds() {
      return session.selectedNodeIds;
    },
    libraryOpen: true,
    libraryTab: 'parts',
    inspectorOpen: true,
    inspectorTab: 'props',
    paletteOpen: false,
    startModalOpen: false,
    aboutModalOpen: false,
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
    syncUi: stageHost.syncUi,
    showToast: stageHost.showToast,
    selectNodes: stageHost.selectNodes,
    copySelection: () => 0,
    pasteClipboard: () => [],
    setTarget: vi.fn(),
    setTool: vi.fn(),
    toggleWalkMode: vi.fn(),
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
    getStagesSnapshot: () => controller.getSnapshot(),
    switchStage: (id) => controller.switchStage(id),
    createNewStage: (k, n) => controller.createNewStage(k, n),
    deleteStage: (id) => controller.deleteStage(id),
    updateStageEnvironment: (p) => controller.updateStageEnvironment(p),
    updateStageLiquids: (next) => controller.updateStageLiquids(next),
    enableSculptableLand: () => {
      controller.enableSculptableLand();
    },
    getSculptBrush: () => controller.getSculptBrush(),
    setSculptBrush: (b) => controller.setSculptBrush(b),
    importCustomMeshFile: (n, b) => controller.importCustomMeshFile(n, b),
    updateOverworldSlot: (p) => controller.updateOverworldSlot(p),
    openSlottedExteriorStage: () => controller.openSlottedExteriorStage(),
    openOrCreateBuildingInterior: (id) => controller.openOrCreateBuildingInterior(id),
    stitchClassicBlock: () => null,
    runInlineAudit: () => '',
    connectLiveBridge: () => false,
    disconnectLiveBridge: vi.fn(),
    undoLastAgentTurn: () => false,
    setClassicPinMode: vi.fn(),
    promoteClassicPinToSet: () => undefined,
    linkedTargetsOf: () => [],
    beginGesture: vi.fn(),
    endGesture: vi.fn(),
    markPromptBuilt: vi.fn(),
    setQrcOverride: (source) => store.setQrcOverride(source),
  };

  return { store, session, renderer, controller, panelHost, toasts, getSuppressRender: () => suppressRender, getSyncCount: () => syncCount };
}

describe('Wave C UI: liquid planes, terrain sculpting, POIM import/inspector, and budgets', () => {
  it('adds, edits, switches hazard presets, syncs Walk Mode, and removes liquid planes', () => {
    const { store, renderer, panelHost } = createHarness();
    let sec = buildLiquidPlanesSection(panelHost);
    const addBtn = sec.querySelector('#add-liquid-btn') as HTMLButtonElement;
    expect(addBtn).toBeTruthy();

    addBtn.click();
    expect(store.currentStage.environment.liquids.length).toBe(1);
    expect(store.currentStage.environment.liquids[0]!.kind).toBe('water');
    expect(renderer.walkRuntime.setStageLiquids).toHaveBeenCalled();

    sec = buildLiquidPlanesSection(panelHost);
    const card = sec.querySelector('.liquid-card') as HTMLElement;
    expect(card).toBeTruthy();

    const kindSel = card.querySelector('.liquid-kind-select') as HTMLSelectElement;
    kindSel.value = 'lava';
    kindSel.dispatchEvent(new Event('change'));
    let liq = store.currentStage.environment.liquids[0]!;
    expect(liq.kind).toBe('lava');
    expect(liq.swimmable).toBe(false);
    expect(liq.damagePerSec).toBe(12);
    expect(liq.damageElement).toBe('fire');

    const posX = card.querySelector('.liquid-pos-x input') as HTMLInputElement;
    posX.value = '5.5';
    posX.dispatchEvent(new Event('change'));
    const sizeW = card.querySelector('.liquid-size-w input') as HTMLInputElement;
    sizeW.value = '24';
    sizeW.dispatchEvent(new Event('change'));
    const depthIn = card.querySelector('.liquid-depth input') as HTMLInputElement;
    depthIn.value = '4.5';
    depthIn.dispatchEvent(new Event('change'));
    const colorIn = card.querySelector('.liquid-color-input') as HTMLInputElement;
    colorIn.value = '#336699';
    colorIn.dispatchEvent(new Event('change'));
    const alphaIn = card.querySelector('.liquid-alpha-slider') as HTMLInputElement;
    alphaIn.value = '0.5';
    alphaIn.dispatchEvent(new Event('change'));
    const dmgIn = card.querySelector('.liquid-damage-input') as HTMLInputElement;
    dmgIn.value = '20';
    dmgIn.dispatchEvent(new Event('change'));
    const elemSel = card.querySelector('.liquid-element-select') as HTMLSelectElement;
    elemSel.value = 'shock';
    elemSel.dispatchEvent(new Event('change'));

    liq = store.currentStage.environment.liquids[0]!;
    expect(liq.t[0]).toBe(5.5);
    expect(liq.size[0]).toBe(24);
    expect(liq.depth).toBe(4.5);
    expect(liq.color[0]).toBeCloseTo(0x33 / 255, 2);
    expect(liq.color[1]).toBeCloseTo(0x66 / 255, 2);
    expect(liq.color[2]).toBeCloseTo(0x99 / 255, 2);
    expect(liq.color[3]).toBeCloseTo(0.5, 2);
    expect(liq.damagePerSec).toBe(20);
    expect(liq.damageElement).toBe('shock');

    const rmBtn = card.querySelector('.liquid-remove-btn') as HTMLButtonElement;
    rmBtn.click();
    expect(store.currentStage.environment.liquids.length).toBe(0);
    expect(store.undo()).toBe(true);
    expect(store.currentStage.environment.liquids.length).toBe(1);
  });

  it('enables 33x33 sculptable land, edits brush controls, and coalesces a full sculpt stroke into one undo step', async () => {
    const { store, renderer, controller, panelHost } = createHarness();
    let sculptSec = buildTerrainSculptSection(panelHost);
    const enableBtn = sculptSec.querySelector('#enable-land-btn') as HTMLButtonElement;
    expect(enableBtn).toBeTruthy();

    enableBtn.click();
    const ground = store.currentStage.environment.ground;
    expect(ground.mode).toBe('land');
    if (ground.mode !== 'land') throw new Error('Expected land ground mode');
    const baseHash = ground.terrainBlobHash;
    const baseBytes = store.blobs.get(baseHash);
    expect(baseBytes).toBeDefined();
    expect(await sha256Hex(baseBytes!)).toBe(baseHash);
    const baseTerrain = decodeTerrainBlob(baseBytes!);
    expect(baseTerrain.gridX).toBe(33);
    expect(baseTerrain.gridZ).toBe(33);

    sculptSec = buildTerrainSculptSection(panelHost);
    const modeSel = sculptSec.querySelector('#sculpt-mode-select') as HTMLSelectElement;
    modeSel.value = 'raise';
    modeSel.dispatchEvent(new Event('change'));
    const radIn = sculptSec.querySelector('#sculpt-radius-slider') as HTMLInputElement;
    radIn.value = '10';
    radIn.dispatchEvent(new Event('change'));
    const strIn = sculptSec.querySelector('#sculpt-strength-slider') as HTMLInputElement;
    strIn.value = '0.8';
    strIn.dispatchEvent(new Event('change'));
    const flatIn = sculptSec.querySelector('#sculpt-target-y-input') as HTMLInputElement;
    flatIn.value = '2.5';
    flatIn.dispatchEvent(new Event('change'));

    expect(controller.getSculptBrush()).toEqual({
      active: true,
      mode: 'raise',
      radiusM: 10,
      strength: 0.8,
      targetHeight: 2.5,
    });
    expect(renderer.sculptBrush).toEqual(controller.getSculptBrush());

    const undoCountBeforeStroke = store.getHistoryEntries().length;
    const c1 = controller.applyTerrainSculptStroke([0, 0, 0], false);
    const c2 = controller.applyTerrainSculptStroke([2, 0, 0], false);
    const c3 = controller.applyTerrainSculptStroke([4, 0, 0], true);
    expect(c1).toBeGreaterThan(0);
    expect(c2).toBeGreaterThan(0);
    expect(c3).toBeGreaterThan(0);

    expect(store.getHistoryEntries().length).toBe(undoCountBeforeStroke + 1);
    const sculptedGround = store.currentStage.environment.ground;
    expect(sculptedGround.mode).toBe('land');
    if (sculptedGround.mode !== 'land') throw new Error('Expected land');
    expect(sculptedGround.terrainBlobHash).not.toBe(baseHash);
    const sculpted = decodeTerrainBlob(store.blobs.get(sculptedGround.terrainBlobHash)!);
    const centerIdx = 16 * 33 + 16;
    expect(sculpted.heights[centerIdx]!).toBeGreaterThan(0.5);

    expect(store.undo()).toBe(true);
    const revertedGround = store.currentStage.environment.ground;
    expect(revertedGround.mode === 'land' && revertedGround.terrainBlobHash).toBe(baseHash);
  });

  it('imports .obj text via StageController, wires Library Parts import button, and edits POIM inspector overrides', async () => {
    const { store, session, panelHost } = createHarness();
    const objText = [
      'v 0 0 0',
      'v 2 0 0',
      'v 2 2 0',
      'v 0 2 0',
      'f 1 2 3 4',
    ].join('\n');

    const libEl = document.createElement('div');
    panelHost.libraryTab = 'parts';
    renderLibraryPanel(panelHost, libEl);
    const importBtn = libEl.querySelector('#import-poim-btn') as HTMLButtonElement;
    const importInput = libEl.querySelector('#import-poim-input') as HTMLInputElement;
    expect(importBtn).toBeTruthy();
    expect(importInput).toBeTruthy();
    expect(importInput.accept).toBe('.obj,.glb');

    const res = await panelHost.importCustomMeshFile('Banner.obj', new TextEncoder().encode(objText));
    expect(res.vertexCount).toBe(4);
    expect(res.triangleCount).toBe(2);
    expect(session.selectedNodeId).toBe(res.nodeId);

    const blob = store.blobs.get(res.assetHash);
    expect(blob).toBeDefined();
    const decoded = decodePoimBlob(blob!);
    expect(decoded.name).toBe('Banner');

    const node = store.activeDoc.nodes[res.nodeId]!;
    const comp = node.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    expect(comp).toBeDefined();

    const inspEl = document.createElement('div');
    panelHost.inspectorOpen = true;
    panelHost.inspectorTab = 'props';
    renderInspectorPanel(panelHost, inspEl);
    expect(inspEl.querySelector('[data-accordion-id="poim-mesh"]')).toBeTruthy();
    expect(inspEl.querySelector('[data-accordion-id="stage-liquids"]')).toBeTruthy();
    expect(inspEl.querySelector('[data-accordion-id="stage-terrain-sculpt"]')).toBeTruthy();

    const poimSec = buildPoimMeshSection(panelHost, node, comp);
    expect(poimSec.querySelector('.poim-stats')?.textContent).toContain('4 verts');
    expect(poimSec.querySelector('.poim-stats')?.textContent).toContain('2 tris');

    const physSel = poimSec.querySelector('#poim-physics-select') as HTMLSelectElement;
    physSel.value = 'box';
    physSel.dispatchEvent(new Event('change'));
    const dblChk = poimSec.querySelector('#poim-double-sided-check') as HTMLInputElement;
    dblChk.checked = true;
    dblChk.dispatchEvent(new Event('change'));
    const tintIn = poimSec.querySelector('#poim-mat0-tint') as HTMLInputElement;
    tintIn.value = '#ff8040';
    tintIn.dispatchEvent(new Event('change'));
    const alphaIn = poimSec.querySelector('#poim-mat0-alpha') as HTMLInputElement;
    alphaIn.value = '0.7';
    alphaIn.dispatchEvent(new Event('change'));
    const emiIn = poimSec.querySelector('#poim-mat0-emissive') as HTMLInputElement;
    emiIn.value = '1.25';
    emiIn.dispatchEvent(new Event('change'));

    const updated = store.activeDoc.nodes[res.nodeId]!.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    expect(updated.physicsShape).toBe('box');
    expect(updated.doubleSided).toBe(true);
    expect(updated.materialOverrides?.[0]?.tint?.[0]).toBeCloseTo(1, 2);
    expect(updated.materialOverrides?.[0]?.tint?.[1]).toBeCloseTo(0x80 / 255, 2);
    expect(updated.materialOverrides?.[0]?.tint?.[2]).toBeCloseTo(0x40 / 255, 2);
    expect(updated.materialOverrides?.[0]?.alpha).toBeCloseTo(0.7, 2);
    expect(updated.materialOverrides?.[0]?.emissive).toBeCloseTo(1.25, 2);

    const envEl = buildStageEnvironmentSection(panelHost);
    expect(envEl.querySelector('#add-liquid-btn')).toBeTruthy();
    expect(envEl.querySelector('#enable-land-btn')).toBeTruthy();
  });

  it('matches WebCrypto SHA-256 synchronously across empty, short, and multi-block payloads', async () => {
    const samples = [
      new Uint8Array(0),
      new TextEncoder().encode('astrolabe-terrain-alnd'),
      new Uint8Array(200).map((_, i) => (i * 37) & 0xff),
    ];
    for (const s of samples) {
      expect(sha256HexSync(s)).toBe(await sha256Hex(s));
    }
  });

  it('keeps zero innerHTML, shell.ts <= 920 LOC, and every studio file <= 1200 LOC', () => {
    const protoDir = path.resolve(__dirname, '../src/studio');
    for (const file of collectTsFiles(protoDir)) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `innerHTML forbidden in ${file}`).not.toContain('innerHTML');
      const lines = text.split(/\r?\n/).length;
      expect(lines, `${file} exceeds 1200 LOC`).toBeLessThanOrEqual(1200);
    }
    const shellPath = path.join(protoDir, 'app/shell.ts');
    const shellLines = fs.readFileSync(shellPath, 'utf8').split(/\r?\n/).length;
    expect(shellLines).toBeLessThanOrEqual(920);
  });
});
