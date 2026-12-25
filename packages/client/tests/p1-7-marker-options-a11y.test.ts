// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, type DocNode, type Vec3 } from '@astrolabe/core';
import {
  applyAccessibilityDomAttrs,
  bindDisplayPrefsToSession,
  DISPLAY_PREFS_STORAGE_KEY,
  readDisplayPrefsSync,
  saveDisplayPrefs,
} from '../src/studio/app/displayPrefs.ts';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { renderReadabilityBar } from '../src/studio/panels/readabilityBar.ts';
import { setViewportDrawerOpen } from '../src/studio/panels/stageBars.ts';
import { drawBlueprintSocketsHud } from '../src/studio/render/blueprintGhost.ts';
import { drawEditorMarkerBadges } from '../src/studio/render/editorMarkers.ts';
import { drawTransformGizmo, layoutTransformGizmo } from '../src/studio/render/gizmoOverlay.ts';
import {
  DEFAULT_MARKER_PALETTE,
  DEFAULT_MARKER_STYLE,
  getViewportThemePalette,
  MARKER_PALETTE_LIST,
} from '../src/studio/render/markerThemes.ts';
import { shouldAnimateOverlays } from '../src/studio/render/overlayAnimLoop.ts';
import { buildOverlayGizmoScene, type OverlayGizmoOptions } from '../src/studio/render/overlayGeometry.ts';
import {
  DEFAULT_OVERLAY_FILTERS,
  drawViewportOverlayHud,
  lookAtLH,
  mulMat4,
  perspectiveLH,
} from '../src/studio/render/overlayHud.ts';
import { createDefaultReadability } from '../src/studio/render/readability.ts';
import { createPanelHost } from './support/panelHost.ts';

type Comp = DocNode['components'][number];

function makeNode(id: string, kind: DocNode['kind'], t: Vec3, components: unknown[]): DocNode {
  return { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components: components as Comp[] };
}

function docWith(nodes: DocNode[]) {
  const doc = createBlankDungeonDocument({ title: 'P1.7 Probe' });
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}

function makeVp(eye: Vec3, target: Vec3): Float32Array {
  const f = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
  const fl = Math.hypot(f[0]!, f[1]!, f[2]!);
  const forward: Vec3 = [f[0]! / fl, f[1]! / fl, f[2]! / fl];
  const rl = Math.hypot(forward[2], forward[0]) || 1;
  const right: Vec3 = [forward[2] / rl, 0, -forward[0] / rl];
  const up: Vec3 = [
    forward[1] * right[2] - forward[2] * right[1],
    forward[2] * right[0] - forward[0] * right[2],
    forward[0] * right[1] - forward[1] * right[0],
  ];
  return mulMat4(perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450), lookAtLH(eye, right, up, forward));
}

function fakeCtx() {
  const texts: string[] = [];
  const fills: string[] = [];
  const strokes: string[] = [];
  const strokedTexts: string[] = [];
  const lineWidths: number[] = [];
  let closedCount = 0;
  let globalAlpha = 1;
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
    get globalAlpha() { return globalAlpha; },
    set globalAlpha(v: number) { globalAlpha = v; },
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    measureText: (t: string) => ({ width: t.length * 6 }),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    closePath: vi.fn(() => { closedCount++; }),
    arc: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(function (this: { fillStyle: string }) {
      fills.push(this.fillStyle);
    }),
    stroke: vi.fn(function (this: { strokeStyle: string; lineWidth: number }) {
      strokes.push(this.strokeStyle);
      lineWidths.push(this.lineWidth);
    }),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    strokeText: vi.fn((t: string) => {
      strokedTexts.push(t);
    }),
    fillText: (t: string) => {
      texts.push(t);
    },
  };
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    texts,
    fills,
    strokes,
    strokedTexts,
    lineWidths,
    get closedCount() { return closedCount; },
  };
}

function opts(over: Partial<OverlayGizmoOptions> = {}): OverlayGizmoOptions {
  return {
    target: [0, 0, 0],
    playabilityOverlay: true,
    overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
    subSelect: 'whole',
    pickedFaceTri: null,
    tool: 'select',
    ghostPreview: null,
    walkMode: false,
    selectedNodeId: null,
    ...over,
  };
}

function sameRgb(c: readonly number[], ref: readonly number[]): boolean {
  return Math.abs(c[0]! - ref[0]!) < 1e-4 && Math.abs(c[1]! - ref[1]!) < 1e-4 && Math.abs(c[2]! - ref[2]!) < 1e-4;
}

