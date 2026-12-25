// @vitest-environment happy-dom
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBlankDungeonDocument,
  createTwoRoomCryptFixture,
  ProjectStore,
  type DocNode,
  type StageAmbientZone,
  type StageLiquidPlane,
} from '@astrolabe/core';
import { buildFlowGraph } from '@astrolabe/simulation';
import { bindShellKeyboard, type KeyboardControllerHost } from '../src/studio/app/keyboardController.ts';
import { StageController, type StageControllerHost } from '../src/studio/app/stageController.ts';
import { renderFlowGraphModal, resetFlowGraphModalState } from '../src/studio/panels/flowGraphModal.ts';
import {
  boxesOverlap,
  CARD_RADIUS,
  NODE_H,
  NODE_W,
  placeEdgeLabel,
  samplePath,
  type LabelBox,
  type NodeRect,
  type RoutedEdge,
} from '../src/studio/panels/flowGraphRouter.ts';
import { renderReadabilityBar } from '../src/studio/panels/readabilityBar.ts';
import { setViewportDrawerOpen } from '../src/studio/panels/stageBars.ts';
import { renderTopbarPanel } from '../src/studio/panels/topbarPanel.ts';
import { DEFAULT_OVERLAY_FILTERS, type OverlayFilters } from '../src/studio/render/overlayHud.ts';
import { createPanelHost } from './support/panelHost.ts';

const PROTO_DIR = path.resolve(import.meta.dirname, '../src/studio');

