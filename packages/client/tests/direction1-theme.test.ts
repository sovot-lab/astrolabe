// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildAmbientZonesSection } from '../src/studio/panels/ambientZonePanel.ts';
import { renderInspectorPanel } from '../src/studio/panels/inspectorPanel.ts';
import { renderAgentPanel } from '../src/studio/panels/agentPanel.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import { renderReadabilityBar } from '../src/studio/panels/readabilityBar.ts';
import {
  renderBottomDock,
  renderLensCard,
  resetLensExpanded,
  setViewportDrawerOpen,
} from '../src/studio/panels/stageBars.ts';
import { renderTopbarPanel } from '../src/studio/panels/topbarPanel.ts';
import { renderViewCube } from '../src/studio/panels/viewportWidgets.ts';
import { createPanelHost } from './support/panelHost.ts';

const CLIENT_DIR = path.resolve(import.meta.dirname, '..');
const STYLES_DIR = path.join(CLIENT_DIR, 'src', 'studio', 'styles');
const PROTO_HTML_PATH = path.join(CLIENT_DIR, 'proto.html');
const CSS_FILES = ['tokens.css', 'topbar.css', 'viewport.css', 'drawers.css', 'modals.css'] as const;

function readCss(name: string): string {
  return fs.readFileSync(path.join(STYLES_DIR, name), 'utf8');
}