describe('P1.7 marker themes, defaults, and Okabe-Ito colorblind palette', () => {
  it('defaults to Style 1 silhouettes, Palette 1 Earthy Heraldic, and accessibility flags off', () => {
    const r = createDefaultReadability();
    expect(r.markerStyle).toBe(DEFAULT_MARKER_STYLE);
    expect(r.markerStyle).toBe('silhouettes');
    expect(r.markerPalette).toBe(DEFAULT_MARKER_PALETTE);
    expect(r.markerPalette).toBe('heraldic');
    expect(r.highContrast).toBe(false);
    expect(r.alwaysShowAxisLabels).toBe(false);
    expect(MARKER_PALETTE_LIST.map((p) => p.id)).toEqual(['heraldic', 'core4', 'vivid', 'colorblind']);
  });

  it('provides distinct valid hex colors across all four palettes and Okabe-Ito axes', () => {
    for (const pal of MARKER_PALETTE_LIST) {
      for (const pair of Object.values(pal.markers)) {
        expect(pair.accent).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(pair.fill).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
    const cb = getViewportThemePalette('colorblind');
    const distinctKeys = ['spawn', 'exit', 'light', 'script', 'scenario', 'sound', 'monster', 'treasure'] as const;
    const accents = new Set(distinctKeys.map((k) => cb.markers[k].accent));
    expect(accents.size).toBe(distinctKeys.length);
    expect(cb.gizmoAxes).toEqual({ x: '#D55E00', y: '#F0E442', z: '#56B4E9' });
    expect(cb.patrolIdleHex).toBe('#56B4E9');
    expect(cb.patrolSelHex).toBe('#E69F00');
  });
});

describe('P1.7 Style 1 silhouettes, Style 2 frameless icons, and A4 idle labels', () => {
  const sampleDoc = docWith([
    makeNode('spawn', 'spawn', [-5, 0, 0], [{ kind: 'spawn', isStartingSpawn: true, tag: 's' }]),
    makeNode('exit', 'exit', [-2.5, 0, 0], [{ kind: 'exit', label: 'e' }]),
    makeNode('lamp', 'light', [0, 1.5, 0], [{ kind: 'light', radius: 9 }]),
    makeNode('beat', 'scenario', [2.5, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'T', text: 'T' }]),
    makeNode('script', 'script', [5, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'spawn', actions: [] }]),
    makeNode('snd', 'sound', [7.5, 0, 0], [{ kind: 'ambientSound', soundIndex: 109, radius: 6, volume: 0.7, loop: true }]),
  ]);
  const vp = makeVp([1, 4, -14], [1, 0.5, 0]);

  it('keeps Spawn, Exit, and #1 labeled when idle and expands Sound, Light, and Script on hover/select', () => {
    const idle = fakeCtx();
    drawEditorMarkerBadges(idle.ctx, sampleDoc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, sounds: true,
      markerStyle: 'silhouettes', markerPalette: 'heraldic', occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null,
    });
    expect(idle.texts).toEqual(expect.arrayContaining(['Spawn', 'Exit', '#1']));
    expect(idle.texts).not.toContain('Sound #109');
    expect(idle.texts).not.toContain('Light 9m');
    expect(idle.texts).not.toContain('Script');
    expect(idle.fills.length).toBeGreaterThanOrEqual(6);

    const hoveredSnd = fakeCtx();
    drawEditorMarkerBadges(hoveredSnd.ctx, sampleDoc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, sounds: true,
      markerStyle: 'silhouettes', markerPalette: 'heraldic', occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null, hoveredNodeId: 'snd',
    });
    expect(hoveredSnd.texts).toContain('Sound #109');

    const hoveredLamp = fakeCtx();
    drawEditorMarkerBadges(hoveredLamp.ctx, sampleDoc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, sounds: true,
      markerStyle: 'silhouettes', markerPalette: 'heraldic', occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null, hoveredNodeId: 'lamp',
    });
    expect(hoveredLamp.texts).toContain('Light 9m');

    const selectedScript = fakeCtx();
    drawEditorMarkerBadges(selectedScript.ctx, sampleDoc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, sounds: true,
      markerStyle: 'silhouettes', markerPalette: 'heraldic', occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: 'script',
    });
    expect(selectedScript.texts).toContain('Script');
  });

  it('draws frameless haloed icons and stroked text in Style 2 without filled plate backgrounds', () => {
    const fCtx = fakeCtx();
    drawEditorMarkerBadges(fCtx.ctx, sampleDoc, vp, 800, 600, {
      walkMode: false, playabilityOverlay: true, classic199: false, sounds: true,
      markerStyle: 'frameless', markerPalette: 'colorblind', occlusion: 'xray',
      occludedRects: [], softAvoidRects: [], selectedNodeId: null,
    });
    expect(fCtx.strokedTexts).toEqual(expect.arrayContaining(['Spawn', 'Exit', '#1']));
    expect(fCtx.fills.some((f) => f.startsWith('rgba('))).toBe(false);
    expect(fCtx.strokes.some((s) => s === '#161412')).toBe(true);
    expect(fCtx.strokes.some((s) => s === '#009E73')).toBe(true);
  });
});