function makeNode(id: string, kind: DocNode['kind'], name: string, t: DocNode['t'], components: DocNode['components']): DocNode {
  return { id, parentId: null, name, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
}

function docWith(nodes: DocNode[]) {
  const doc = createBlankDungeonDocument({ title: 'P1.2 Probe' });
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}

function parseTranslate(g: Element): { x: number; y: number } {
  const m = g.getAttribute('transform')!.match(/translate\((-?[\d.]+),\s*(-?[\d.]+)\)/)!;
  return { x: Number(m[1]), y: Number(m[2]) };
}

function insideRect([x, y]: [number, number], r: NodeRect): boolean {
  return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
}

describe('P1.2 Flow Graph: causal layout, router, and portal stage validation', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    resetFlowGraphModalState();
  });

  it('lays out the crypt causally left-to-right with every edge flowing forward', () => {
    const doc = createTwoRoomCryptFixture();
    const store = new ProjectStore(doc);
    const report = buildFlowGraph(store.activeDoc);
    const byId = new Map(report.nodes.map((n) => [n.id, n]));
    expect(report.edges.length).toBeGreaterThan(0);
    for (const e of report.edges) {
      expect(byId.get(e.sourceId)!.x, `${e.sourceId} -> ${e.targetId}`).toBeLessThan(byId.get(e.targetId)!.x);
    }
    const chest = byId.get('room-a-key-chest')!;
    const beat2 = byId.get('room-b-beat-shrine')!;
    const shrine = byId.get('room-b-shrine-trigger')!;
    expect(chest.layer).toBeLessThan(beat2.layer);
    expect(beat2.layer).toBeLessThan(shrine.layer);
    // The key -> beat -> shrine chain shares one row, so its edges run straight.
    expect(chest.y).toBe(beat2.y);
    expect(beat2.y).toBe(shrine.y);
    // Unconnected cards sort below connected chains in their column.
    for (const loneId of ['room-b-guardian', 'room-a-beat-intro']) {
      const lone = byId.get(loneId)!;
      for (const other of report.nodes) {
        const linked = report.edges.some((e) => e.sourceId === other.id || e.targetId === other.id);
        if (linked && other.layer === lone.layer) expect(other.y).toBeLessThan(lone.y);
      }
    }
    expect(buildFlowGraph(store.activeDoc)).toEqual(report);
  });

  it('renders 196px Direction 1 cards and routes the shrine and key edges clear of the custodian and Beat 1', () => {
    const { host } = createPanelHost();
    host.flowGraphOpen = true;
    const modal = document.createElement('div');
    document.body.appendChild(modal);
    renderFlowGraphModal(host, modal);
    const svg = modal.querySelector('#flow-graph-svg')!;

    expect(NODE_W).toBe(196);
    expect(CARD_RADIUS).toBe(2);
    const boxes = [...svg.querySelectorAll('.flow-node-box')];
    expect(boxes.length).toBeGreaterThan(0);
    for (const b of boxes) {
      expect(b.getAttribute('width')).toBe('196');
      expect(b.getAttribute('rx')).toBe('2');
      expect(b.getAttribute('ry')).toBe('2');
    }
    for (const pill of svg.querySelectorAll('.flow-edge-label-bg')) expect(pill.getAttribute('rx')).toBe('2');

    const rectOf = (id: string): NodeRect => {
      const g = svg.querySelector(`.flow-node[data-node-id="${id}"]`)!;
      const p = parseTranslate(g);
      return { id, x: p.x, y: p.y, w: NODE_W, h: NODE_H };
    };
    const allRects = [...svg.querySelectorAll('.flow-node')].map((g) => rectOf(g.getAttribute('data-node-id')!));
    const custodian = rectOf('room-b-guardian');
    const beat1 = rectOf('room-a-beat-intro');

    expect(svg.querySelector('.flow-node[data-node-id="room-b-shrine-trigger"] .flow-node-title')?.textContent).toBe('Shrine Blessing Trigger');
    expect(svg.querySelector('.flow-node[data-node-id="room-b-guardian"] .flow-node-title')?.textContent).toBe('Crypt Custodian NPC');

    const shrineEdge = svg.querySelector('.flow-edge[data-edge-kind="beatTarget"]')!;
    const keyEdge = svg.querySelector('.flow-edge[data-edge-kind="keyFlow"]')!;
    for (const edgeG of [shrineEdge, keyEdge]) {
      expect(edgeG.getAttribute('data-route-kind')).toBe('direct');
      const pts = samplePath(edgeG.querySelector('path')!.getAttribute('d')!, 32);
      for (const pt of pts) {
        expect(insideRect(pt, custodian), `edge crosses Crypt Custodian NPC at ${pt}`).toBe(false);
        expect(insideRect(pt, beat1), `edge crosses Beat 1 at ${pt}`).toBe(false);
      }
    }

    const labelBox = (g: Element): LabelBox => {
      const bg = g.querySelector('rect.flow-edge-label-bg')!;
      return {
        x: Number(bg.getAttribute('x')),
        y: Number(bg.getAttribute('y')),
        w: Number(bg.getAttribute('width')),
        h: Number(bg.getAttribute('height')),
      };
    };
    expect(keyEdge.querySelector('text.flow-edge-label')?.textContent).toBe('crypt-silver-key');
    const keyLabel = labelBox(keyEdge);
    expect(boxesOverlap(keyLabel, custodian)).toBe(false);
    expect(boxesOverlap(keyLabel, beat1)).toBe(false);

    const labels = [...svg.querySelectorAll('.flow-edge')].map(labelBox);
    labels.forEach((lb, i) => {
      for (const r of allRects) expect(boxesOverlap(lb, r), `label ${i} overlaps card ${r.id}`).toBe(false);
      for (let j = i + 1; j < labels.length; j++) expect(boxesOverlap(lb, labels[j]!), `labels ${i} and ${j} overlap`).toBe(false);
    });
  });

  it('slides a label off a card that sits under the preferred midpoint', () => {
    const card: NodeRect = { id: 'blocker', x: 250, y: 0, w: NODE_W, h: NODE_H };
    const routed: RoutedEdge = { d: 'M 0 27 L 700 27', lx: 350, ly: 27, routeKind: 'direct', points: [[0, 27], [700, 27]] };
    const placed: LabelBox[] = [];
    const spot = placeEdgeLabel(routed, 100, [card], placed);
    expect(placed).toHaveLength(1);
    expect(boxesOverlap(placed[0]!, card)).toBe(false);
    expect(spot.y).toBe(27);

    // A second label on the same path avoids both the card and the first label.
    const second = placeEdgeLabel(routed, 100, [card], placed);
    expect(boxesOverlap(placed[1]!, card)).toBe(false);
    expect(boxesOverlap(placed[1]!, placed[0]!)).toBe(false);
    expect(second).not.toEqual(spot);
  });

  it('flags a portal whose targetStageId is not a project stage instead of emitting a healthy stage node', () => {
    const doc = docWith([
      makeNode('portal', 'portal', 'Crypt Exit', [0, 0, 0], [
        { kind: 'portalLink', targetStageId: 'ghost-stage', targetSpawnTag: 'from-crypt', portalKind: 'dungeon_door' },
      ]),
      makeNode('portal-ok', 'portal', 'Yard Gate', [4, 0, 0], [
        { kind: 'portalLink', targetStageId: 'yard', portalKind: 'gate' },
      ]),
    ]);
    const stages = [{ id: 'crypt', name: 'Crypt' }, { id: 'yard', name: 'Moonlit Yard' }];
    const report = buildFlowGraph(doc, { stages });

    const dead = report.diagnostics.filter((d) => d.code === 'DEAD_END_PORTAL');
    expect(dead).toHaveLength(1);
    expect(dead[0]).toMatchObject({ severity: 'error', nodeId: 'portal' });
    expect(dead[0]!.message).toContain('ghost-stage');
    const ghost = report.nodes.find((n) => n.id === 'stage:ghost-stage')!;
    expect(ghost.hasWarning).toBe(true);
    expect(ghost.detail).toBe('Missing stage');
    expect(report.edges.find((e) => e.targetId === 'stage:ghost-stage')?.broken).toBe(true);
    expect(report.nodes.find((n) => n.id === 'portal')?.hasWarning).toBe(true);

    const yard = report.nodes.find((n) => n.id === 'stage:yard')!;
    expect(yard.label).toBe('Moonlit Yard');
    expect(yard.hasWarning).toBeUndefined();
    expect(report.edges.find((e) => e.targetId === 'stage:yard')?.broken).toBeUndefined();
    expect(report.summary.errorCount).toBe(1);

    // Without a stage list the graph keeps the legacy unvalidated behavior.
    const legacy = buildFlowGraph(doc);
    expect(legacy.diagnostics).toHaveLength(0);
    expect(legacy.nodes.find((n) => n.id === 'stage:ghost-stage')?.hasWarning).toBeUndefined();
  });
});

