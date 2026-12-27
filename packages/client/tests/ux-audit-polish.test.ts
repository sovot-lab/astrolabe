// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { renderAboutModal } from '../src/studio/panels/aboutModal.ts';
import { renderAgentPanel } from '../src/studio/panels/agentPanel.ts';
import { renderArtifactModal } from '../src/studio/panels/artifactModal.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import { renderPaletteModal } from '../src/studio/panels/paletteModal.ts';
import { renderLensCard, resetLensExpanded } from '../src/studio/panels/stageBars.ts';
import { renderStartModal } from '../src/studio/panels/startModal.ts';
import { createFakeCompileResult, createPanelHost } from './support/panelHost.ts';

describe('UX audit polish regressions', () => {
  it('omits zero counts on the collapsed lens pill for a blank dungeon', () => {
    const { host } = createPanelHost();
    host.store.replaceProject(createBlankDungeonDocument(), 'Blank');
    host.compileResult = {
      ...createFakeCompileResult(false),
      target: 'dfu',
      label: 'Daggerfall Unity (Vanilla)',
      files: [],
      diagnostics: [],
      ledger: [],
      summary: {
        totalInputs: 0,
        accountedInputs: 0,
        nativeCount: 0,
        adaptedCount: 0,
        unsupportedCount: 0,
        runtimeRequiredCount: 0,
        zeroSilentDrops: true,
        scoreLabel: '0 native',
      },
    };
    resetLensExpanded();
    const lensEl = document.createElement('aside');
    renderLensCard(host, lensEl);
    const title = lensEl.querySelector('.lens-pill-title')?.textContent;
    expect(title).toBe('Daggerfall Unity (Vanilla)');
    expect(title).not.toContain('0 native');
    expect(title).not.toContain('0 drops');

    host.compileResult = createFakeCompileResult(true);
    (lensEl.querySelector('.lens-pill-btn') as HTMLButtonElement).click();
    renderLensCard(host, lensEl);
    expect(lensEl.querySelector('.lens-title')?.textContent).toBe('DFU');
    expect(lensEl.querySelector('.lens-warn-head')?.textContent).toContain('Trigger grid snap');
    expect(lensEl.querySelector('.lens-mono-readout')?.textContent).toContain('→');
    expect(lensEl.textContent).not.toContain('->');
  });

  it('cleans command palette rows, removes canonical size footer, and dismisses on backdrop click', () => {
    const { host } = createPanelHost();
    host.paletteOpen = true;
    const paletteEl = document.createElement('div');
    renderPaletteModal(host, paletteEl);

    expect(paletteEl.querySelector('.palette-head')).toBeTruthy();
    expect(paletteEl.querySelector('#palette-close-btn')).toBeTruthy();
    expect(paletteEl.textContent).not.toContain('Canonical size:');
    expect(paletteEl.textContent).not.toContain('Command: ');
    expect(paletteEl.textContent).not.toContain('->');
    expect(paletteEl.textContent).not.toContain('Direction 1');
    expect(paletteEl.textContent).not.toContain('Close Palette');

    paletteEl.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(host.paletteOpen).toBe(false);
  });

  it('deduplicates Start Screen close controls and renames showcase card to sample', () => {
    const { host } = createPanelHost();
    host.startModalOpen = true;
    const startEl = document.createElement('div');
    renderStartModal(host, startEl);

    expect(startEl.querySelector('.start-modal-sub')).toBeNull();
    expect(startEl.querySelector('#start-open-showcase-btn')?.textContent).toContain('Open Two-Room Crypt Sample');
    expect(startEl.textContent).not.toContain('astrolabe-doc/4');
    expect(startEl.querySelectorAll('.start-modal-footer button')).toHaveLength(1);
    expect(startEl.querySelector('#start-about-btn')).toBeTruthy();
    expect(startEl.querySelector('#start-close-btn')).toBeTruthy();
  });

  it('uses secondary solid styling for About and Artifact close buttons and singular/plural ledger text', () => {
    const { host } = createPanelHost();
    host.aboutModalOpen = true;
    const aboutEl = document.createElement('div');
    renderAboutModal(host, aboutEl);
    expect(aboutEl.querySelector('#about-close-btn')?.className).toBe('solid');
    const agplHits = (aboutEl.textContent ?? '').match(/AGPL-3\.0-only/g) ?? [];
    expect(agplHits).toHaveLength(1);

    host.artifactPreviewPath = 'test.json';
    host.compileResult = {
      ...createFakeCompileResult(false),
      target: 'dfu',
      label: 'DFU',
      files: [{ path: 'test.json', mime: 'application/json', bytes: new TextEncoder().encode('{}') }],
      diagnostics: [],
      ledger: [
        {
          nodeId: 'n1',
          nodeName: 'Entry',
          componentIndex: 0,
          componentKind: 'prim',
          disposition: 'native',
          outputPaths: ['test.json'],
          reason: 'native',
        },
      ],
      summary: {
        totalInputs: 1,
        accountedInputs: 1,
        nativeCount: 1,
        adaptedCount: 0,
        unsupportedCount: 0,
        runtimeRequiredCount: 0,
        zeroSilentDrops: true,
        scoreLabel: '1 native',
      },
    };
    const artEl = document.createElement('div');
    renderArtifactModal(host, artEl);
    expect(artEl.querySelector('#artifact-close-btn')?.className).toBe('solid');
    expect(artEl.textContent).toContain('1 scene item writes to this file.');
    expect(artEl.querySelectorAll('.artifact-meta-group .artifact-meta-badge')).toHaveLength(2);
    expect(artEl.textContent).not.toContain('B · ');
  });

  it('uses plain status and activity labels in the Agent Bridge panel', () => {
    const { host } = createPanelHost();
    host.agentPanelOpen = true;
    host.liveStatus = 'disconnected';
    const agentEl = document.createElement('aside');
    renderAgentPanel(host, agentEl);
    expect(agentEl.querySelector('.agent-status-line')?.textContent).toBe('Disconnected');
    expect(agentEl.textContent).toContain('No edits yet.');
    expect(agentEl.textContent).not.toContain('Bridge state:');
    expect(agentEl.textContent).not.toContain('HISTORY & AGENT LOG');
  });

  it('falls back to activeTargetId or dfu instead of bunnyfall when compile is null in sceneCache', () => {
    const sceneCachePath = path.resolve(import.meta.dirname, '../src/studio/render/sceneCache.ts');
    const src = fs.readFileSync(sceneCachePath, 'utf8');
    expect(src).toContain("const targetId: TargetId = compile?.target ?? this.assets.activeTargetId ?? 'dfu';");
    expect(src).not.toContain("const targetId: TargetId = compile?.target ?? 'bunnyfall';");
  });

  it('paginates Library Dungeons, RDB, and RMB lists, shows empty states, and resets on filter', () => {
    const { host } = createPanelHost();
    host.libraryOpen = true;
    const dungeons = Array.from({ length: 25 }, (_, i) => ({
      name: `Dungeon ${String(i + 1).padStart(2, '0')}`,
      regionIndex: 0,
      regionName: 'Daggerfall',
      locationIndex: i,
      locationId: 1000 + i,
      blockCount: 3,
    }));
    const rdbBlocks = Array.from({ length: 23 }, (_, i) => `N0000${String(i).padStart(3, '0')}.RDB`);
    const rmbBlocks = Array.from({ length: 22 }, (_, i) => `MAGEAA${String(i).padStart(2, '0')}.RMB`);
    vi.spyOn(host.assets, 'connected', 'get').mockReturnValue(true);
    vi.spyOn(host.assets, 'listClassicDungeons').mockReturnValue(dungeons);
    vi.spyOn(host.assets, 'listClassicRdbBlockNames').mockReturnValue(rdbBlocks);
    vi.spyOn(host.assets, 'listClassicRmbBlockNames').mockReturnValue(rmbBlocks);

    const libEl = document.createElement('aside');
    host.libraryTab = 'dungeons';
    renderLibraryPanel(host, libEl);
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('1-20 of 25');
    expect(libEl.querySelectorAll('[data-dungeon-name]')).toHaveLength(20);
    expect((libEl.querySelector('#lib-dungeons-prev') as HTMLButtonElement).disabled).toBe(true);
    (libEl.querySelector('#lib-dungeons-next') as HTMLButtonElement).click();
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('21-25 of 25');
    expect(libEl.querySelectorAll('[data-dungeon-name]')).toHaveLength(5);
    expect((libEl.querySelector('#lib-dungeons-next') as HTMLButtonElement).disabled).toBe(true);

    const dInput = libEl.querySelector('#classic-dungeon-filter') as HTMLInputElement;
    dInput.value = 'zzz-no-match';
    dInput.dispatchEvent(new Event('input'));
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('0 matches');
    expect(libEl.textContent).toContain('No dungeons match "zzz-no-match".');
    (libEl.querySelector('[data-clear-lib-filter="dungeons"]') as HTMLButtonElement).click();
    expect(dInput.value).toBe('');
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('1-20 of 25');

    host.libraryTab = 'blocks';
    renderLibraryPanel(host, libEl);
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('1-20 of 23');
    (libEl.querySelector('#lib-blocks-next') as HTMLButtonElement).click();
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('21-23 of 23');
    (libEl.querySelector('#lib-blocks-prev') as HTMLButtonElement).click();
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('1-20 of 23');

    host.libraryTab = 'rmb';
    renderLibraryPanel(host, libEl);
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('1-20 of 22');
    (libEl.querySelector('#lib-rmb-next') as HTMLButtonElement).click();
    expect(libEl.querySelector('.lib-pager-summary')?.textContent).toBe('21-22 of 22');
  });

  it('reuses Asset DOM cards and thumbnails while hiding empty headings and showing Clear filter', () => {
    const { host } = createPanelHost();
    host.libraryOpen = true;
    host.libraryTab = 'assets';
    vi.spyOn(host.assets, 'listAvailableArch3dProps').mockImplementation((curated) =>
      curated.map((c) => ({ ...c, thumbArchive: 74, thumbRecord: 2 })),
    );
    const getArchThumb = vi.spyOn(host.assets, 'getArch3dThumbnailUrl').mockResolvedValue('data:image/png;base64,');
    const getTexThumb = vi.spyOn(host.assets, 'getTextureThumbnailUrl').mockResolvedValue('data:image/png;base64,');

    const libEl = document.createElement('aside');
    renderLibraryPanel(host, libEl);
    const archCallsInitial = getArchThumb.mock.calls.length;
    const texCallsInitial = getTexThumb.mock.calls.length;
    expect(archCallsInitial).toBeGreaterThan(0);
    expect(texCallsInitial).toBeGreaterThan(0);

    const search = libEl.querySelector('#asset-palette-filter') as HTMLInputElement;
    search.value = 'no-such-asset-xyz';
    search.dispatchEvent(new Event('input'));
    expect(getArchThumb.mock.calls.length).toBe(archCallsInitial);
    expect(getTexThumb.mock.calls.length).toBe(texCallsInitial);
    expect(libEl.textContent).toContain('No assets match "no-such-asset-xyz".');
    const headings = [...libEl.querySelectorAll<HTMLElement>('.insp-label')];
    expect(headings.every((h) => h.hidden)).toBe(true);

    (libEl.querySelector('[data-clear-lib-filter="assets"]') as HTMLButtonElement).click();
    expect(search.value).toBe('');
    expect(headings.every((h) => !h.hidden)).toBe(true);
    expect(getArchThumb.mock.calls.length).toBe(archCallsInitial);
    expect(getTexThumb.mock.calls.length).toBe(texCallsInitial);
  });

  it('shows a zero-match empty state in the Command Palette', () => {
    const { host } = createPanelHost();
    host.paletteOpen = true;
    const paletteEl = document.createElement('div');
    renderPaletteModal(host, paletteEl);

    const input = paletteEl.querySelector('#palette-search-input') as HTMLInputElement;
    input.value = 'zzz-impossible-query';
    input.dispatchEvent(new Event('input'));
    expect(paletteEl.querySelector('.palette-empty-state')?.textContent).toBe('No matching commands or nodes.');
  });

  it('paginates the full decor catalog by 24 cards, filters by category pill, and supports multi-token tag search', () => {
    const { host } = createPanelHost();
    host.libraryOpen = true;
    host.libraryTab = 'assets';
    vi.spyOn(host.assets, 'listAvailableArch3dProps').mockImplementation((curated) =>
      curated.map((c) => ({ ...c, thumbArchive: 74, thumbRecord: 2 })),
    );
    vi.spyOn(host.assets, 'getArch3dThumbnailUrl').mockResolvedValue('data:image/png;base64,');
    vi.spyOn(host.assets, 'getTextureThumbnailUrl').mockResolvedValue('data:image/png;base64,');

    const libEl = document.createElement('aside');
    renderLibraryPanel(host, libEl);

    const pagers = [...libEl.querySelectorAll('.asset-sec-pager .lib-pager-summary')].map((el) => el.textContent);
    expect(pagers[0]).toMatch(/^1-24 of \d+$/);
    expect(pagers[1]).toMatch(/^1-24 of \d+$/);

    (libEl.querySelector('#lib-asset-props-next') as HTMLButtonElement).click();
    expect(libEl.querySelectorAll('.asset-sec-pager .lib-pager-summary')[0]?.textContent).toMatch(/^25-48 of \d+$/);

    (libEl.querySelector('[data-asset-category="seating"]') as HTMLButtonElement).click();
    expect(libEl.querySelectorAll('[data-arch3d-prop]').length).toBeGreaterThan(0);
    expect(libEl.querySelectorAll('.asset-sec-pager .lib-pager-summary')[0]?.textContent).toMatch(/^1-24 of \d+|^\d+ items?$/);

    (libEl.querySelector('[data-asset-category="all"]') as HTMLButtonElement).click();
    const search = libEl.querySelector('#asset-palette-filter') as HTMLInputElement;
    search.value = 'chair wood';
    search.dispatchEvent(new Event('input'));
    expect(libEl.querySelectorAll('[data-arch3d-prop]').length).toBeGreaterThan(0);
  });
});