describe('P1.7 A3 bespoke 3D landmarks and colorblind 3D overlay propagation', () => {
  it('adds Exit portal veil, Spawn pin, Light core orb, and lit Script/Scenario crystal octahedra', () => {
    const doc = docWith([
      makeNode('spawn', 'spawn', [0, 0, 0], [{ kind: 'spawn', isStartingSpawn: true, tag: 's' }]),
      makeNode('exit', 'exit', [4, 0, 0], [{ kind: 'exit', label: 'e' }]),
      makeNode('lamp', 'light', [8, 2, 0], [{ kind: 'light', radius: 6 }]),
      makeNode('script', 'script', [12, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'spawn', actions: [] }]),
      makeNode('beat', 'scenario', [16, 0, 0], [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'T', text: 'T', targetNodeId: 'exit' }]),
      makeNode('patrol', 'waypoint', [20, 0, 0], [{ kind: 'waypointPath', points: [[20, 0, 0], [24, 0, 0]], loop: true, waitSec: 0, speed: 1 }]),
    ]);

    const cb = getViewportThemePalette('colorblind');
    const scene = buildOverlayGizmoScene(doc, opts({ markerPalette: 'colorblind', highContrast: true }));

    // Exit translucent portal veil (double-sided lit quad at alpha 0.22).
    const exitVeil = scene.tris.filter((t) => t.n && Math.abs(t.a[0] - 4) < 0.8 && t.color[3] === 0.22);
    expect(exitVeil.length).toBe(4);
    expect(sameRgb(exitVeil[0]!.color, cb.markers.exit.rgb)).toBe(true);

    // Spawn vertical alignment pin.
    expect(scene.lines.some((l) => sameRgb(l.color, cb.markers.spawn.rgb) && Math.abs(l.a[0]) < 1e-4 && Math.abs(l.b[1] - l.a[1] - 0.68) < 1e-4)).toBe(true);

    // Idle light core orb at alpha 0.36.
    const lightCore = scene.tris.filter((t) => t.n && Math.abs(t.a[0] - 8) < 0.25 && t.color[3] === 0.36);
    expect(lightCore.length).toBeGreaterThan(0);
    expect(sameRgb(lightCore[0]!.color, cb.markers.light.rgb)).toBe(true);

    // Script and Scenario lit 3D crystal octahedra (8 triangles each).
    const scriptCrystal = scene.tris.filter((t) => t.n && Math.abs(t.a[0] - 12) < 0.3 && t.color[3] === 0.30);
    expect(scriptCrystal.length).toBe(8);
    expect(sameRgb(scriptCrystal[0]!.color, cb.markers.script.rgb)).toBe(true);

    const beatCrystal = scene.tris.filter((t) => t.n && Math.abs(t.a[0] - 16) < 0.3 && t.color[3] === 0.30);
    expect(beatCrystal.length).toBe(8);
    expect(sameRgb(beatCrystal[0]!.color, cb.markers.scenario.rgb)).toBe(true);

    // Colorblind patrol ribbon uses Okabe-Ito sky blue when idle.
    expect(scene.ribbons.some((r) => r.a[0] >= 20 && sameRgb(r.color, cb.patrolIdleRgb))).toBe(true);
  });
});