describe('P1.2 overlay filters: Doorway Sockets and Sound Markers toggle independently', () => {
  const doc = docWith([
    makeNode('snd', 'sound', 'Drip Loop', [0, 0, 0], [
      { kind: 'ambientSound', soundIndex: 7, soundName: 'drip', radius: 8, volume: 0.5, loop: true },
    ]),
    makeNode('sock', 'pin', 'East Doorway', [10, 0, 0], [{ kind: 'doorSocket', edge: 'E', slot: 0 }]),
  ]);
  const countVerts = (filters: OverlayFilters): number =>
    collectOverlayLineVerts(doc, {
      target: [0, 0, 0],
      playabilityOverlay: true,
      overlayFilters: filters,
      subSelect: 'whole',
      pickedFaceTri: null,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
    }).length / 7;
  const base: OverlayFilters = { ...DEFAULT_OVERLAY_FILTERS, grid: false };

  it('defaults both layers on and splits markers from sounds in the line pass', () => {
    expect(DEFAULT_OVERLAY_FILTERS.markers).toBe(true);
    expect(DEFAULT_OVERLAY_FILTERS.sounds).toBe(true);
    const sockets = countVerts({ ...base, sounds: false });
    const sounds = countVerts({ ...base, markers: false });
    // The doorway tick is two segments.
    expect(sockets).toBe(4);
    expect(sounds).toBeGreaterThan(0);
    expect(countVerts(base)).toBe(sockets + sounds);
    expect(countVerts({ ...base, markers: false, sounds: false })).toBe(0);
  });

  it('exposes Doorway Sockets and Sound Markers as separate Overlay popover toggles', () => {
    const { host } = createPanelHost();
    host.overlayPopoverOpen = true;
    setViewportDrawerOpen(true);
    const bar = document.createElement('div');
    renderReadabilityBar(host, bar);
    setViewportDrawerOpen(false);
    const markers = bar.querySelector('input[data-overlay-filter="markers"]') as HTMLInputElement;
    const sounds = bar.querySelector('input[data-overlay-filter="sounds"]') as HTMLInputElement;
    expect(markers.parentElement?.textContent).toBe('Doorway Sockets');
    expect(sounds.parentElement?.textContent).toBe('Sound Markers');
    expect(markers.checked).toBe(true);
    expect(sounds.checked).toBe(true);

    markers.checked = false;
    markers.dispatchEvent(new Event('change'));
    expect(host.session.readability.overlayFilters.markers).toBe(false);
    expect(host.session.readability.overlayFilters.sounds).toBe(true);

    sounds.checked = false;
    sounds.dispatchEvent(new Event('change'));
    expect(host.session.readability.overlayFilters.sounds).toBe(false);
    expect(host.session.readability.overlayFilters.markers).toBe(false);
  });
});

