// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  cloneClipboardIntoStage,
  createTwoRoomCryptFixture,
  ProjectStore,
  serializeClipboardSubtrees,
  type ClipboardPayload,
  type DocNode,
  type GridPlacementComponent,
  type Vec3,
} from '@astrolabe/core';
import {
  buildDeduplicatedGridCells,
  computeAdjacentEmptySlots,
  markMinimapUserToggled,
  renderMinimap,
  setGridMetadataExpanded,
} from '../src/studio/panels/gridMatrixPanel.ts';
import { buildBatchInspectorSection } from '../src/studio/panels/batchInspector.ts';
import { buildScenarioSections } from '../src/studio/panels/scenarioInspector.ts';
import { buildActionLinkSection } from '../src/studio/panels/inspectorSections.ts';
import { renderInspectorPanel } from '../src/studio/panels/inspectorPanel.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';

function makeHost(store: ProjectStore, overrides: Partial<StudioPanelHost> = {}): StudioPanelHost {
  const selectedIds = new Set<string>();
  const toastLog: string[] = [];
  const host: Record<string, unknown> = {
    store,
    assets: {
      connected: false,
      listSoundCatalog: () => [
        { id: 0, name: 'None', category: 'other' },
        { id: 3, name: 'Door Creak', category: 'door' },
        { id: 24, name: 'Water Drip', category: 'water' },
      ],
      getTextureThumbnailUrl: async () => '',
      getArch3dThumbnailUrl: async () => '',
      listAvailableArch3dProps: () => [],
      listClassicRdbBlockNames: () => [],
      listClassicRmbBlockNames: () => [],
      listClassicDungeons: () => [],
      listNotableOverworldSlots: () => [],
      getSoundPcm: () => null,
      forkGround: {
        getState: () => ({ connected: false, statusLabel: 'Base', riversLoading: false }),
      },
    },
    renderer: {
      walkMode: false,
      subSelect: 'object',
      selectedFaceIndex: 0,
      camera: { target: [0, 0, 0] as Vec3, yaw: 0 },
      spatialWorld: undefined,
      invalidateScene: vi.fn(),
      render: vi.fn(),
      setPatrolPreview: vi.fn(),
      focusOnNode: vi.fn(),
      actionPreview: { getProgress: () => 0, setProgress: () => 0, toggleOpenClosed: () => 0 },
    },
    session: {
      assetMode: 'fallback',
      readability: { overworldSurroundings: false },
      get selectedNodeId() {
        return [...selectedIds][0] ?? null;
      },
      get selectedNodeIds() {
        return selectedIds;
      },
      selectOnly(id: string | null) {
        selectedIds.clear();
        if (id) selectedIds.add(id);
      },
      clearSelection() {
        selectedIds.clear();
      },
      setSelection(ids: string[]) {
        selectedIds.clear();
        for (const id of ids) selectedIds.add(id);
      },
    },
    target: 'dfu',
    compileResult: null,
    get selectedNodeId() {
      return [...selectedIds][0] ?? null;
    },
    get selectedNodeIds() {
      return selectedIds;
    },
    libraryOpen: true,
    libraryTab: 'scenario',
    inspectorOpen: true,
    inspectorTab: 'props',
    minimapOpen: true,
    patrolPreview: false,
    hierarchySearch: '',
    hierarchyKindFilter: '',
    hierarchyPage: 0,
    stitchEdge: 'E',
    clipboard: null as ClipboardPayload | null,
    syncUi: vi.fn(),
    showToast: vi.fn((msg: string) => {
      toastLog.push(msg);
    }),
    selectNodes: vi.fn((ids: string[]) => {
      selectedIds.clear();
      for (const id of ids) selectedIds.add(id);
    }),
    copySelection() {
      const ids = selectedIds.size > 0 ? [...selectedIds] : [];
      if (ids.length === 0) return 0;
      const payload = serializeClipboardSubtrees(store.activeDoc, ids, store.currentStageId);
      if (payload.rootIds.length === 0) return 0;
      host.clipboard = payload;
      return payload.rootIds.length;
    },
    pasteClipboard() {
      const clip = host.clipboard as ClipboardPayload | null;
      if (!clip || clip.rootIds.length === 0) return [];
      const sameStage = clip.sourceStageId === store.currentStageId;
      const offset: Vec3 = sameStage ? [1, 0, 1] : [0, 0, 0];
      const pasted = cloneClipboardIntoStage(store, clip, {
        targetStageId: store.currentStageId,
        offset,
      });
      if (pasted.length > 0) {
        (host.selectNodes as (ids: string[]) => void)(pasted);
        (host.renderer as { invalidateScene: () => void }).invalidateScene();
      }
      return pasted;
    },
    startPlacement: vi.fn(),
    startTargetPick: vi.fn(),
    defaultParentRoomId: () => null,
    stitchClassicBlock: vi.fn(() => 'stitched-id'),
    getStagesSnapshot: () => ({
      entryStageId: store.snapshot.entryStageId,
      activeStageId: store.currentStageId,
      stages: store.snapshot.stageOrder.map((id) => store.snapshot.stages[id]!),
      currentStage: store.currentStage,
    }),
    beginGesture: vi.fn(),
    endGesture: vi.fn(),
    linkedTargetsOf: (id: string) => [id],
    promoteClassicPinToSet: () => undefined,
    updateStageEnvironment: vi.fn(),
    updateOverworldSlot: vi.fn(),
    openSlottedExteriorStage: vi.fn(() => false),
    openOrCreateBuildingInterior: vi.fn(() => false),
    deleteStage: vi.fn(() => false),
    connectForkFolder: vi.fn(async () => false),
    switchStage: vi.fn(() => true),
    createNewBlankDungeon: vi.fn(),
    loadTwoRoomCrypt: vi.fn(),
    ...overrides,
  };
  return host as unknown as StudioPanelHost;
}