describe('P1.7 accessibility: reduced motion, gizmo axis labels, options popover, and persistence', () => {
  it('pauses chevron animation when reducedMotion is enabled', () => {
    expect(shouldAnimateOverlays({ walkMode: false, patrolPreview: false, hasAnimation: true, hidden: false, disposed: false, frozen: false, reducedMotion: false })).toBe(true);
    expect(shouldAnimateOverlays({ walkMode: false, patrolPreview: false, hasAnimation: true, hidden: false, disposed: false, frozen: false, reducedMotion: true })).toBe(false);
  });

  it('draws X, Y, and Z labels on all gizmo axes when alwaysShowLabels or colorblind palette is active', () => {
    const node = makeNode('prop', 'prim', [0, 0, 0], []);
    const vp = makeVp([0, 4, -10], [0, 0.7, 0]);
    const cb = getViewportThemePalette('colorblind');
    const layout = layoutTransformGizmo(node, 'move', vp, 800, 600, (48 * Math.PI) / 180, cb.gizmoAxes)!;
    const gCtx = fakeCtx();
    drawTransformGizmo(gCtx.ctx, layout, null, null, { alwaysShowLabels: true, highContrast: true });
    expect(gCtx.texts).toEqual(expect.arrayContaining(['X', 'Y', 'Z']));

    const hudCtx = fakeCtx();
    drawViewportOverlayHud(hudCtx.ctx, docWith([node]), null, vp, 800, 600, 1, {
      playabilityOverlay: true, tool: 'move', ghostPreview: null, walkMode: false,
      selectedNodeId: 'prop', hoveredAxis: null, draggingAxis: null, markerPalette: 'colorblind',
    });
    expect(hudCtx.texts).toEqual(expect.arrayContaining(['X', 'Y', 'Z']));

    // Blocked blueprint tag includes non-color [X] symbol and Okabe-Ito vermilion border.
    const bpCtx = fakeCtx();
    drawBlueprintSocketsHud(bpCtx.ctx, vp, 800, 600, [], null, {
      modelId: 1, label: 'Hall', t: [0, 0, 0], rDeg: [0, 0, 0], valid: false, collides: true,
      worldBounds: { min: [-1, 0, -1], max: [1, 2, 1] }, outgoingSockets: [],
    }, 'colorblind', true);
    expect(bpCtx.texts[0]).toContain('[X] Blocked:');
    expect(bpCtx.strokes).toContain('#D55E00');
  });

  it('exposes style, palette, and accessibility controls with ARIA attributes and persists prefs', () => {
    window.localStorage.removeItem(DISPLAY_PREFS_STORAGE_KEY);
    const { host } = createPanelHost();
    host.overlayPopoverOpen = true;
    setViewportDrawerOpen(true);
    const bar = document.createElement('div');
    renderReadabilityBar(host, bar);
    setViewportDrawerOpen(false);

    const filterBtn = bar.querySelector('#overlay-filters-btn') as HTMLButtonElement;
    expect(filterBtn.getAttribute('aria-expanded')).toBe('true');
    expect(filterBtn.getAttribute('aria-controls')).toBe('overlay-filter-popover');

    const framelessBtn = bar.querySelector('button[data-marker-style="frameless"]') as HTMLButtonElement;
    framelessBtn.click();
    expect(host.session.readability.markerStyle).toBe('frameless');

    const palSelect = bar.querySelector('#marker-palette-select') as HTMLSelectElement;
    expect(palSelect.options).toHaveLength(4);
    palSelect.value = 'colorblind';
    palSelect.dispatchEvent(new Event('change'));
    expect(host.session.readability.markerPalette).toBe('colorblind');

    const hcCb = bar.querySelector('#a11y-high-contrast') as HTMLInputElement;
    hcCb.checked = true;
    hcCb.dispatchEvent(new Event('change'));
    expect(host.session.readability.highContrast).toBe(true);

    const rmCb = bar.querySelector('#a11y-reduced-motion') as HTMLInputElement;
    rmCb.checked = true;
    rmCb.dispatchEvent(new Event('change'));
    expect(host.session.readability.reducedMotion).toBe(true);

    const axCb = bar.querySelector('#a11y-axis-labels') as HTMLInputElement;
    axCb.checked = true;
    axCb.dispatchEvent(new Event('change'));
    expect(host.session.readability.alwaysShowAxisLabels).toBe(true);

    saveDisplayPrefs({
      markerStyle: 'frameless',
      markerPalette: 'colorblind',
      highContrast: true,
      reducedMotion: true,
      alwaysShowAxisLabels: true,
    });
    expect(readDisplayPrefsSync()).toEqual({
      markerStyle: 'frameless',
      markerPalette: 'colorblind',
      highContrast: true,
      reducedMotion: true,
      alwaysShowAxisLabels: true,
    });

    const session = new EditorSessionStore({ assetMode: 'fallback' });
    bindDisplayPrefsToSession(session, vi.fn());
    expect(session.readability.markerPalette).toBe('colorblind');
    expect(document.documentElement.getAttribute('data-colorblind')).toBe('true');
    expect(document.documentElement.getAttribute('data-high-contrast')).toBe('true');
    expect(document.documentElement.getAttribute('data-reduced-motion')).toBe('true');

    applyAccessibilityDomAttrs({ markerPalette: 'heraldic', highContrast: false, reducedMotion: false });
    window.localStorage.removeItem(DISPLAY_PREFS_STORAGE_KEY);
  });

  it('uses zero innerHTML in new P1.7 modules', () => {
    const files = [
      path.resolve(__dirname, '../src/studio/render/markerThemes.ts'),
      path.resolve(__dirname, '../src/studio/app/displayPrefs.ts'),
      path.resolve(__dirname, '../src/studio/render/editorMarkers.ts'),
      path.resolve(__dirname, '../src/studio/panels/readabilityBar.ts'),
    ];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `Forbidden innerHTML in ${path.basename(file)}`).not.toMatch(/\binnerHTML\b/);
    }
  });
});