describe('P1.2 workstation shortcuts and Undo/Redo environment sync', () => {
  it('saves the archive on Ctrl+S, ignores key repeat, and leaves plain S on the snap step', () => {
    const triggerExport = vi.fn(async () => undefined);
    const setTool = vi.fn();
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const host = {
      store,
      renderer: { walkMode: false, snapStepM: 0.2, invalidateScene: vi.fn(), walkRuntime: { heldKeys: new Set<string>() } },
      easyBuild: { enabled: false, hasMagneticPlacement: () => false },
      selectedNodeId: null,
      selectedNodeIds: new Set<string>(),
      paletteOpen: false,
      startModalOpen: false,
      aboutModalOpen: false,
      flowGraphOpen: false,
      libraryOpen: false,
      artifactPreviewPath: null,
      hasPendingTargetPick: () => false,
      hasPendingPlacement: () => false,
      setTool,
      syncUi: vi.fn(),
      showToast: vi.fn(),
      triggerExport,
    } as unknown as KeyboardControllerHost;
    bindShellKeyboard(host);

    const ctrlS = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true });
    window.dispatchEvent(ctrlS);
    expect(ctrlS.defaultPrevented).toBe(true);
    expect(triggerExport).toHaveBeenCalledTimes(1);
    expect(triggerExport).toHaveBeenCalledWith('astrolabe');
    expect(setTool).not.toHaveBeenCalled();

    const metaS = new KeyboardEvent('keydown', { key: 'S', metaKey: true, cancelable: true });
    window.dispatchEvent(metaS);
    expect(metaS.defaultPrevented).toBe(true);
    expect(triggerExport).toHaveBeenCalledTimes(2);

    const repeat = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, repeat: true, cancelable: true });
    window.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    expect(triggerExport).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's' }));
    expect(host.renderer.snapStepM).toBe(0.8);
    expect(setTool).not.toHaveBeenCalled();
    expect(triggerExport).toHaveBeenCalledTimes(2);
  });

  it('adds a topbar Redo button next to Undo that redoes and tracks canRedo()', () => {
    const { host, store } = createPanelHost();
    const topbar = document.createElement('header');
    renderTopbarPanel(host, topbar);
    let redo = topbar.querySelector('#topbar-redo-btn') as HTMLButtonElement;
    expect(redo).toBeTruthy();
    expect(redo.textContent).toBe('Redo');
    expect(redo.title).toBe('Redo (Ctrl+Y / Ctrl+Shift+Z)');
    expect(redo.previousElementSibling?.textContent).toBe('Undo');
    expect(redo.disabled).toBe(true);

    store.updateNode('room-b-guardian', { name: 'Renamed Custodian' }, 'Rename custodian');
    expect(store.undo()).toBe(true);
    expect(store.activeDoc.nodes['room-b-guardian']!.name).toBe('Crypt Custodian NPC');
    renderTopbarPanel(host, topbar);
    redo = topbar.querySelector('#topbar-redo-btn') as HTMLButtonElement;
    expect(redo.disabled).toBe(!store.canRedo());
    expect(redo.disabled).toBe(false);

    redo.click();
    expect(store.activeDoc.nodes['room-b-guardian']!.name).toBe('Renamed Custodian');
    expect(host.renderer.invalidateScene).toHaveBeenCalled();
    renderTopbarPanel(host, topbar);
    expect((topbar.querySelector('#topbar-redo-btn') as HTMLButtonElement).disabled).toBe(true);
  });

  it('re-applies the active stage environment to the renderer and Walk runtime on Undo and Redo', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const applyStageEnvironment = vi.fn();
    const zoneCalls: Array<readonly StageAmbientZone[]> = [];
    const liquidCalls: Array<readonly StageLiquidPlane[]> = [];
    const host = {
      store,
      renderer: {
        applyStageEnvironment,
        walkRuntime: {
          setAmbientZones: (z: readonly StageAmbientZone[]) => zoneCalls.push(z),
          setStageLiquids: (l: readonly StageLiquidPlane[]) => liquidCalls.push(l),
        },
      },
    } as unknown as StageControllerHost;
    const stages = new StageController(host);
    store.subscribe((_p, _s, label) => {
      stages.syncAfterHistoryStep(label);
    });
    expect(applyStageEnvironment).toHaveBeenCalledTimes(1);

    const zone: StageAmbientZone = { key: 'crypt-mist', shape: 'sphere', center: [0, 0, 0], radius: 6, falloffMeters: 1 };
    store.transactStage('Update ambient zones', (draft) => {
      draft.environment.atmosphere.ambientZones = [zone];
    });
    expect(applyStageEnvironment).toHaveBeenCalledTimes(1);

    expect(store.undo()).toBe(true);
    expect(applyStageEnvironment).toHaveBeenCalledTimes(2);
    const [kind, envAfterUndo, stageId] = applyStageEnvironment.mock.calls.at(-1)!;
    expect(kind).toBe(store.currentStage.kind);
    expect(stageId).toBe(store.currentStage.id);
    expect(envAfterUndo).toBe(store.currentStage.environment);
    expect(envAfterUndo.atmosphere.ambientZones).toBeUndefined();
    expect(zoneCalls.at(-1)).toEqual([]);
    expect(liquidCalls.at(-1)).toBe(store.currentStage.environment.liquids);

    expect(store.redo()).toBe(true);
    expect(applyStageEnvironment).toHaveBeenCalledTimes(3);
    expect(applyStageEnvironment.mock.calls.at(-1)![1].atmosphere.ambientZones).toEqual([zone]);
    expect(zoneCalls.at(-1)).toEqual([zone]);

    expect(stages.syncAfterHistoryStep('Rename node')).toBe(false);
    expect(stages.syncAfterHistoryStep(undefined)).toBe(false);

    // The shell forwards every store change label to the same hook and stays inside its LOC budget.
    const shellSrc = fs.readFileSync(path.join(PROTO_DIR, 'app', 'shell.ts'), 'utf8');
    const subscribeBlock = shellSrc.slice(shellSrc.indexOf('this.store.subscribe('), shellSrc.indexOf('this.bindKeyboard();'));
    expect(subscribeBlock).toContain('this.stages.syncAfterHistoryStep(label);');
    expect(shellSrc.split(/\r?\n/).length).toBeLessThanOrEqual(920);
  });

  it('keeps the flow graph modal and router inside their LOC budgets', () => {
    const loc = (rel: string) => fs.readFileSync(path.join(PROTO_DIR, rel), 'utf8').split(/\r?\n/).length;
    expect(loc('panels/flowGraphModal.ts')).toBeLessThan(950);
    expect(loc('panels/flowGraphRouter.ts')).toBeLessThanOrEqual(1200);
    expect(loc('webglViewport.ts')).toBeLessThanOrEqual(750);
  });
});
