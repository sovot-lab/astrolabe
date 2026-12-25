// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTwoRoomCryptFixture,
  listAllNodes,
  ProjectStore,
  type AstrolabeDocument,
  type StageAmbientZone,
  type StageLiquidPlane,
  type TriggerComponent,
} from '@astrolabe/core';
import type { FlowGraphDiagnostic, FlowGraphEdge, FlowGraphNode, FlowGraphReport, WireConnectionKind } from '@astrolabe/simulation';

let customFlowReport: FlowGraphReport | null = null;

vi.mock('@astrolabe/simulation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@astrolabe/simulation')>();
  return {
    ...actual,
    buildFlowGraph: (doc: AstrolabeDocument): FlowGraphReport => {
      if (customFlowReport) return customFlowReport;
      const nodes: FlowGraphNode[] = [];
      const edges: FlowGraphEdge[] = [];
      const diagnostics: FlowGraphDiagnostic[] = [];
      const all = listAllNodes(doc);
      let row = 0;

      for (const n of all) {
        const trig = n.components.find((c) => c.kind === 'trigger') as TriggerComponent | undefined;
        const script = n.components.find((c) => c.kind === 'scriptRule');
        const enc = n.components.find((c) => c.kind === 'encounter');
        const portal = n.components.find((c) => c.kind === 'portalLink');
        if (trig) {
          const targetId = trig.action.targetNodeId;
          const broken = Boolean(targetId && !doc.nodes[targetId]);
          const unwired = !targetId;
          nodes.push({
            id: n.id,
            label: n.name,
            kind: 'trigger',
            layer: 0,
            x: 24,
            y: 24 + row++ * 84,
            detail: trig.action.kind,
            hasWarning: unwired || broken,
          });
          if (targetId) {
            edges.push({
              id: `e-${n.id}-${targetId}`,
              sourceId: n.id,
              targetId,
              kind: 'triggerTarget',
              label: 'triggers',
              broken,
            });
          }
          if (unwired) {
            diagnostics.push({
              code: 'UNWIRED_TRIGGER',
              severity: 'warn',
              nodeId: n.id,
              message: `Trigger ${n.name} has no target.`,
            });
          }
          if (broken) {
            diagnostics.push({
              code: 'BROKEN_TARGET_REF',
              severity: 'error',
              nodeId: n.id,
              message: `Trigger ${n.name} points to missing node ${targetId}.`,
            });
          }
        } else if (script) {
          nodes.push({
            id: n.id,
            label: n.name,
            kind: 'scriptRule',
            layer: 1,
            x: 260,
            y: 24 + row++ * 84,
            hasWarning: false,
          });
        } else if (enc) {
          nodes.push({
            id: n.id,
            label: n.name,
            kind: 'encounter',
            layer: 2,
            x: 500,
            y: 24 + row++ * 84,
            hasWarning: false,
          });
        } else if (portal) {
          nodes.push({
            id: n.id,
            label: n.name,
            kind: 'portalLink',
            layer: 3,
            x: 720,
            y: 24 + row++ * 84,
            hasWarning: false,
          });
        }
      }

      return {
        nodes,
        edges,
        diagnostics,
        summary: {
          nodeCount: nodes.length,
          edgeCount: edges.length,
          warningCount: diagnostics.filter((d) => d.severity === 'warn').length,
          errorCount: diagnostics.filter((d) => d.severity === 'error').length,
        },
      };
    },
    wireFlowConnection: (
      store: ProjectStore,
      opts: { sourceNodeId: string; targetNodeId: string; wireKind: WireConnectionKind },
    ) => {
      const src = store.activeDoc.nodes[opts.sourceNodeId];
      const tgt = store.activeDoc.nodes[opts.targetNodeId];
      if (!src || !tgt) return { ok: false, error: 'Missing source or target node.' };
      if (opts.wireKind === 'trigger') {
        const trig = src.components.find((c) => c.kind === 'trigger') as TriggerComponent | undefined;
        if (!trig) return { ok: false, error: 'Source node has no trigger component.' };
        const next = src.components.map((c) =>
          c.kind === 'trigger'
            ? { ...c, action: { ...c.action, targetNodeId: opts.targetNodeId } }
            : c,
        );
        store.updateNode(opts.sourceNodeId, { components: next }, 'Wire trigger target');
        return { ok: true };
      }
      if (opts.wireKind === 'scriptSource') {
        const script = tgt.components.find((c) => c.kind === 'scriptRule');
        if (!script) return { ok: false, error: 'Target node has no scriptRule component.' };
        const next = tgt.components.map((c) =>
          c.kind === 'scriptRule'
            ? { ...c, sourceNodeId: opts.sourceNodeId }
            : c,
        );
        store.updateNode(opts.targetNodeId, { components: next }, 'Wire script source');
        return { ok: true };
      }
      return { ok: true };
    },
  };
});

