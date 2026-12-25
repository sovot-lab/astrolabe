// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createTwoRoomCryptFixture,
  decodeTerrainBlob,
  ProjectStore,
  type PoimMeshComponent,
  type StageLiquidPlane,
} from '@astrolabe/core';
import { DEFAULT_SPLAT_PALETTE } from '@astrolabe/spatial';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { StageController, type StageControllerHost } from '../src/studio/app/stageController.ts';
import { buildPoimMeshSection, buildTerrainSculptSection } from '../src/studio/panels/liquidSculptPanel.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function buildTexturedGlbBytes(pngBytes: Uint8Array): Uint8Array {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1]);
  const indices = new Uint16Array([0, 1, 2]);
  const posBytes = new Uint8Array(positions.buffer);
  const uvBytes = new Uint8Array(uvs.buffer);
  const idxBytes = new Uint8Array(indices.buffer);
  const pad4 = (n: number) => (n + 3) & ~3;

  const offPos = 0;
  const offUv = pad4(offPos + posBytes.byteLength);
  const offIdx = pad4(offUv + uvBytes.byteLength);
  const offPng = pad4(offIdx + idxBytes.byteLength);
  const binLen = pad4(offPng + pngBytes.byteLength);
  const bin = new Uint8Array(binLen);
  bin.set(posBytes, offPos);
  bin.set(uvBytes, offUv);
  bin.set(idxBytes, offIdx);
  bin.set(pngBytes, offPng);

  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: offPos, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: offUv, byteLength: uvBytes.byteLength },
      { buffer: 0, byteOffset: offIdx, byteLength: idxBytes.byteLength },
      { buffer: 0, byteOffset: offPng, byteLength: pngBytes.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    images: [{ bufferView: 3, mimeType: 'image/png', name: 'crate_albedo' }],
    textures: [{ source: 0 }],
    materials: [{ name: 'CrateMat', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{
      name: 'CrateMesh',
      primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }],
    }],
    nodes: [{ mesh: 0, name: 'Crate' }],
    scenes: [{ nodes: [0] }],
    scene: 0,
  };

  const jsonRaw = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPadLen = pad4(jsonRaw.byteLength);
  const jsonChunk = new Uint8Array(jsonPadLen);
  jsonChunk.fill(0x20);
  jsonChunk.set(jsonRaw);

  const totalLen = 12 + 8 + jsonPadLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  dv.setUint32(12, jsonPadLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonChunk, 20);
  const binOff = 20 + jsonPadLen;
  dv.setUint32(binOff, binLen, true);
  dv.setUint32(binOff + 4, 0x004e4942, true);
  out.set(bin, binOff + 8);
  return out;
}