function makeRoomNode(id: string, name: string, gx: number, gz: number, opts: Partial<GridPlacementComponent> = {}): DocNode {
  return {
    id,
    parentId: null,
    name,
    kind: 'block',
    t: [gx * 51.2, 0, gz * 51.2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'gridCell',
        x: gx,
        z: gz,
        isStartingBlock: false,
        blockName: name,
        ...opts,
      },
    ],
  };
}

describe('Wave B: Grid Matrix, Ambient Sound, Batch Inspector, and Cross-Stage Clipboard', () => {
  it('deduplicates root nodes sharing (x, z) and computes unique adjacent empty slots', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes = {
      'b-primary': makeRoomNode('b-primary', 'CRYPT001.RDB', 0, 0, { isStartingBlock: true, waterLevel: -2 }),
      'b-overlap': makeRoomNode('b-overlap', 'BONE0002.RDB', 0, 0, { castleBlock: true }),
      'b-east': makeRoomNode('b-east', 'HALL0003.RDB', 1, 0),
    };
    doc.rootOrder = ['b-overlap', 'b-primary', 'b-east'];
    doc.children = {};

    const cells = buildDeduplicatedGridCells(doc);
    expect(cells).toHaveLength(2);
    const origin = cells.find((c) => c.x === 0 && c.z === 0)!;
    expect(origin.nodeIds).toEqual(['b-overlap', 'b-primary']);
    expect(origin.primaryNodeId).toBe('b-primary');
    expect(origin.label).toBe('CRYPT001.RDB');
    expect(origin.starting).toBe(true);
    expect(origin.waterLevel).toBe(-2);
    expect(origin.castleBlock).toBe(true);

    const slots = computeAdjacentEmptySlots(cells);
    const keys = new Set(slots.map((s) => s.key));
    expect(keys.has('0,0')).toBe(false);
    expect(keys.has('1,0')).toBe(false);
    expect(keys.has('-1,0')).toBe(true);
    expect(keys.has('2,0')).toBe(true);
    expect(keys.has('0,-1')).toBe(true);
    expect(keys.has('0,1')).toBe(true);
    expect(slots).toHaveLength(6);
  });

  it('renders Grid Map cell controls and updates StageLocation metadata via updateStageMetadata', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes = {
      'b-a': makeRoomNode('b-a', 'N0000001.RDB', 0, 0, { isStartingBlock: true }),
      'b-b': makeRoomNode('b-b', 'S0000002.RDB', 1, 0),
    };
    doc.rootOrder = ['b-a', 'b-b'];
    doc.children = {};
    const store = new ProjectStore(doc);
    const host = makeHost(store);
    host.selectNodes(['b-b']);

    markMinimapUserToggled();
    setGridMetadataExpanded(false);

    const wrap = document.createElement('div');
    renderMinimap(host, wrap);

    expect(wrap.hidden).toBe(false);
    expect(wrap.querySelector('#minimap-canvas')).not.toBeNull();
    expect(wrap.querySelector('#minimap-close-btn')).not.toBeNull();
    expect(wrap.querySelector('#grid-cell-bar')).not.toBeNull();

    // Update Water Y and Castle flag on selected cell (b-b)
    const waterIn = wrap.querySelector('#grid-cell-water-input') as HTMLInputElement;
    waterIn.value = '-4.5';
    waterIn.dispatchEvent(new Event('change'));
    const bCellAfterWater = store.activeDoc.nodes['b-b']!.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent;
    expect(bCellAfterWater.waterLevel).toBe(-4.5);

    const castleIn = wrap.querySelector('#grid-cell-castle-check') as HTMLInputElement;
    castleIn.checked = true;
    castleIn.dispatchEvent(new Event('change'));
    const bCellAfterCastle = store.activeDoc.nodes['b-b']!.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent;
    expect(bCellAfterCastle.castleBlock).toBe(true);

    // Promote b-b to Start Block and confirm b-a loses starting flag in one batch step
    const startBtn = wrap.querySelector('#grid-cell-start-btn') as HTMLButtonElement;
    startBtn.click();
    const bStart = (store.activeDoc.nodes['b-b']!.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent).isStartingBlock;
    const aStart = (store.activeDoc.nodes['b-a']!.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent).isStartingBlock;
    expect(bStart).toBe(true);
    expect(aStart).toBe(false);

    // Expand Metadata drawer and edit StageLocation fields
    const metaToggle = wrap.querySelector('#grid-meta-toggle-btn') as HTMLButtonElement;
    metaToggle.click();
    renderMinimap(host, wrap);

    const metaName = wrap.querySelector('#grid-meta-name') as HTMLInputElement;
    expect(metaName).not.toBeNull();
    metaName.value = 'Ashspire Sanctum';
    metaName.dispatchEvent(new Event('change'));
    expect(store.activeDoc.stage.name).toBe('Ashspire Sanctum');

    const metaRegion = wrap.querySelector('#grid-meta-region') as HTMLSelectElement;
    metaRegion.value = '17';
    metaRegion.dispatchEvent(new Event('change'));
    expect(host.updateOverworldSlot).toHaveBeenLastCalledWith({ regionIndex: 17 });

    const metaPixelX = wrap.querySelector('#grid-meta-pixel-x') as HTMLInputElement;
    metaPixelX.value = '210';
    metaPixelX.dispatchEvent(new Event('change'));
    expect(host.updateOverworldSlot).toHaveBeenLastCalledWith({ pixelX: 210 });

    const metaDisc = wrap.querySelector('#grid-meta-discovered') as HTMLInputElement;
    metaDisc.checked = true;
    metaDisc.dispatchEvent(new Event('change'));
    expect(store.activeDoc.stage.discovered).toBe(true);
  });

  it('renders ambientSound inspector section, ActionLink sound picker, and Scenario library card', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const soundNode: DocNode = {
      id: 'snd-drip',
      parentId: null,
      name: 'Dripping Cavern',
      kind: 'sound',
      t: [2, 1.5, 4],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'ambientSound',
          soundIndex: 3,
          soundName: 'Door Creak',
          radius: 14,
          volume: 0.75,
          loop: true,
        },
        {
          kind: 'actionLink',
          triggerFlag: 0x02,
          actionFlag: 0x12,
          axis: 3,
          magnitude: 90,
          duration: 20,
          soundIndex: 3,
        },
      ],
    };
    store.addNode(soundNode);
    const host = makeHost(store);

    const sections = buildScenarioSections(host, soundNode);
    expect(sections.length).toBe(1);
    const sec = sections[0]!;
    expect(sec.querySelector('#ambient-sound-id')).not.toBeNull();
    const radIn = sec.querySelector('#ambient-sound-radius-input') as HTMLInputElement;
    const volIn = sec.querySelector('#ambient-sound-volume-input') as HTMLInputElement;
    const loopIn = sec.querySelector('#ambient-sound-loop-check') as HTMLInputElement;

    radIn.value = '26';
    radIn.dispatchEvent(new Event('change'));
    volIn.value = '0.4';
    volIn.dispatchEvent(new Event('change'));
    loopIn.checked = false;
    loopIn.dispatchEvent(new Event('change'));

    const updated = store.activeDoc.nodes['snd-drip']!.components.find((c) => c.kind === 'ambientSound');
    expect(updated).toEqual({
      kind: 'ambientSound',
      soundIndex: 3,
      soundName: 'Door Creak',
      radius: 26,
      volume: 0.4,
      loop: false,
    });

    const actionSec = buildActionLinkSection(host, soundNode);
    expect(actionSec.querySelector('#action-sound-id')).not.toBeNull();

    const libEl = document.createElement('div');
    renderLibraryPanel(host, libEl);
    const soundCard = libEl.querySelector('button[data-scenario-preset="ambient-sound"]') as HTMLButtonElement;
    expect(soundCard).not.toBeNull();
    soundCard.click();
    expect(host.startPlacement).toHaveBeenCalledTimes(1);
    const createFn = (host.startPlacement as ReturnType<typeof vi.fn>).mock.calls[0]![1] as (pos: Vec3) => DocNode;
    const placed = createFn([1, 2, 3]);
    expect(placed.kind).toBe('sound');
    expect(placed.components[0]).toEqual({
      kind: 'ambientSound',
      soundIndex: 3,
      soundName: 'Dungeon Wind Low',
      radius: 14,
      volume: 0.75,
      loop: true,
    });
  });

  it('applies multi-select batch edits in a single undo step and shows conditional component editors', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const nPrim: DocNode = {
      id: 'batch-prim',
      parentId: null,
      name: 'Batch Prim',
      kind: 'prim',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'prim', shape: 'box', size: [2, 2, 2], textureArchive: 119, textureRecord: 0 }],
    };
    const nLight: DocNode = {
      id: 'batch-light',
      parentId: null,
      name: 'Batch Light',
      kind: 'light',
      t: [4, 2, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'light', radius: 8, color: '#ffc770' }],
    };
    const nSound: DocNode = {
      id: 'batch-sound',
      parentId: null,
      name: 'Batch Sound',
      kind: 'sound',
      t: [8, 1, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'ambientSound', soundIndex: 3, radius: 12, volume: 0.6, loop: true }],
    };
    const nEnc: DocNode = {
      id: 'batch-enc',
      parentId: null,
      name: 'Batch Enc',
      kind: 'encounter',
      t: [10, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'encounter', enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 2, behavior: 'guard' }],
    };
    store.addNode(nPrim);
    store.addNode(nLight);
    store.addNode(nSound);
    store.addNode(nEnc);

    const host = makeHost(store);
    host.selectNodes(['batch-prim', 'batch-light', 'batch-sound', 'batch-enc']);

    const inspEl = document.createElement('div');
    renderInspectorPanel(host, inspEl);
    expect(inspEl.querySelector('#batch-inspector-section')).not.toBeNull();

    const batchSec = buildBatchInspectorSection(host);
    expect(batchSec.querySelector('#batch-tex-archive')).not.toBeNull();
    expect(batchSec.querySelector('#batch-light-radius')).not.toBeNull();
    expect(batchSec.querySelector('#batch-encounter-behavior')).not.toBeNull();
    expect(batchSec.querySelector('#batch-sound-radius')).not.toBeNull();

    // Apply offset ΔX = 3, ΔZ = -2 in one undoable step
    (batchSec.querySelector('#batch-offset-x') as HTMLInputElement).value = '3';
    (batchSec.querySelector('#batch-offset-z') as HTMLInputElement).value = '-2';
    (batchSec.querySelector('#batch-apply-offset-btn') as HTMLButtonElement).click();

    expect(store.activeDoc.nodes['batch-prim']!.t).toEqual([3, 0, -2]);
    expect(store.activeDoc.nodes['batch-light']!.t).toEqual([7, 2, -2]);
    expect(store.activeDoc.nodes['batch-sound']!.t).toEqual([11, 1, -2]);
    expect(store.activeDoc.nodes['batch-enc']!.t).toEqual([13, 0, -2]);

    // Single undo reverts all 4 nodes together
    expect(store.undo()).toBe(true);
    expect(store.activeDoc.nodes['batch-prim']!.t).toEqual([0, 0, 0]);
    expect(store.activeDoc.nodes['batch-light']!.t).toEqual([4, 2, 0]);
    expect(store.activeDoc.nodes['batch-sound']!.t).toEqual([8, 1, 0]);
    expect(store.activeDoc.nodes['batch-enc']!.t).toEqual([10, 0, 0]);

    // Batch sound update
    (batchSec.querySelector('#batch-sound-radius') as HTMLInputElement).value = '22';
    (batchSec.querySelector('#batch-sound-volume') as HTMLInputElement).value = '0.9';
    (batchSec.querySelector('#batch-apply-sound-btn') as HTMLButtonElement).click();
    const sndAfter = store.activeDoc.nodes['batch-sound']!.components.find((c) => c.kind === 'ambientSound');
    expect(sndAfter).toMatchObject({ radius: 22, volume: 0.9 });
  });

  it('supports copySelection and pasteClipboard across stages with expected offsets', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const item: DocNode = {
      id: 'copy-me',
      parentId: null,
      name: 'Copy Torch',
      kind: 'light',
      t: [5, 2, 6],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'light', radius: 9, color: '#ffa84c' }],
    };
    store.addNode(item);
    const host = makeHost(store);
    host.selectNodes(['copy-me']);

    expect(host.copySelection()).toBe(1);
    expect(host.clipboard).not.toBeNull();

    // Same-stage paste offsets by [1, 0, 1]
    const samePasted = host.pasteClipboard();
    expect(samePasted).toHaveLength(1);
    expect(store.activeDoc.nodes[samePasted[0]!]!.t).toEqual([6, 2, 7]);

    // Cross-stage paste offsets by [0, 0, 0]
    store.createStage({
      id: 'stage-outdoor-2',
      name: 'Outdoor Courtyard',
      kind: 'outdoor_parcel',
      switchTo: true,
    });

    const crossPasted = host.pasteClipboard();
    expect(crossPasted).toHaveLength(1);
    expect(store.activeDoc.nodes[crossPasted[0]!]!.t).toEqual([5, 2, 6]);
    expect(store.activeDoc.nodes[crossPasted[0]!]!.name).toBe('Copy Torch');
  });
});