import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { bindShellKeyboard } from '../src/studio/app/keyboardController.ts';
import { StageController, type StageControllerHost } from '../src/studio/app/stageController.ts';
import { buildAmbientZonesSection } from '../src/studio/panels/ambientZonePanel.ts';
import { renderFlowGraphModal, resetFlowGraphModalState } from '../src/studio/panels/flowGraphModal.ts';
import { renderBottomDock } from '../src/studio/panels/stageBars.ts';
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

function createHarness() {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const walkZones: StageAmbientZone[][] = [];
  const walkLiquids: StageLiquidPlane[][] = [];
  const toasts: string[] = [];

  const renderer = {
    walkMode: false,
    tool: 'select' as const,
    snapStepM: 0.25,
    subSelect: 'whole' as const,
    camera: { yaw: 0, pitch: 0.4, dist: 20, target: [0, 0, 0] as [number, number, number], walkPos: [0, 1.65, 0] as [number, number, number], walkYaw: 0, walkPitch: 0 },
    walkRuntime: {
      heldKeys: new Set<string>(),
      setStageLiquids: vi.fn((l: readonly StageLiquidPlane[]) => walkLiquids.push(l.map((x) => ({ ...x })))),
      setAmbientZones: vi.fn((z: readonly StageAmbientZone[]) => walkZones.push(z.map((x) => ({ ...x })))),
      sim: { resetForStageSwitch: vi.fn() },
      setMessage: vi.fn(),
    },
    applyStageEnvironment: vi.fn(),
    invalidateScene: vi.fn(),
    frameDocument: vi.fn(),
    render: vi.fn(),
    focusOnNode: vi.fn(),
    spatialWorld: { floorsAt: () => [], findWalkSpawn: () => ({ pos: [0, 1.65, 0] as [number, number, number] }) },
  };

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
    libraryOpen: false,
    missingPopoverOpen: false,
    recoverySnapshot: null,
    setLastDocId: vi.fn(),
    cancelPlacement: vi.fn(),
    syncUi: vi.fn(),
    showToast: (msg) => toasts.push(msg),
    selectNodes: (ids) => session.setSelection(ids),
  };

  const controller = new StageController(stageHost);
  const panelHost: StudioPanelHost = {
    store,
    assets: stageHost.assets,
    renderer: stageHost.renderer,
    easyBuild: { enabled: false, toggle: vi.fn(), hasMagneticPlacement: () => false } as unknown as StudioPanelHost['easyBuild'],
    session,
    target: 'dfu',
    compileResult: null,
    get selectedNodeId() { return session.selectedNodeId; },
    set selectedNodeId(id: string | null) { session.selectOnly(id); },
    get selectedNodeIds() { return session.selectedNodeIds; },
    libraryOpen: false,
    libraryTab: 'dungeons',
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
    showToast: stageHost.showToast,
    selectNodes: stageHost.selectNodes,
    copySelection: () => 0,
    pasteClipboard: () => [],
    setTarget: vi.fn(),
    setTool: vi.fn(),
    toggleWalkMode: vi.fn(),
    toggleFlowGraph: vi.fn((open?: boolean) => {
      panelHost.flowGraphOpen = open ?? !panelHost.flowGraphOpen;
      panelHost.syncUi();
    }),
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
    updateStageLiquids: (l) => controller.updateStageLiquids(l),
    updateStageAmbientZones: (z) => controller.updateStageAmbientZones(z),
    enableSculptableLand: () => { controller.enableSculptableLand(); },
    getSculptBrush: () => controller.getSculptBrush(),
    setSculptBrush: (b) => controller.setSculptBrush(b),
    importCustomMeshFile: (n, b) => controller.importCustomMeshFile(n, b),
    updateOverworldSlot: (p) => controller.updateOverworldSlot(p),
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

  return { store, session, renderer, controller, panelHost, walkZones, toasts };
}

