// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, type DocNode } from '@astrolabe/core';
import { evaluatePlayerLiquidState, PLAYER_EYE_HEIGHT } from '@astrolabe/simulation';
import { SpatialWorld, computeBounds } from '@astrolabe/spatial';
import { buildClassic199Section } from '../src/studio/panels/classic199Inspector.ts';
import { buildTextureTableControls } from '../src/studio/panels/textureTableControls.ts';
import { classicWaterLevelToMetres, collectClassicWaterPlanes, mergeStageAndClassicLiquids } from '../src/studio/render/classicWaterPlanes.ts';
import { drawEditorMarkerBadges } from '../src/studio/render/editorMarkers.ts';
import { buildStageLiquidChunks } from '../src/studio/render/liquidMeshes.ts';
import { getViewportThemePalette, MARKER_PALETTE_LIST } from '../src/studio/render/markerThemes.ts';
import { buildOverlayGizmoScene } from '../src/studio/render/overlayGeometry.ts';
import { DEFAULT_OVERLAY_FILTERS, lookAtLH, mulMat4, perspectiveLH } from '../src/studio/render/overlayHud.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import { createPanelHost } from './support/panelHost.ts';

function fakeCtx() {
  const texts: string[] = [];
  const ctx = {
    canvas: { width: 800, height: 600 },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (t: string) => ({ width: t.length * 6 }),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    strokeText: vi.fn(),
    fillText: (t: string) => texts.push(t),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, texts };
}

describe('P2.1 classic water planes and Walk Mode swimming', () => {
  it('derives classic RDB water planes and feeds liquid meshes and Walk swimming', () => {
    expect(classicWaterLevelToMetres(10000)).toBeNull();
    expect(classicWaterLevelToMetres(-160)).toBeCloseTo(4.0, 5);

    const doc = createBlankDungeonDocument({ title: 'Flooded Crypt' });
    doc.nodes['cell-flood'] = {
      id: 'cell-flood',
      parentId: null,
      name: 'Flooded Block',
      kind: 'block',
      t: [51.2, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'gridCell', x: 1, z: 0, isStartingBlock: true, blockName: 'N0000004.RDB', waterLevel: -160 }],
    };
    doc.rootOrder.push('cell-flood');

    const planes = collectClassicWaterPlanes(doc);
    expect(planes).toHaveLength(1);
    expect(planes[0]!.t[0]).toBeCloseTo(76.8, 5);
    expect(planes[0]!.t[1]).toBeCloseTo(4.0, 5);
    expect(planes[0]!.t[2]).toBeCloseTo(25.6, 5);
    expect(planes[0]!.size).toEqual([51.2, 51.2]);

    const merged = mergeStageAndClassicLiquids(doc, []);
    const chunks = buildStageLiquidChunks(merged, 'fallback');
    expect(chunks).toHaveLength(1);
    const swim = evaluatePlayerLiquidState(merged, [76.8, 3.0, 25.6]);
    expect(swim).not.toBeNull();
    expect(swim?.kind).toBe('water');
  });
});