describe('Direction 1 theme tokens, CSS discipline, and panel de-slopping', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    setViewportDrawerOpen(false);
  });

  it('defines Direction 1 palette tokens, zero external fonts, zero glass/pills, and floating layout positions', () => {
    const tokens = readCss('tokens.css');
    for (const token of [
      '#1A1816',
      '#211F1C',
      '#151311',
      '#34302A',
      '#E6E0D4',
      '#6E9C86',
      '#B5654A',
      '--radius: 2px',
    ]) {
      expect(tokens.toUpperCase()).toContain(token.toUpperCase());
    }

    const protoHtml = fs.readFileSync(PROTO_HTML_PATH, 'utf8');
    expect(protoHtml).not.toContain('fonts.googleapis.com');
    expect(protoHtml).not.toContain('fonts.gstatic.com');

    let allCss = '';
    for (const file of CSS_FILES) {
      const content = readCss(file);
      allCss += `\n${content}`;
      expect(content, `${file} should not reference Google Fonts`).not.toContain('fonts.googleapis.com');
      expect(content, `${file} should not reference fonts.gstatic.com`).not.toContain('fonts.gstatic.com');
      expect(content, `${file} should not use backdrop-filter`).not.toContain('backdrop-filter');
      expect(content, `${file} should not use 999px pill radii`).not.toContain('999px');
    }

    const viewportLines = readCss('viewport.css').split(/\r?\n/).length;
    expect(viewportLines).toBeLessThanOrEqual(1200);

    for (const selector of ['#lens-card', '#bottom-dock', '#inspector-drawer', '#library-drawer']) {
      const escaped = selector.replace('#', '\\#');
      const re = new RegExp(`${escaped}[^{]*\\{[^}]*position:\\s*absolute`, 's');
      expect(allCss, `${selector} must stay position: absolute`).toMatch(re);
    }
  });

  it('renders de-slopped panels without removed decorative icons or chips and preserves critical IDs', () => {
    const { host, store } = createPanelHost();
    store.transactStage('Seed zone', (draft) => {
      draft.environment.atmosphere.ambientZones = [
        {
          key: 'zone-crypt',
          shape: 'box',
          center: [0, 0, 0],
          halfExtents: [6, 3, 6],
          falloffMeters: 1.5,
        },
      ];
    });

    const topbarEl = document.createElement('header');
    renderTopbarPanel(host, topbarEl);

    const lensEl = document.createElement('aside');
    lensEl.id = 'lens-card';
    resetLensExpanded();
    renderLensCard(host, lensEl);

    const dockEl = document.createElement('nav');
    dockEl.id = 'bottom-dock';
    host.session.setReadability({ cutaway: true });
    renderBottomDock(host, dockEl);

    const inspPropsEl = document.createElement('aside');
    inspPropsEl.id = 'inspector-drawer';
    host.inspectorTab = 'props';
    renderInspectorPanel(host, inspPropsEl);

    const inspTreeEl = document.createElement('aside');
    host.inspectorTab = 'tree';
    renderInspectorPanel(host, inspTreeEl);

    const zoneEl = buildAmbientZonesSection(host);

    const libEl = document.createElement('aside');
    host.libraryOpen = true;
    renderLibraryPanel(host, libEl);

    const barEl = document.createElement('div');
    setViewportDrawerOpen(true);
    renderReadabilityBar(host, barEl);

    const cubeEl = document.createElement('div');
    renderViewCube(host, cubeEl);

    const root = document.createElement('div');
    root.append(topbarEl, lensEl, dockEl, inspPropsEl, inspTreeEl, zoneEl, libEl, barEl, cubeEl);
    document.body.appendChild(root);

    for (const banned of [
      '.insp-acc-ico',
      '.tree-row-ico',
      '.tb-stage-kind-ico',
      '.dock-vp-dot',
      '.agent-dot',
      '.conservation-chip',
      '.zone-color-swatch',
      '.drawer-head-ico',
    ]) {
      expect(root.querySelectorAll(banned).length, `Expected zero ${banned}`).toBe(0);
    }

    const addZoneBtn = zoneEl.querySelector('#add-ambient-zone-btn');
    expect(addZoneBtn).toBeTruthy();
    expect(addZoneBtn?.closest('.insp-acc-action')).toBeTruthy();
    expect(addZoneBtn?.textContent).toBe('+');

    for (const btn of dockEl.querySelectorAll('button')) {
      expect(btn.querySelectorAll('svg').length, `Dock button ${btn.id || btn.textContent} should have no SVG`).toBe(0);
    }
    for (const btn of inspPropsEl.querySelectorAll('.insp-tabs button')) {
      expect(btn.querySelectorAll('svg').length, `Inspector tab ${btn.textContent} should have no SVG`).toBe(0);
    }

    for (const id of [
      '#agent-panel-btn',
      '#asset-mode-toggle',
      '#export-target-btn',
      '#dock-library-btn',
      '#dock-easy-build-btn',
      '#dock-snap-cycle',
      '#dock-viewport-btn',
      '#dock-inspector-btn',
      '#flow-graph-btn',
    ]) {
      expect(root.querySelector(id), `Missing critical ID ${id}`).toBeTruthy();
    }

    expect(topbarEl.querySelector('#agent-panel-btn')?.textContent).toBe('Agent');
    expect(topbarEl.querySelector('#agent-panel-btn .agent-live-sq')).toBeNull();
    expect(topbarEl.querySelector('#add-fork-btn')?.textContent).toBe('+');
    expect(topbarEl.querySelector('#add-fork-btn svg')).toBeNull();
    expect(topbarEl.querySelector('#add-stage-btn')?.textContent).toBe('+ Stage');
    expect(topbarEl.querySelector('#asset-mode-toggle .arena2-sq')).toBeTruthy();
    expect(topbarEl.querySelector('#export-target-btn svg')).toBeNull();
    expect(topbarEl.querySelector('#export-target-btn')?.textContent).toBe('Export DFU');
    expect(topbarEl.querySelector('#new-blank-dungeon-btn')?.textContent).toBe('New');
    expect(topbarEl.querySelector('#about-modal-btn')?.textContent).toBe('Info');

    expect(lensEl.classList.contains('is-collapsed')).toBe(true);
    expect(lensEl.querySelector('.lens-pill-btn .lens-warn-sq')).toBeTruthy();
    host.libraryOpen = false;
    (lensEl.querySelector('.lens-pill-btn') as HTMLButtonElement).click();
    renderLensCard(host, lensEl);
    expect(lensEl.classList.contains('is-collapsed')).toBe(false);
    expect(lensEl.querySelector('.lens-progress .lens-progress-fill')).toBeTruthy();
    expect(lensEl.querySelector('.lens-warn-head .lens-warn-sq')).toBeTruthy();
    expect(lensEl.querySelector('.lens-outputs-link')?.textContent).toBe('View Outputs');
    expect(lensEl.querySelector('.lens-outputs-link svg')).toBeNull();

    expect(dockEl.querySelector('#dock-viewport-btn')?.classList.contains('has-custom')).toBe(true);
    expect(cubeEl.querySelector('#view-cube-fit')?.textContent).toBe('Fit');
    expect(cubeEl.querySelector('#view-cube-fit svg')).toBeNull();

    host.liveStatus = 'connected';
    renderTopbarPanel(host, topbarEl);
    expect(topbarEl.querySelector('#agent-panel-btn')?.classList.contains('is-live')).toBe(true);
    expect(topbarEl.querySelector('#agent-panel-btn')?.getAttribute('data-live')).toBe('true');
    expect(topbarEl.querySelector('#agent-panel-btn .agent-live-sq')).toBeTruthy();
    expect(topbarEl.querySelector('#agent-panel-btn')?.textContent).toBe('Live');
  });

  it('defaults shell floaters closed so the 3D viewport opens clear', () => {
    const shellSrc = fs.readFileSync(path.join(CLIENT_DIR, 'src', 'studio', 'app', 'shell.ts'), 'utf8');
    expect(shellSrc).toMatch(/\bminimapOpen\s*=\s*false\b/);
    expect(shellSrc).toMatch(/\binspectorOpen\s*=\s*false\b/);
    expect(shellSrc).toMatch(/\blibraryOpen\s*=\s*false\b/);
  });
});