function seedFlowNodes(store: ProjectStore) {
  store.addNode({
    id: 'trig-unwired',
    parentId: null,
    name: 'Entry Plate',
    kind: 'trigger',
    t: [1, 0, 1],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'script' } }],
  });
  store.addNode({
    id: 'trig-broken',
    parentId: null,
    name: 'Broken Switch',
    kind: 'trigger',
    t: [2, 0, 2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'door', targetNodeId: 'missing-door' } }],
  });
  store.addNode({
    id: 'scr-open',
    parentId: null,
    name: 'Open Vault Rule',
    kind: 'script',
    t: [3, 0, 3],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'scriptRule', triggerEvent: 'onEnter', actions: [] }],
  });
  store.addNode({
    id: 'enc-guard',
    parentId: null,
    name: 'Crypt Guard',
    kind: 'encounter',
    t: [5, 0, 1],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'encounter', enemyId: 1, enemyName: 'Skeleton', count: 1, levelTier: 1 }],
  });
  store.addNode({
    id: 'portal-exit',
    parentId: null,
    name: 'Surface Gate',
    kind: 'exit',
    t: [8, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'portalLink', targetStageId: 'overworld', portalKind: 'dungeon_door' }],
  });
}

describe('Wave F UI: Flow Graph modal and Ambient Zones', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    customFlowReport = null;
    resetFlowGraphModalState();
  });

  it('renders Flow Graph SVG nodes, curved broken edges, warning dots, filters, and diagnostics', () => {
    const { store, panelHost, renderer } = createHarness();
    seedFlowNodes(store);
    panelHost.flowGraphOpen = true;
    panelHost.selectedNodeId = 'scr-open';

    renderFlowGraphModal(panelHost);
    const modal = document.getElementById('flow-graph-modal')!;
    expect(modal).toBeTruthy();
    expect(modal.hidden).toBe(false);
    expect(modal.textContent).toContain('Scenario & Action Flow Graph');
    expect(modal.textContent).toContain('8 nodes');
    expect(modal.textContent).toContain('1 edges');
    expect(modal.textContent).toContain('3 warnings');

    const svg = modal.querySelector('#flow-graph-svg')!;
    expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg.querySelectorAll('.flow-node').length).toBe(8);
    expect(svg.querySelectorAll('.flow-node-box[rx="2"]').length).toBe(8);
    expect(svg.querySelectorAll('.flow-port-in').length).toBe(8);
    expect(svg.querySelectorAll('.flow-port-out').length).toBe(8);
    expect(svg.querySelector('.flow-node[data-node-id="scr-open"] .flow-node-box')?.getAttribute('filter')).toBe('url(#flow-node-glow)');
    expect(svg.querySelectorAll('.flow-warn-dot').length).toBe(3);

    const brokenEdge = svg.querySelector('.flow-edge.is-broken path')!;
    expect(brokenEdge.getAttribute('stroke-dasharray')).toBe('5 4');
    expect(brokenEdge.getAttribute('d')).toContain(' C ');

    // Clicking a node selects and focuses it in the 3D viewport.
    svg.querySelector('.flow-node[data-node-id="enc-guard"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(panelHost.selectedNodeId).toBe('enc-guard');
    expect(renderer.focusOnNode).toHaveBeenCalledWith(store.activeDoc.nodes['enc-guard']);

    // Category filter chips narrow visible nodes.
    (modal.querySelector('[data-flow-filter="actors"]') as HTMLButtonElement).click();
    expect(modal.querySelectorAll('.flow-node').length).toBe(2);
    expect(modal.querySelector('.flow-node[data-node-id="enc-guard"]')).toBeTruthy();

    (modal.querySelector('[data-flow-filter="portals"]') as HTMLButtonElement).click();
    expect(modal.querySelectorAll('.flow-node').length).toBe(1);
    expect(modal.querySelector('.flow-node[data-node-id="portal-exit"]')).toBeTruthy();

    // Clicking a diagnostic row selects and focuses the offending node.
    const diagPanel = modal.querySelector('#flow-graph-diagnostics')!;
    const brokenRow = diagPanel.querySelector('[data-diag-code="BROKEN_TARGET_REF"]') as HTMLButtonElement;
    expect(brokenRow).toBeTruthy();
    brokenRow.click();
    expect(panelHost.selectedNodeId).toBe('trig-broken');
    expect(renderer.focusOnNode).toHaveBeenCalledWith(store.activeDoc.nodes['trig-broken']);
  });

  it('wires connections via Quick Wire bar and port clicks undoably with live SVG refresh', () => {
    const { store, panelHost } = createHarness();
    seedFlowNodes(store);
    panelHost.flowGraphOpen = true;
    renderFlowGraphModal(panelHost);

    const modal = document.getElementById('flow-graph-modal')!;
    const srcSel = modal.querySelector('#flow-wire-source') as HTMLSelectElement;
    const tgtSel = modal.querySelector('#flow-wire-target') as HTMLSelectElement;
    const kindSel = modal.querySelector('#flow-wire-kind') as HTMLSelectElement;
    const connectBtn = modal.querySelector('#flow-wire-connect-btn') as HTMLButtonElement;

    srcSel.value = 'trig-unwired';
    tgtSel.value = 'scr-open';
    kindSel.value = 'trigger';
    connectBtn.click();

    const wiredTrig = store.activeDoc.nodes['trig-unwired']!.components.find((c) => c.kind === 'trigger') as TriggerComponent;
    expect(wiredTrig.action.targetNodeId).toBe('scr-open');
    expect(modal.querySelectorAll('.flow-edge').length).toBe(2);

    // Undo reverts the wired trigger target.
    expect(store.undo()).toBe(true);
    const undoneTrig = store.activeDoc.nodes['trig-unwired']!.components.find((c) => c.kind === 'trigger') as TriggerComponent;
    expect(undoneTrig.action.targetNodeId).toBeUndefined();

    // Port-to-port click wires trigger output -> encounter input (trigger) and trigger -> script (scriptSource).
    renderFlowGraphModal(panelHost);
    const outPort = modal.querySelector('.flow-port-out[data-node-id="trig-unwired"]')!;
    outPort.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const encInPort = modal.querySelector('.flow-port-in[data-node-id="enc-guard"]')!;
    encInPort.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const reWired = store.activeDoc.nodes['trig-unwired']!.components.find((c) => c.kind === 'trigger') as TriggerComponent;
    expect(reWired.action.targetNodeId).toBe('enc-guard');

    const outPort2 = modal.querySelector('.flow-port-out[data-node-id="trig-unwired"]')!;
    outPort2.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const scrInPort = modal.querySelector('.flow-port-in[data-node-id="scr-open"]')!;
    scrInPort.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const scrComp = store.activeDoc.nodes['scr-open']!.components.find((c) => c.kind === 'scriptRule') as { sourceNodeId?: string };
    expect(scrComp.sourceNodeId).toBe('trig-unwired');

    // Close button closes modal.
    (modal.querySelector('#flow-graph-close-btn') as HTMLButtonElement).click();
    expect(panelHost.flowGraphOpen).toBe(false);
  });

  it('mounts Flow button in bottom dock and supports Shift+G toggle and Escape close', () => {
    const { panelHost, renderer, store, session } = createHarness();
    const dockEl = document.createElement('nav');
    renderBottomDock(panelHost, dockEl);

    const flowBtn = dockEl.querySelector('#flow-graph-btn') as HTMLButtonElement;
    expect(flowBtn).toBeTruthy();
    expect(flowBtn.textContent).toContain('Flow');
    flowBtn.click();
    expect(panelHost.flowGraphOpen).toBe(true);

    bindShellKeyboard({
      store,
      renderer: renderer as never,
      easyBuild: panelHost.easyBuild as never,
      renderWalkHud: () => undefined,
      session,
      compileResult: null,
      selectedNodeId: null,
      selectedNodeIds: new Set(),
      paletteOpen: false,
      startModalOpen: false,
      aboutModalOpen: false,
      get flowGraphOpen() { return panelHost.flowGraphOpen; },
      set flowGraphOpen(v) { panelHost.flowGraphOpen = v; },
      libraryOpen: false,
      artifactPreviewPath: null,
      hasPendingTargetPick: () => false,
      hasPendingPlacement: () => false,
      selectNodes: () => undefined,
      copySelection: () => 0,
      pasteClipboard: () => [],
      setTool: panelHost.setTool,
      toggleWalkMode: panelHost.toggleWalkMode,
      toggleFlowGraph: panelHost.toggleFlowGraph,
      closeArtifactPreview: () => undefined,
      cancelTargetPick: () => undefined,
      cancelPlacement: () => undefined,
      syncUi: panelHost.syncUi,
      showToast: panelHost.showToast,
      triggerExport: panelHost.triggerExport,
    });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panelHost.flowGraphOpen).toBe(false);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'G', shiftKey: true }));
    expect(panelHost.flowGraphOpen).toBe(true);
    expect(panelHost.setTool).not.toHaveBeenCalledWith('move');
  });

  it('adds, edits, switches shape, removes, and undoes Ambient Zones with Walk sync', () => {
    const { store, panelHost, walkZones } = createHarness();
    const envRoot = buildStageEnvironmentSection(panelHost);
    expect(envRoot.querySelector('#add-ambient-zone-btn')).toBeTruthy();

    let sec = buildAmbientZonesSection(panelHost);
    (sec.querySelector('#add-ambient-zone-btn') as HTMLButtonElement).click();

    let zones = store.currentStage.environment.atmosphere.ambientZones ?? [];
    expect(zones.length).toBe(1);
    expect(zones[0]!.shape).toBe('box');
    expect(walkZones[walkZones.length - 1]!.length).toBe(1);

    sec = buildAmbientZonesSection(panelHost);
    const card = sec.querySelector('.zone-card')!;
    const keyIn = card.querySelector('.zone-key-input') as HTMLInputElement;
    keyIn.value = 'crypt-mist';
    keyIn.dispatchEvent(new Event('change'));

    const cxIn = card.querySelector('.zone-center-x input') as HTMLInputElement;
    cxIn.value = '12';
    cxIn.dispatchEvent(new Event('change'));

    const falloffIn = card.querySelector('.zone-falloff-input') as HTMLInputElement;
    falloffIn.value = '4.5';
    falloffIn.dispatchEvent(new Event('change'));

    const sfxIn = card.querySelector('.zone-ambient-sound-input') as HTMLInputElement;
    sfxIn.value = 'wind-cave';
    sfxIn.dispatchEvent(new Event('change'));

    const musicIn = card.querySelector('.zone-music-track-input') as HTMLInputElement;
    musicIn.value = 'crypt-theme';
    musicIn.dispatchEvent(new Event('change'));

    const fogModeSel = card.querySelector('.zone-fog-mode-select') as HTMLSelectElement;
    fogModeSel.value = 'exp2';
    fogModeSel.dispatchEvent(new Event('change'));

    const fogDensityIn = card.querySelector('.zone-fog-density-input') as HTMLInputElement;
    fogDensityIn.value = '0.08';
    fogDensityIn.dispatchEvent(new Event('change'));

    const fogColorIn = card.querySelector('.zone-fog-color-input') as HTMLInputElement;
    fogColorIn.value = '#336699';
    fogColorIn.dispatchEvent(new Event('change'));

    const shapeSel = card.querySelector('.zone-shape-select') as HTMLSelectElement;
    shapeSel.value = 'sphere';
    shapeSel.dispatchEvent(new Event('change'));

    sec = buildAmbientZonesSection(panelHost);
    const radIn = sec.querySelector('.zone-radius-input') as HTMLInputElement;
    expect(radIn).toBeTruthy();
    radIn.value = '14';
    radIn.dispatchEvent(new Event('change'));

    zones = store.currentStage.environment.atmosphere.ambientZones ?? [];
    expect(zones[0]).toMatchObject({
      key: 'crypt-mist',
      shape: 'sphere',
      center: [12, 0, 0],
      radius: 14,
      falloffMeters: 4.5,
      ambientSound: 'wind-cave',
      musicTrack: 'crypt-theme',
    });
    expect(zones[0]!.fogOverride?.mode).toBe('exp2');
    expect(zones[0]!.fogOverride?.density).toBeCloseTo(0.08, 3);
    expect(zones[0]!.fogOverride?.color[0]).toBeCloseTo(0x33 / 255, 2);
    expect(walkZones[walkZones.length - 1]![0]!.key).toBe('crypt-mist');

    // Remove button clears zone and syncs Walk Mode.
    (sec.querySelector('.zone-remove-btn') as HTMLButtonElement).click();
    expect(store.currentStage.environment.atmosphere.ambientZones).toBeUndefined();
    expect(walkZones[walkZones.length - 1]!.length).toBe(0);

    // Undo restores the removed zone.
    expect(store.undo()).toBe(true);
    expect(store.currentStage.environment.atmosphere.ambientZones?.length).toBe(1);
  });

  it('routes skip-column, same-column, and backward edges through compact inter-row corridors without card accents', () => {
    const { store, panelHost } = createHarness();
    seedFlowNodes(store);
    // 5-row fallback-spaced layout (col * 252, row * 88) matching Two-Room Crypt topology.
    const rowY = (r: number) => r * 88;
    const colX = (c: number) => c * 252;
    customFlowReport = {
      nodes: [
        { id: 'scr-lever', label: 'Shrine Lever Script', kind: 'scriptRule', layer: 1, x: colX(1), y: rowY(0), detail: 'onInteract' },
        { id: 'loot-chest', label: 'Silver Key Chest', kind: 'loot', layer: 2, x: colX(2), y: rowY(0), detail: 'grants:silver' },
        { id: 'arch-gate', label: 'Connecting Stone Archway', kind: 'target', layer: 3, x: colX(3), y: rowY(0), detail: 'prim' },
        { id: 'trig-shrine', label: 'Shrine Blessing Trigger', kind: 'trigger', layer: 0, x: colX(0), y: rowY(1), detail: 'message' },
        { id: 'seal-lever', label: 'Seal Lever', kind: 'actionLink', layer: 0, x: colX(0), y: rowY(2), detail: 'door' },
        { id: 'patrol-shrine', label: 'Shrine Guard Patrol', kind: 'waypointPath', layer: 2, x: colX(2), y: rowY(2), detail: '4 pts' },
        { id: 'beat-2', label: 'Beat 2', kind: 'scenarioBeat', layer: 3, x: colX(3), y: rowY(2), detail: '#2 objective' },
        { id: 'skel-guard', label: 'Skeleton Guardian', kind: 'encounter', layer: 2, x: colX(2), y: rowY(3), detail: 'Skeleton' },
        { id: 'reliquary', label: 'Tilted Sun Reliquary', kind: 'target', layer: 3, x: colX(3), y: rowY(3), detail: 'door' },
        { id: 'patrol-b', label: 'Patrol Route B', kind: 'waypointPath', layer: 2, x: colX(2), y: rowY(4), detail: '3 pts' },
      ],
      edges: [
        { id: 'e-skip', sourceId: 'scr-lever', targetId: 'arch-gate', kind: 'actionLink', label: 'Open Shrine Gate' },
        { id: 'e-patrol', sourceId: 'skel-guard', targetId: 'patrol-shrine', kind: 'patrolRoute', label: 'patrol' },
        { id: 'e-back', sourceId: 'beat-2', targetId: 'trig-shrine', kind: 'beatTarget', label: 'objective' },
        { id: 'e-door', sourceId: 'seal-lever', targetId: 'reliquary', kind: 'actionLink', label: 'door' },
      ],
      diagnostics: [],
      summary: { nodeCount: 10, edgeCount: 4, warningCount: 0, errorCount: 0 },
    };

    panelHost.flowGraphOpen = true;
    renderFlowGraphModal(panelHost);
    const modal = document.getElementById('flow-graph-modal')!;
    const svg = modal.querySelector('#flow-graph-svg')!;

    // Dot-grid SVG pattern and background rect exist.
    expect(svg.querySelector('defs pattern#flow-dot-grid')).toBeTruthy();
    expect(svg.querySelector('rect.flow-grid-bg')?.getAttribute('fill')).toBe('url(#flow-dot-grid)');

    // Anti-fingernail regression guards: no clip path, left accent strips, or badge mini-pill boxes.
    expect(svg.querySelector('#flow-node-clip')).toBeNull();
    expect(svg.querySelectorAll('.flow-node-accent').length).toBe(0);
    expect(svg.querySelectorAll('.flow-node-badge-bg').length).toBe(0);
    expect(svg.querySelectorAll('.flow-node-badge').length).toBe(10);

    // Every edge label sits on a rounded backing pill immediately behind it.
    const edgeGroups = svg.querySelectorAll('.flow-edge');
    expect(edgeGroups.length).toBe(4);
    for (const edgeG of edgeGroups) {
      const bg = edgeG.querySelector('rect.flow-edge-label-bg');
      const txt = edgeG.querySelector('text.flow-edge-label');
      expect(bg).toBeTruthy();
      expect(txt).toBeTruthy();
      expect(bg!.nextElementSibling).toBe(txt);
      expect(Number(bg!.getAttribute('width'))).toBeGreaterThanOrEqual(32);
    }

    const parseCoords = (d: string): Array<[number, number]> => {
      const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      const pairs: Array<[number, number]> = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pairs.push([nums[i]!, nums[i + 1]!]);
      return pairs;
    };
    const patrolBBottom = rowY(4) + 54;

    // Skip-column Open Shrine Gate clears Silver Key Chest (>= 12px above y=0) and stays compact.
    const skipG = svg.querySelector('.flow-edge[data-edge-id="e-skip"]')!;
    expect(skipG.getAttribute('data-route-kind')).toBe('skip-above');
    const skipRailMatch = skipG.querySelector('path')!.getAttribute('d')!.match(/L\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/);
    expect(skipRailMatch).toBeTruthy();
    const skipRailY = Number(skipRailMatch![2]);
    expect(skipRailY).toBeLessThanOrEqual(-12);
    expect(skipRailY).toBeGreaterThanOrEqual(-36);

    // Same-column patrol routes locally in the row 2/3 corridor without dropping below Patrol Route B.
    const patrolG = svg.querySelector('.flow-edge[data-edge-id="e-patrol"]')!;
    expect(patrolG.getAttribute('data-route-kind')).toBe('backward');
    const patrolYs = parseCoords(patrolG.querySelector('path')!.getAttribute('d')!).map(([, y]) => y);
    expect(Math.max(...patrolYs)).toBeLessThan(patrolBBottom);
    const patrolRailY = Number(patrolG.querySelector('rect.flow-edge-label-bg')!.getAttribute('y')) + 8;
    expect(patrolRailY).toBeGreaterThan(rowY(2) + 54);
    expect(patrolRailY).toBeLessThan(rowY(3));

    // Backward objective routes in the row 1/2 corridor strictly above row 3.
    const backG = svg.querySelector('.flow-edge[data-edge-id="e-back"]')!;
    expect(backG.getAttribute('data-route-kind')).toBe('backward');
    const backYs = parseCoords(backG.querySelector('path')!.getAttribute('d')!).map(([, y]) => y);
    expect(Math.max(...backYs)).toBeLessThan(rowY(3));
    const backRailY = Number(backG.querySelector('rect.flow-edge-label-bg')!.getAttribute('y')) + 8;
    expect(backRailY).toBeGreaterThan(rowY(1) + 54);
    expect(backRailY).toBeLessThan(rowY(2));

    // Forward door clears Skeleton Guardian through the row 2/3 corridor without dropping below Patrol Route B.
    const doorG = svg.querySelector('.flow-edge[data-edge-id="e-door"]')!;
    const doorYs = parseCoords(doorG.querySelector('path')!.getAttribute('d')!).map(([, y]) => y);
    expect(Math.max(...doorYs)).toBeLessThan(patrolBBottom);
    const doorRailMatch = doorG.querySelector('path')!.getAttribute('d')!.match(/L\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/);
    if (doorRailMatch) {
      const doorRailY = Number(doorRailMatch[2]);
      expect(doorRailY).toBeGreaterThan(rowY(2) + 54);
      expect(doorRailY).toBeLessThan(rowY(3));
    }

    // Compact dynamic viewBox encloses all edge control/rail points and label pills.
    const [vbX, vbY, vbW, vbH] = svg.getAttribute('viewBox')!.split(/\s+/).map(Number) as [number, number, number, number];
    expect(vbH).toBeLessThan(520);
    for (const p of svg.querySelectorAll('.flow-edge path')) {
      for (const [x, y] of parseCoords(p.getAttribute('d')!)) {
        expect(x).toBeGreaterThanOrEqual(vbX);
        expect(x).toBeLessThanOrEqual(vbX + vbW);
        expect(y).toBeGreaterThanOrEqual(vbY);
        expect(y).toBeLessThanOrEqual(vbY + vbH);
      }
    }
    for (const bg of svg.querySelectorAll('.flow-edge-label-bg')) {
      const rx = Number(bg.getAttribute('x'));
      const ry = Number(bg.getAttribute('y'));
      const rw = Number(bg.getAttribute('width'));
      const rh = Number(bg.getAttribute('height'));
      expect(rx).toBeGreaterThanOrEqual(vbX);
      expect(rx + rw).toBeLessThanOrEqual(vbX + vbW);
      expect(ry).toBeGreaterThanOrEqual(vbY);
      expect(ry + rh).toBeLessThanOrEqual(vbY + vbH);
    }
  });

  it('supports header zoom controls, armed-wire status banner cancel, and Quick Wire arrow separators', () => {
    const { store, panelHost } = createHarness();
    seedFlowNodes(store);
    panelHost.flowGraphOpen = true;
    renderFlowGraphModal(panelHost);

    const modal = document.getElementById('flow-graph-modal')!;
    const svg = modal.querySelector('#flow-graph-svg') as SVGSVGElement;
    const zoomOut = modal.querySelector('#flow-zoom-out') as HTMLButtonElement;
    const zoomReset = modal.querySelector('#flow-zoom-reset') as HTMLButtonElement;
    const zoomIn = modal.querySelector('#flow-zoom-in') as HTMLButtonElement;
    const zoomFit = modal.querySelector('#flow-zoom-fit') as HTMLButtonElement;

    expect(zoomOut).toBeTruthy();
    expect(zoomReset).toBeTruthy();
    expect(zoomIn).toBeTruthy();
    expect(zoomFit).toBeTruthy();
    expect(zoomFit.textContent).toBe('Fit');
    expect(zoomFit.classList.contains('active')).toBe(true);
    expect(svg.style.width).toBe('100%');

    zoomIn.click();
    expect(zoomReset.textContent).toBe('125%');
    expect(zoomFit.classList.contains('active')).toBe(false);
    expect(svg.dataset.zoom).toBe('1.25');
    expect(svg.style.width.endsWith('px')).toBe(true);

    zoomOut.click();
    expect(zoomReset.textContent).toBe('100%');
    zoomOut.click();
    expect(zoomReset.textContent).toBe('75%');

    zoomReset.click();
    expect(zoomReset.textContent).toBe('100%');
    expect(svg.dataset.fit).toBe('false');

    zoomFit.click();
    expect(zoomFit.classList.contains('active')).toBe(true);
    expect(svg.dataset.fit).toBe('true');
    expect(svg.style.width).toBe('100%');

    // Quick Wire bar shows arrow separators between Source, Kind, and Target.
    const seps = modal.querySelectorAll('.flow-wire-sep');
    expect(seps.length).toBe(2);
    expect(seps[0]!.textContent).toBe('→');
    expect(seps[1]!.textContent).toBe('→');

    // Arming an output port shows the status banner with Cancel button.
    expect(modal.querySelector('#flow-wire-banner')).toBeNull();
    const outPort = modal.querySelector('.flow-port-out[data-node-id="trig-unwired"]')!;
    outPort.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    const banner = modal.querySelector('#flow-wire-banner')!;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain('Entry Plate');
    expect(banner.textContent).toContain('Click a target node');

    const cancelBtn = modal.querySelector('#flow-wire-cancel-btn') as HTMLButtonElement;
    expect(cancelBtn).toBeTruthy();
    expect(cancelBtn.textContent).toBe('Cancel');
    cancelBtn.click();

    expect(modal.querySelector('#flow-wire-banner')).toBeNull();
    expect(modal.querySelector('.flow-port-out.is-armed')).toBeNull();
  });

  it('enforces zero innerHTML and LOC budgets across studio', () => {
    const protoDir = path.resolve(__dirname, '../src/studio');
    for (const file of collectTsFiles(protoDir)) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `innerHTML forbidden in ${file}`).not.toContain('innerHTML');
      const lines = text.split(/\r?\n/).length;
      expect(lines, `${file} exceeds 1200 LOC`).toBeLessThanOrEqual(1200);
    }
    const shellLoc = fs.readFileSync(path.join(protoDir, 'app/shell.ts'), 'utf8').split(/\r?\n/).length;
    const stageLoc = fs.readFileSync(path.join(protoDir, 'app/stageController.ts'), 'utf8').split(/\r?\n/).length;
    expect(shellLoc).toBeLessThanOrEqual(920);
    expect(stageLoc).toBeLessThanOrEqual(1200);
  });
});