describe('P2.1 classic 199.* Inspector, texture table switcher, and action cues', () => {
  it('decodes classic 199.16, updates flat fields, and promotes node to encounter', () => {
    const { host } = createPanelHost();
    const mobNode: DocNode = {
      id: 'c-mob',
      parentId: null,
      name: 'Flat 199.16',
      kind: 'flat',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'flat', textureArchive: 199, textureRecord: 16, magnitude: 15, soundIndex: 0 },
        { kind: 'classicPin', bsaIndex: 1, blockName: 'N0000004.RDB', rootIndex: 0, objectIndex: 1, mode: 'adopt' },
      ],
    };
    host.store.addNode(mobNode);

    host.promoteClassicPinToSet = (node) =>
      node.components.map((c) => (c.kind === 'classicPin' && c.mode === 'adopt' ? { ...c, mode: 'set' as const } : c));
    const sec = buildClassic199Section(host, host.store.activeDoc.nodes['c-mob']!)!;
    expect(sec.textContent).toContain('Monster (199.16)');
    expect(sec.textContent).toContain('Skeletal Warrior');

    const mobSel = sec.querySelector('#classic-199-mobile-select') as HTMLSelectElement;
    mobSel.value = '33';
    mobSel.dispatchEvent(new Event('change'));
    const updated = host.store.activeDoc.nodes['c-mob']!;
    expect(updated.components.find((c) => c.kind === 'flat' && c.magnitude === 33)).toBeDefined();
    expect(updated.components.find((c) => c.kind === 'classicPin' && c.mode === 'set')).toBeDefined();

    const promoteBtn = sec.querySelector('#promote-classic-199-btn') as HTMLButtonElement;
    promoteBtn.click();
    const promoted = host.store.activeDoc.nodes['c-mob']!;
    expect(promoted.kind).toBe('encounter');
    expect(promoted.components.find((c) => c.kind === 'classicPin' && c.mode === 'detach')).toBeDefined();
  });

  it('switches dungeon texture table via preset, seed, and 6-slot archive picker', () => {
    const { host } = createPanelHost();
    const el = buildTextureTableControls(host, { idPrefix: 'test-tt' });
    const presetSel = el.querySelector('#test-tt-preset-select') as HTMLSelectElement;
    presetSel.value = 'crypt';
    presetSel.dispatchEvent(new Event('change'));
    expect(host.store.activeDoc.stage.textureTable).toEqual([319, 320, 322, 323, 324, 368]);

    const seedIn = el.querySelector('#test-tt-seed-input') as HTMLInputElement;
    seedIn.value = '18776';
    (el.querySelector('#test-tt-seed-btn') as HTMLButtonElement).click();
    expect(host.store.activeDoc.stage.textureTable).toHaveLength(6);

    const slot0 = el.querySelector('#test-tt-slot-0') as HTMLSelectElement;
    slot0.value = '19';
    slot0.dispatchEvent(new Event('change'));
    expect(host.store.activeDoc.stage.textureTable?.[0]).toBe(19);
  });

  it('shows self-acting actionLink 3D cues and badges only on hover or selection', () => {
    const doc = createBlankDungeonDocument({ title: 'Action Probe' });
    doc.nodes['door-1'] = {
      id: 'door-1',
      parentId: null,
      name: 'Secret Door',
      kind: 'pin',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'archRef', modelId: 72100, description: 'DOR' },
        { kind: 'actionLink', triggerFlag: 2, actionFlag: 0x08, axis: 4, duration: 20, magnitude: 512, label: 'Rotate +Y 90deg' },
      ],
    };
    doc.rootOrder.push('door-1');

    const idleScene = buildOverlayGizmoScene(doc, {
      target: [0, 0, 0], playabilityOverlay: true, overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
      subSelect: 'whole', pickedFaceTri: null, tool: 'select', ghostPreview: null, walkMode: false, selectedNodeId: null,
    });
    const hoverScene = buildOverlayGizmoScene(doc, {
      target: [0, 0, 0], playabilityOverlay: true, overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
      subSelect: 'whole', pickedFaceTri: null, tool: 'select', ghostPreview: null, walkMode: false, selectedNodeId: null, hoveredNodeId: 'door-1',
    });
    expect(hoverScene.lines.length).toBeGreaterThan(idleScene.lines.length);

    const vp = mulMat4(perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450), lookAtLH([0, 3, -10], [1, 0, 0], [0, 1, 0], [0, 0, 1]));
    const idleHud = fakeCtx();
    drawEditorMarkerBadges(idleHud.ctx, doc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null,
    });
    expect(idleHud.texts).not.toContain('Rotate +Y 90deg');

    const selHud = fakeCtx();
    drawEditorMarkerBadges(selHud.ctx, doc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: 'door-1',
    });
    expect(selHud.texts).toContain('Rotate +Y 90deg');
  });

  it('uses zero innerHTML in new P2.1 client modules', () => {
    const files = [
      path.resolve(__dirname, '../src/studio/render/classicWaterPlanes.ts'),
      path.resolve(__dirname, '../src/studio/panels/classic199Inspector.ts'),
      path.resolve(__dirname, '../src/studio/panels/textureTableControls.ts'),
      path.resolve(__dirname, '../src/studio/app/documentController.ts'),
      path.resolve(__dirname, '../src/studio/panels/libraryPanel.ts'),
    ];
    for (const file of files) {
      expect(fs.readFileSync(file, 'utf8'), path.basename(file)).not.toMatch(/\binnerHTML\b/);
    }
  });

  it('renders distinct teleport/portal visuals across palettes and warps Walk Mode camera on 0x0E', () => {
    for (const pal of MARKER_PALETTE_LIST) {
      const theme = getViewportThemePalette(pal.id);
      expect(theme.markers.portal).toBeDefined();
      expect(theme.markers.teleport).toBeDefined();
      expect(theme.linkTeleportRgb).toHaveLength(3);
    }

    const doc = createBlankDungeonDocument({ title: 'Teleport Visual Probe' });
    doc.nodes['warp-src'] = {
      id: 'warp-src', parentId: null, name: 'Warp Pad', kind: 'pin', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'actionLink', triggerFlag: 2, actionFlag: 0x0e, axis: 0, duration: 0, magnitude: 0, targetNodeId: 'warp-dst', label: 'Teleport' }],
    };
    doc.nodes['warp-dst'] = {
      id: 'warp-dst', parentId: null, name: 'Landing', kind: 'flat', t: [8, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'flat', textureArchive: 199, textureRecord: 20 }],
    };
    doc.nodes['portal-door'] = {
      id: 'portal-door', parentId: null, name: 'Crypt Gate', kind: 'exit', t: [-4, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'portalLink', targetStageId: 'other', portalKind: 'dungeon_door' }],
    };
    doc.nodes['portal-warp'] = {
      id: 'portal-warp', parentId: null, name: 'Arcane Gate', kind: 'exit', t: [4, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'portalLink', targetStageId: 'other', portalKind: 'teleporter' }],
    };
    doc.rootOrder.push('warp-src', 'warp-dst', 'portal-door', 'portal-warp');

    const scene = buildOverlayGizmoScene(doc, {
      target: [0, 0, 0], playabilityOverlay: true, overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
      subSelect: 'whole', pickedFaceTri: null, tool: 'select', ghostPreview: null, walkMode: false, selectedNodeId: null,
    });
    const theme = getViewportThemePalette('heraldic');
    const warpArc = scene.ribbons.find((r) =>
      Math.abs(r.color[0] - theme.linkTeleportRgb[0]) < 1e-3 &&
      Math.abs(r.color[1] - theme.linkTeleportRgb[1]) < 1e-3 &&
      Math.abs(r.color[2] - theme.linkTeleportRgb[2]) < 1e-3,
    );
    expect(warpArc).toBeDefined();
    expect(warpArc!.color[3]).toBeCloseTo(0.68, 3);

    const vp = mulMat4(perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450), lookAtLH([0, 4, -14], [1, 0, 0], [0, 1, 0], [0, 0, 1]));
    const hud = fakeCtx();
    drawEditorMarkerBadges(hud.ctx, doc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null,
    });
    expect(hud.texts).toContain('Portal');
    expect(hud.texts).toContain('Warp');

    const runtime = new WalkPlaytestRuntime();
    runtime.sim.evaluateProximity(doc, [0, PLAYER_EYE_HEIGHT, 1.0], false);
    expect(runtime.interact(doc)).toBe(true);
    const floorPos = new Float32Array([6, 2.0, -2, 10, 2.0, -2, 10, 2.0, 2, 6, 2.0, 2]);
    const world = new SpatialWorld([{
      id: 'dst-floor', nodeId: 'dst-floor', parentBlockId: 'r',
      positions: floorPos, indices: new Uint32Array([0, 2, 1, 0, 3, 2]), bounds: computeBounds(floorPos),
    }]);
    const cam = {
      yaw: 0, pitch: 0, dist: 10, target: [0, 0, 0] as [number, number, number],
      walkPos: [0, PLAYER_EYE_HEIGHT, 1.0] as [number, number, number], walkYaw: 0, walkPitch: 0,
    };
    expect(runtime.applyPendingTeleport(world, cam)).toBe(true);
    expect(cam.walkPos[0]).toBeCloseTo(8, 3);
    expect(cam.walkPos[1]).toBeCloseTo(2.0 + PLAYER_EYE_HEIGHT, 3);
    expect(cam.walkPos[2]).toBeCloseTo(0, 3);
  });
});