describe('Direction 1 P1.2 guardrails: icons, fonts, toasts, and HUD chips', () => {
  const PROTO_DIR = path.join(CLIENT_DIR, 'src', 'studio');
  const ruleBody = (css: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = css.match(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`));
    expect(m, `Missing CSS rule ${selector}`).toBeTruthy();
    return m![1]!;
  };

  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('renders the agent panel head and all seven library tabs without decorative SVG icons', () => {
    const { host } = createPanelHost();
    host.agentPanelOpen = true;
    const agentEl = document.createElement('aside');
    renderAgentPanel(host, agentEl);
    expect(agentEl.querySelector('.drawer-head-left')).toBeTruthy();
    expect(agentEl.querySelectorAll('.drawer-head-left svg').length).toBe(0);

    host.libraryOpen = true;
    host.libraryTab = 'dungeons';
    const libEl = document.createElement('aside');
    renderLibraryPanel(host, libEl);
    const tabs = [...libEl.querySelectorAll<HTMLButtonElement>('.lib-tabs button')];
    expect(tabs.map((b) => b.textContent)).toEqual(['Dungeons', 'RDB', 'RMB', 'Assets', 'Scenario', 'Kits', 'Parts']);
    expect(libEl.querySelectorAll('.lib-tabs button svg').length).toBe(0);
    expect(libEl.querySelector('button[data-lib-tab="dungeons"]')?.classList.contains('active')).toBe(true);

    (libEl.querySelector('button[data-lib-tab="parts"]') as HTMLButtonElement).click();
    expect(host.libraryTab).toBe('parts');
    expect(libEl.querySelector('button[data-lib-tab="parts"]')?.classList.contains('active')).toBe(true);
    expect(libEl.querySelectorAll('.lib-tabs button svg').length).toBe(0);

    const easyBuildSrc = fs.readFileSync(path.join(PROTO_DIR, 'panels', 'easyBuildBar.ts'), 'utf8');
    expect(easyBuildSrc).not.toContain('drawer-head-ico');
  });

  it('uses only native system font stacks with zero IBM Plex or Inter stragglers', () => {
    const files = [
      path.join(STYLES_DIR, 'tokens.css'),
      path.join(PROTO_DIR, 'render', 'blueprintGhost.ts'),
      path.join(PROTO_DIR, 'render', 'overlayHud.ts'),
      path.join(PROTO_DIR, 'render', 'hudPrimitives.ts'),
      path.join(PROTO_DIR, 'webglViewport.ts'),
    ];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `${path.basename(file)} must not reference IBM Plex`).not.toMatch(/IBM Plex/);
      expect(text, `${path.basename(file)} must not reference Inter`).not.toMatch(/\bInter\b/);
    }
    const tokens = readCss('tokens.css');
    expect(tokens).toContain('--font-sans: "Segoe UI", system-ui, -apple-system, sans-serif;');
    expect(tokens).toContain('--font-mono: "Cascadia Mono", ui-monospace, Consolas, monospace;');
    const hud = fs.readFileSync(path.join(PROTO_DIR, 'render', 'overlayHud.ts'), 'utf8');
    const primitives = fs.readFileSync(path.join(PROTO_DIR, 'render', 'hudPrimitives.ts'), 'utf8');
    expect(primitives).toMatch(/export const HUD_FONT_SANS = '"Segoe UI", system-ui, -apple-system, sans-serif';/);
    expect(hud.match(/ctx\.font = '/g) ?? []).toHaveLength(0);
  });

  it('keeps the default toast neutral, reserves rust for warn and error, and styles liquid chips in verdigris', () => {
    const viewport = readCss('viewport.css');
    const toast = ruleBody(viewport, '.toast-banner');
    expect(toast).toMatch(/border:\s*1px solid var\(--line-strong\)/);
    expect(toast).not.toContain('var(--rust)');
    expect(viewport).toMatch(/\.toast-banner\.is-warn,\s*\.toast-banner\.is-error\s*\{\s*border-color:\s*var\(--rust\);/);

    const liquid = ruleBody(viewport, '.walk-hud-liquid');
    expect(liquid).toContain('var(--field)');
    expect(liquid).toContain('var(--accent-border)');
    expect(liquid).not.toMatch(/111,\s*147,\s*179|#D2E0EC/i);
    expect(ruleBody(viewport, '.walk-hud-liquid.is-hazard')).toContain('rgba(181, 101, 74');
  });

  it('caps the bottom HUD to the lane between open drawers on desktop widths', () => {
    const viewport = readCss('viewport.css');
    const media = viewport.slice(viewport.indexOf('@media (min-width: 1025px)'));
    expect(media).toMatch(/#readability-strip\.is-drawer\s*\{\s*max-width:\s*min\(880px, max\(360px, calc\(100vw - 672px\)\)\);/);
    expect(media).toMatch(/#easy-build-bar\s*\{\s*width:\s*min\(860px, max\(360px, calc\(100vw - 672px\)\)\);/);
    // 672px = 2 x (12px inset + 312px widest drawer + 12px gutter): at 1280px the 608px lane clears both drawers.
    const lane = 1280 - 672;
    expect((1280 - lane) / 2).toBeGreaterThanOrEqual(12 + 308);
    expect((1280 + lane) / 2).toBeLessThanOrEqual(1280 - 12 - 312);
    expect(readCss('topbar.css')).toMatch(/\.floor-bookmark-group\s*\{[^}]*flex-wrap:\s*wrap/);
  });
});