function createHarness() {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const walkLiquids: StageLiquidPlane[][] = [];
  const renderer = {
    walkMode: false,
    camera: { yaw: 0, pitch: 0.4, dist: 20, target: [4, 1, 2] as [number, number, number], walkPos: [0, 1.65, 0] as [number, number, number], walkYaw: 0, walkPitch: 0 },
    subSelect: 'whole' as const,
    sculptBrush: null as unknown,
    walkRuntime: {
      ambientMixer: {
        getAudioSettings: () => ({ volume: 0.75, muted: false }),
        toggleMute: vi.fn(),
        setMasterVolume: vi.fn(),
      },
      setStageLiquids: vi.fn((liquids: readonly StageLiquidPlane[]) => {
        walkLiquids.push(liquids.map((l) => ({ ...l })));
      }),
      snapshotHud: () => ({
        flyMode: false,
        pointerLocked: false,
        playerHp: 92,
        playerMaxHp: 100,
        activeCombatant: { nodeId: 'e1', name: 'Skeleton', hp: 18, maxHp: 30 },
        canAttack: true,
        inLiquid: { key: 'l1', kind: 'lava', submerged: false, swimmable: false, damagePerSec: 12 },
        keys: ['Brass Key'],
        completedBeats: ['b1'],
        killedCount: 1,
        canSimulateKill: true,
        canSimulateTrigger: false,
        prompt: 'Open Door',
        message: 'Ready',
      }),
      attack: vi.fn(),
      simulateKill: vi.fn(),
      simulateTrigger: vi.fn(),
      flyMode: false,
      velY: 0,
      grounded: true,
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
    libraryOpen: true,
    missingPopoverOpen: false,
    recoverySnapshot: null,
    setLastDocId: vi.fn(),
    cancelPlacement: vi.fn(),
    syncUi: vi.fn(),
    showToast: vi.fn(),
    selectNodes: (ids) => session.setSelection(ids),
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
    get selectedNodeId() { return session.selectedNodeId; },
    set selectedNodeId(id: string | null) { session.selectOnly(id); },
    get selectedNodeIds() { return session.selectedNodeIds; },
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
    enableSculptableLand: () => { controller.enableSculptableLand(); },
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

  return { store, renderer, controller, panelHost };
}

describe('Wave E UI: Walk HUD row, splat paint, nature scatter, GLB textures, classic picker, and budgets', () => {
  it('renders single-row Walk HUD header with compact hints and chips on row 2', () => {
    const { renderer, panelHost } = createHarness();
    renderer.walkMode = true;
    const walkHudEl = document.createElement('div');
    const debugEl = document.createElement('div');
    const crossEl = document.createElement('div');
    renderWalkHud(panelHost, walkHudEl, debugEl, crossEl, true);

    const head = walkHudEl.querySelector('.walk-hud-head') as HTMLElement;
    const sub = walkHudEl.querySelector('.walk-hud-sub') as HTMLElement;
    expect(head).toBeTruthy();
    expect(sub).toBeTruthy();
    expect(head.children.length).toBe(5);
    expect(head.querySelector('#walk-audio-mute-btn')).toBeTruthy();
    expect(head.querySelector('#walk-audio-volume')).toBeTruthy();
    expect(head.querySelector('.walk-hud-badge')?.textContent).toBe('Walk Mode (Grounded)');
    expect(head.querySelector('.walk-hud-keys')?.textContent).toBe(
      'WASD Move · Click Look · E Use · X Attack · N Fly · F Exit',
    );
    expect(head.querySelector('#walk-fly-toggle')?.textContent).toBe('Fly: Off [N]');
    expect(head.querySelector('#walk-exit-btn')?.textContent).toBe('Exit Walk [F]');

    expect(sub.querySelector('#walk-player-hp')?.textContent).toBe('HP 92/100');
    expect(sub.querySelector('#walk-combatant-hp')?.textContent).toBe('Skeleton 18/30');
    expect(sub.querySelector('#walk-liquid-chip')?.textContent).toContain('lava');
    expect(sub.querySelector('#walk-attack-btn')).toBeTruthy();
    expect(sub.querySelector('.walk-hud-prompt')?.textContent).toBe('[E] Open Door');

    const viewportCss = fs.readFileSync(path.resolve(__dirname, '../src/studio/styles/viewport.css'), 'utf8');
    expect(viewportCss).toContain('flex-wrap: nowrap');
    expect(viewportCss).toContain('.walk-hud-head');
  });

  it('passes currentStageId directly to serializeClipboardSubtrees in shell.ts', () => {
    const shellText = fs.readFileSync(path.resolve(__dirname, '../src/studio/app/shell.ts'), 'utf8');
    expect(shellText).toContain('serializeClipboardSubtrees(this.store.activeDoc, ids, this.store.currentStageId)');
    expect(shellText).not.toContain('payload.sourceStageId = this.store.currentStageId');
    expect(shellText).toContain('this.renderer.sampleLandHeight = (x, z) => this.stages.sampleActiveLandHeight(x, z)');
  });

  it('populates splat palette UI, paints terrain splats, and coalesces a stroke into one undo step', () => {
    const { store, controller, panelHost } = createHarness();
    const baseHash = controller.enableSculptableLand();
    const ground = store.currentStage.environment.ground;
    expect(ground.mode).toBe('land');
    if (ground.mode !== 'land') throw new Error('Expected land');
    expect(DEFAULT_SPLAT_PALETTE.length).toBe(6);
    expect(ground.config.splatPalette.length).toBe(6);

    let sec = buildTerrainSculptSection(panelHost);
    const modeSel = sec.querySelector('#sculpt-mode-select') as HTMLSelectElement;
    expect([...modeSel.options].map((o) => o.value)).toContain('paintSplat');
    expect([...modeSel.options].map((o) => o.value)).toContain('scatter');

    modeSel.value = 'paintSplat';
    modeSel.dispatchEvent(new Event('change'));
    sec = buildTerrainSculptSection(panelHost);
    for (let i = 0; i < 6; i++) {
      expect(sec.querySelector(`#splat-slot-${i}`)).toBeTruthy();
    }

    const slot2 = sec.querySelector('#splat-slot-2') as HTMLButtonElement;
    slot2.click();
    expect(controller.getSculptBrush().splatIndex).toBe(2);

    const historyBefore = store.getHistoryEntries().length;
    const c1 = controller.applyTerrainSculptStroke([0, 0, 0], false);
    const c2 = controller.applyTerrainSculptStroke([2, 0, 0], true);
    expect(c1).toBeGreaterThan(0);
    expect(c2).toBeGreaterThan(0);
    expect(store.getHistoryEntries().length).toBe(historyBefore + 1);

    const painted = store.currentStage.environment.ground;
    if (painted.mode !== 'land') throw new Error('Expected land');
    expect(painted.terrainBlobHash).not.toBe(baseHash);
    const data = decodeTerrainBlob(store.blobs.get(painted.terrainBlobHash)!);
    expect(data.splats[16 * 33 + 16]).toBe(2);

    expect(store.undo()).toBe(true);
    const reverted = store.currentStage.environment.ground;
    expect(reverted.mode === 'land' && reverted.terrainBlobHash).toBe(baseHash);
  });

  it('shows scatter UI, snaps placed flats onto sculpted height, and avoids drag flooding', () => {
    const { store, controller, panelHost } = createHarness();
    controller.enableSculptableLand();

    // Raise a hill at the origin using strengthScale = 1.
    controller.setSculptBrush({ active: true, mode: 'raise', radiusM: 12, strength: 1.5, targetHeight: 0 });
    controller.applyTerrainSculptStroke([0, 0, 0], true, 1);
    const moundH = controller.sampleActiveLandHeight(0, 0);
    expect(moundH).not.toBeNull();
    expect(moundH!).toBeGreaterThan(0.5);

    controller.setSculptBrush({ active: true, mode: 'scatter', radiusM: 10, strength: 0.4, targetHeight: 0 });
    let sec = buildTerrainSculptSection(panelHost);
    const presetSel = sec.querySelector('#scatter-preset-select') as HTMLSelectElement;
    const countIn = sec.querySelector('#scatter-count-input') as HTMLInputElement;
    expect(presetSel).toBeTruthy();
    expect(countIn).toBeTruthy();

    presetSel.value = 'rocks';
    presetSel.dispatchEvent(new Event('change'));
    countIn.value = '4';
    countIn.dispatchEvent(new Event('change'));
    expect(controller.getSculptBrush().scatterPreset).toBe('rocks');
    expect(controller.getSculptBrush().scatterCount).toBe(4);

    const historyBefore = store.getHistoryEntries().length;
    const first = controller.applyTerrainSculptStroke([0, 0, 0], false);
    const duringDrag = controller.applyTerrainSculptStroke([1, 0, 1], false);
    const endDrag = controller.applyTerrainSculptStroke([2, 0, 2], true);
    expect(first).toBeGreaterThan(0);
    expect(duringDrag).toBe(0);
    expect(endDrag).toBe(0);
    expect(store.getHistoryEntries().length).toBe(historyBefore + 1);

    const doc = store.activeDoc;
    const groupId = doc.rootOrder.find((id) => doc.nodes[id]?.name === 'Nature Scatter');
    expect(groupId).toBeTruthy();
    const childIds = doc.children[groupId!] ?? [];
    expect(childIds.length).toBe(first);
    for (const cid of childIds) {
      const node = doc.nodes[cid]!;
      expect(node.kind).toBe('flat');
      const expectedY = controller.sampleActiveLandHeight(node.t[0], node.t[2]);
      expect(node.t[1]).toBeCloseTo(expectedY!, 3);
    }

    expect(store.undo()).toBe(true);
    expect(store.activeDoc.rootOrder.find((id) => store.activeDoc.nodes[id]?.name === 'Nature Scatter')).toBeUndefined();
  });

  it('names scattered nodes with a real singular', () => {
    const { store, controller } = createHarness();
    controller.enableSculptableLand();
    for (const [scatterPreset, name] of [['trees', 'Tree'], ['bushes', 'Bush'], ['rocks', 'Rock']] as const) {
      controller.setSculptBrush({ active: true, mode: 'scatter', radiusM: 10, strength: 1, targetHeight: 0, scatterPreset, scatterCount: 3 });
      controller.applyTerrainSculptStroke([0, 0, 0], true);
      const added = Object.values(store.activeDoc.nodes).at(-1)!;
      expect(added.name).toMatch(new RegExp(`^${name} \\d+$`));
    }
  });

  it('extracts embedded .glb texture into BlobStore and supports clearing and classic texture picker', async () => {
    const { store, panelHost } = createHarness();
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const glbBytes = buildTexturedGlbBytes(fakePng);

    const imported = await panelHost.importCustomMeshFile('Crate.glb', glbBytes);
    const node = store.activeDoc.nodes[imported.nodeId]!;
    const comp = node.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    const texSha = comp.materialOverrides?.[0]?.textureSha;
    expect(texSha).toBeTruthy();
    expect(store.blobs.get(texSha!)).toEqual(fakePng);

    let sec = buildPoimMeshSection(panelHost, node, comp);
    expect(sec.querySelector('#poim-embedded-tex-pill')?.textContent).toBe(`Embedded: #${texSha!.slice(0, 8)}`);
    const clearBtn = sec.querySelector('#poim-clear-embedded-btn') as HTMLButtonElement;
    clearBtn.click();

    let updated = store.activeDoc.nodes[imported.nodeId]!.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    expect(updated.materialOverrides?.[0]?.textureSha).toBeUndefined();

    // Restore embedded sha briefly to confirm selecting a classic preset clears textureSha too.
    const objBytes = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
    const objRes = await panelHost.importCustomMeshFile('Slab.obj', objBytes);
    const objNode = store.activeDoc.nodes[objRes.nodeId]!;
    const objComp = objNode.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    const seededComp: PoimMeshComponent = { ...objComp, materialOverrides: { 0: { textureSha: texSha } } };
    store.updateNode(objRes.nodeId, { components: [seededComp] }, 'Seed embedded sha');

    sec = buildPoimMeshSection(panelHost, store.activeDoc.nodes[objRes.nodeId]!, seededComp);
    const presetSel = sec.querySelector('#poim-tex-preset-select') as HTMLSelectElement;
    presetSel.value = '75:3';
    presetSel.dispatchEvent(new Event('change'));
    updated = store.activeDoc.nodes[objRes.nodeId]!.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    expect(updated.materialOverrides?.[0]?.textureSha).toBeUndefined();
    expect(updated.materialOverrides?.[0]?.textureArchive).toBe(75);
    expect(updated.materialOverrides?.[0]?.textureRecord).toBe(3);

    const archIn = sec.querySelector('#poim-tex-archive') as HTMLInputElement;
    const recIn = sec.querySelector('#poim-tex-record') as HTMLInputElement;
    archIn.value = '119';
    recIn.value = '2';
    recIn.dispatchEvent(new Event('change'));
    updated = store.activeDoc.nodes[objRes.nodeId]!.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    expect(updated.materialOverrides?.[0]?.textureArchive).toBe(119);
    expect(updated.materialOverrides?.[0]?.textureRecord).toBe(2);

    presetSel.value = 'default';
    presetSel.dispatchEvent(new Event('change'));
    updated = store.activeDoc.nodes[objRes.nodeId]!.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent;
    expect(updated.materialOverrides?.[0]?.textureArchive).toBeUndefined();
    expect(updated.materialOverrides?.[0]?.textureRecord).toBeUndefined();
  });

  it('enforces zero innerHTML, shell.ts <= 920 LOC, viewport.css <= 1200 LOC, and studio TS <= 1200 LOC', () => {
    const protoDir = path.resolve(__dirname, '../src/studio');
    for (const file of collectTsFiles(protoDir)) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `innerHTML forbidden in ${file}`).not.toContain('innerHTML');
      const lines = text.split(/\r?\n/).length;
      expect(lines, `${file} exceeds 1200 LOC`).toBeLessThanOrEqual(1200);
    }
    expect(fs.readFileSync(path.join(protoDir, 'app/shell.ts'), 'utf8').split(/\r?\n/).length).toBeLessThanOrEqual(920);
    expect(fs.readFileSync(path.join(protoDir, 'styles/viewport.css'), 'utf8').split(/\r?\n/).length).toBeLessThanOrEqual(1200);
  });
});
