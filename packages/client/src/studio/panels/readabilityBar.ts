import { el } from '../app/dom.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import type { OverlayOcclusion } from '../render/gizmoPass.ts';
import {
  DEFAULT_MARKER_PALETTE,
  DEFAULT_MARKER_STYLE,
  getViewportThemePalette,
  MARKER_PALETTE_LIST,
  type MarkerPalette,
  type MarkerStyle,
} from '../render/markerThemes.ts';
import type { LightingMode, OverlayFilters } from '../webglViewport.ts';
import { createIconButton } from './icons.ts';
import { isViewportDrawerOpen } from './stageBars.ts';
import { isTexTablePopoverOpen, setTexTablePopoverOpen } from './texTablePopoverState.ts';
import { buildTextureTableControls } from './textureTableControls.ts';
import { markMinimapUserToggled } from './viewportWidgets.ts';
import type { StudioPanelHost } from './types.ts';

function nextLightingMode(cur: LightingMode): LightingMode {
  if (cur === 'lit') return 'torchlight';
  if (cur === 'torchlight') return 'fullbright';
  return 'lit';
}

function lightingLabel(mode: LightingMode): string {
  if (mode === 'torchlight') return 'Torch';
  if (mode === 'fullbright') return 'Fullbright';
  return 'Lit';
}

function makeBarBtn(
  id: string,
  label: string,
  active: boolean,
  title?: string,
): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.textContent = label;
  b.setAttribute('aria-pressed', String(active));
  if (title) b.title = title;
  if (active) b.className = 'teal-on';
  return b;
}

/** `Occluded` segmented toggle: X-Ray draws overlays behind geometry faintly, Hide removes them entirely. */
function renderOcclusionToggle(host: StudioPanelHost): HTMLElement {
  const row = el('div', 'overlay-occlusion-row');
  row.appendChild(el('span', 'overlay-occlusion-label', 'Occluded'));
  const seg = el('div', 'seg-group overlay-occlusion-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Occluded overlays');
  const options: Array<{ mode: OverlayOcclusion; label: string; title: string }> = [
    { mode: 'xray', label: 'X-Ray', title: 'Show overlays behind walls and objects as a faint x-ray' },
    { mode: 'occlude', label: 'Hide', title: 'Hide overlays behind walls and objects' },
  ];
  const buttons = options.map(({ mode, label, title }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.title = title;
    b.dataset.overlayOcclusion = mode;
    b.onclick = () => {
      host.session.setReadability({ overlayOcclusion: mode });
      sync();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    return b;
  });
  const sync = () => {
    const cur = host.session.readability.overlayOcclusion ?? 'xray';
    for (const b of buttons) {
      const on = b.dataset.overlayOcclusion === cur;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  sync();
  seg.append(...buttons);
  row.appendChild(seg);
  return row;
}

function renderMarkerOptions(host: StudioPanelHost): HTMLElement {
  const section = el('div', 'overlay-options-section');
  section.appendChild(el('div', 'overlay-section-head', 'Markers and Palette'));

  const styleRow = el('div', 'overlay-option-row');
  styleRow.appendChild(el('span', 'overlay-occlusion-label', 'Markers'));
  const seg = el('div', 'seg-group overlay-occlusion-seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Marker style');
  const styleOptions: Array<{ mode: MarkerStyle; label: string; title: string }> = [
    { mode: 'silhouettes', label: 'Silhouettes', title: 'Distinct geometric silhouettes with tinted matte fills' },
    { mode: 'frameless', label: 'Frameless', title: 'Bold vector icons with dark halo outlines and no plate' },
  ];
  const curStyle = host.session.readability.markerStyle ?? DEFAULT_MARKER_STYLE;
  for (const opt of styleOptions) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = opt.label;
    b.title = opt.title;
    b.dataset.markerStyle = opt.mode;
    const on = curStyle === opt.mode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.onclick = () => {
      host.session.setReadability({ markerStyle: opt.mode });
      host.syncUi();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    seg.appendChild(b);
  }
  styleRow.appendChild(seg);
  section.appendChild(styleRow);

  const palRow = el('div', 'overlay-option-row');
  const palLabel = document.createElement('label');
  palLabel.htmlFor = 'marker-palette-select';
  palLabel.textContent = 'Palette';
  const select = document.createElement('select');
  select.id = 'marker-palette-select';
  select.className = 'overlay-palette-select';
  select.setAttribute('aria-label', 'Marker color palette');
  for (const pal of MARKER_PALETTE_LIST) {
    const opt = document.createElement('option');
    opt.value = pal.id;
    opt.textContent = pal.label;
    opt.title = pal.description;
    select.appendChild(opt);
  }
  const curPalette: MarkerPalette = host.session.readability.markerPalette ?? DEFAULT_MARKER_PALETTE;
  select.value = curPalette;
  select.onchange = () => {
    host.session.setReadability({ markerPalette: select.value as MarkerPalette });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };
  palRow.append(palLabel, select);
  section.appendChild(palRow);

  const strip = el('div', 'palette-swatch-strip');
  strip.setAttribute('aria-hidden', 'true');
  const activeMarkers = getViewportThemePalette(curPalette).markers;
  const swatchKeys = ['spawn', 'exit', 'light', 'script', 'scenario', 'sound'] as const;
  for (const key of swatchKeys) {
    const sw = el('span', 'palette-swatch');
    sw.style.backgroundColor = activeMarkers[key].accent;
    sw.title = key;
    strip.appendChild(sw);
  }
  section.appendChild(strip);
  return section;
}

function renderAccessibilityOptions(host: StudioPanelHost): HTMLElement {
  const section = el('div', 'overlay-options-section');
  section.appendChild(el('div', 'overlay-section-head', 'Accessibility'));
  const r = host.session.readability;
  const items: Array<{
    id: string;
    dataKey: string;
    label: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
  }> = [
    {
      id: 'a11y-high-contrast',
      dataKey: 'highContrast',
      label: 'High Contrast UI and Markers',
      checked: Boolean(r.highContrast),
      onChange: (checked) => host.session.setReadability({ highContrast: checked }),
    },
    {
      id: 'a11y-reduced-motion',
      dataKey: 'reducedMotion',
      label: 'Reduced Motion (Pause Chevrons)',
      checked: Boolean(r.reducedMotion),
      onChange: (checked) => host.session.setReadability({ reducedMotion: checked }),
    },
    {
      id: 'a11y-axis-labels',
      dataKey: 'axisLabels',
      label: 'Always Show Axis Labels (X/Y/Z)',
      checked: Boolean(r.alwaysShowAxisLabels),
      onChange: (checked) => host.session.setReadability({ alwaysShowAxisLabels: checked }),
    },
  ];
  for (const item of items) {
    const lbl = document.createElement('label');
    lbl.className = 'overlay-filter-row';
    lbl.htmlFor = item.id;
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.id = item.id;
    cb.dataset.a11y = item.dataKey;
    cb.checked = item.checked;
    cb.onchange = () => {
      item.onChange(cb.checked);
      host.syncUi();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    lbl.append(cb, document.createTextNode(item.label));
    section.appendChild(lbl);
  }
  return section;
}

export function renderReadabilityBar(host: StudioPanelHost, elBar: HTMLElement): void {
  if (host.renderer.walkMode || !isViewportDrawerOpen()) {
    elBar.hidden = true;
    return;
  }
  elBar.hidden = false;
  elBar.className = 'is-drawer';
  const doc = host.store.activeDoc;
  const r = host.session.readability;
  elBar.replaceChildren();

  const sliceBtn = makeBarBtn('toggle-slice-btn', 'Floor Slice', r.sliceEnabled);
  sliceBtn.onclick = () => {
    host.session.setReadability({ sliceEnabled: !r.sliceEnabled });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const isolateBtn = makeBarBtn(
    'toggle-isolate-btn',
    'Isolate',
    r.isolateLevel,
    'Clip geometry both below the floor and above the slice height',
  );
  isolateBtn.onclick = () => {
    const isolateLevel = !r.isolateLevel;
    host.session.setReadability(isolateLevel ? { isolateLevel, sliceEnabled: true } : { isolateLevel });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const slider = document.createElement('input');
  slider.id = 'slice-range';
  slider.type = 'range';
  slider.min = String(r.minY);
  slider.max = String(r.maxY);
  slider.step = '0.25';
  slider.value = String(r.sliceY);
  slider.setAttribute('aria-label', 'Floor slice height');
  const valLbl = document.createElement('span');
  valLbl.textContent = `${r.sliceY.toFixed(1)}m`;
  slider.oninput = () => {
    host.session.setReadability({ sliceEnabled: true, sliceY: Number(slider.value) });
    sliceBtn.classList.add('teal-on');
    sliceBtn.setAttribute('aria-pressed', 'true');
    valLbl.textContent = `${host.session.readability.sliceY.toFixed(1)}m`;
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  elBar.append(sliceBtn, isolateBtn, slider, valLbl);

  const bookmarks = host.renderer.getFloorBookmarks(doc);
  if (bookmarks.length > 0) {
    const bmGroup = document.createElement('div');
    bmGroup.className = 'floor-bookmark-group';
    for (const bm of bookmarks) {
      const bmBtn = document.createElement('button');
      bmBtn.type = 'button';
      bmBtn.className = 'floor-bookmark-btn';
      bmBtn.dataset.floorBookmark = bm.id;
      bmBtn.textContent = `L${bm.id.replace('level-', '')} ${bm.floorY.toFixed(0)}m`;
      bmBtn.title = `${bm.label} -> Isolate [${(bm.floorY - 0.6).toFixed(1)}m .. ${bm.sliceY.toFixed(1)}m]`;
      if (r.sliceEnabled && Math.abs(r.sliceY - bm.sliceY) <= 0.35) {
        bmBtn.classList.add('teal-on');
      }
      bmBtn.onclick = () => {
        host.session.setReadability({
          sliceEnabled: true,
          sliceY: bm.sliceY,
          sliceMinY: Number((bm.floorY - 0.6).toFixed(1)),
          isolateLevel: true,
        });
        host.renderer.camera.target[1] = bm.floorY + 1.0;
        host.syncUi();
        host.renderer.render(host.store.activeDoc, host.compileResult);
      };
      bmGroup.appendChild(bmBtn);
    }
    elBar.appendChild(bmGroup);
  }

  const cutBtn = makeBarBtn('toggle-cutaway-btn', 'Cutaway', r.cutaway);
  cutBtn.onclick = () => {
    host.session.setReadability({ cutaway: !r.cutaway });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const soloBtn = makeBarBtn('toggle-solo-btn', 'Solo', r.soloBlock);
  soloBtn.disabled = !host.selectedNodeId;
  soloBtn.title = host.selectedNodeId ? 'Solo the active block' : 'Select a node to solo its block';
  soloBtn.onclick = () => {
    host.session.setReadability({ soloBlock: !r.soloBlock });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const bordersBtn = makeBarBtn(
    'toggle-borders-btn',
    'Borders',
    r.showBorders,
    'Show classic B*.RDB border cap blocks around the dungeon edge',
  );
  bordersBtn.onclick = () => {
    host.session.setReadability({ showBorders: !r.showBorders });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const surrBtn = makeBarBtn(
    'toggle-surroundings-btn',
    'Surroundings',
    r.overworldSurroundings,
    'Show live overworld terrain and slotted entrance area around this stage',
  );
  surrBtn.onclick = () => {
    host.session.setReadability({ overworldSurroundings: !r.overworldSurroundings });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const ovWrap = el('div', 'popover-anchor');
  const ovBtn = makeBarBtn('toggle-overlay-btn', 'Overlay', r.playabilityOverlay);
  ovBtn.onclick = () => {
    host.session.setReadability({ playabilityOverlay: !r.playabilityOverlay });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const ovFilterBtn = createIconButton('chevron-down', {
    id: 'overlay-filters-btn',
    title: 'Filter overlay layers, marker options, and accessibility',
    className: host.overlayPopoverOpen ? 'teal-on' : undefined,
    iconSize: 12,
  });
  ovFilterBtn.setAttribute('aria-expanded', String(Boolean(host.overlayPopoverOpen)));
  ovFilterBtn.setAttribute('aria-controls', 'overlay-filter-popover');
  ovFilterBtn.onclick = () => {
    host.overlayPopoverOpen = !host.overlayPopoverOpen;
    if (host.overlayPopoverOpen) setTexTablePopoverOpen(false);
    host.missingPopoverOpen = false;
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };
  ovWrap.append(ovBtn, ovFilterBtn);

  if (host.overlayPopoverOpen) {
    const pop = el('div', 'overlay-popover');
    pop.id = 'overlay-filter-popover';
    pop.appendChild(el('div', 'tb-popover-head', 'Overlay Layers'));
    const layerItems: Array<{ key: keyof OverlayFilters; label: string }> = [
      { key: 'grid', label: 'World Grid' },
      { key: 'links', label: 'Action & Beat Links' },
      { key: 'patrols', label: 'Patrol Paths' },
      { key: 'triggers', label: 'Trigger Volumes' },
      { key: 'markers', label: 'Doorway Sockets' },
      { key: 'sounds', label: 'Sound Markers' },
      { key: 'classic199', label: 'Classic 199 Flats' },
    ];
    for (const item of layerItems) {
      const lbl = document.createElement('label');
      lbl.className = 'overlay-filter-row';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.overlayFilter = item.key;
      cb.checked = Boolean(r.overlayFilters[item.key]);
      cb.onchange = () => {
        host.session.readability.overlayFilters[item.key] = cb.checked;
        host.renderer.render(host.store.activeDoc, host.compileResult);
      };
      lbl.append(cb, document.createTextNode(item.label));
      pop.appendChild(lbl);
    }
    pop.appendChild(renderOcclusionToggle(host));
    pop.appendChild(renderMarkerOptions(host));
    pop.appendChild(renderAccessibilityOptions(host));
    ovWrap.appendChild(pop);
    syncFocusTrap(pop, true, {
      role: 'dialog',
      ariaLabel: 'Overlay Layers and Options',
      onEscape: () => {
        host.overlayPopoverOpen = false;
        host.syncUi();
      },
    });
  }

  const lightBtn = makeBarBtn(
    'toggle-lighting-btn',
    lightingLabel(r.lightingMode),
    r.lightingMode !== 'lit',
    'Cycle viewport lighting mode',
  );
  lightBtn.onclick = () => {
    host.session.setReadability({ lightingMode: nextLightingMode(r.lightingMode) });
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const mapBtn = makeBarBtn(
    'toggle-minimap-btn',
    'Map',
    host.minimapOpen,
    'Toggle 2D block grid minimap',
  );
  mapBtn.onclick = () => {
    markMinimapUserToggled();
    host.minimapOpen = !host.minimapOpen;
    host.syncUi();
  };

  const walkHereBtn = makeBarBtn(
    'walk-here-btn',
    'Walk Here',
    false,
    'Enter Walk Mode at the current orbit target instead of Player Start',
  );
  walkHereBtn.onclick = () => host.toggleWalkMode(false);

  const stageKind = host.getStagesSnapshot?.().currentStage.kind;
  const extraControls: HTMLElement[] = [];
  if (stageKind === 'dungeon') {
    const texWrap = el('div', 'popover-anchor');
    const texBtn = makeBarBtn(
      'toggle-tex-table-btn',
      'Tex Table',
      isTexTablePopoverOpen(),
      'Switch classic dungeon texture table presets, DFU seed, or 6-slot archives',
    );
    texBtn.setAttribute('aria-expanded', String(isTexTablePopoverOpen()));
    texBtn.setAttribute('aria-controls', 'tex-table-popover');
    texBtn.onclick = () => {
      setTexTablePopoverOpen(!isTexTablePopoverOpen());
      if (isTexTablePopoverOpen()) host.overlayPopoverOpen = false;
      host.syncUi();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    texWrap.appendChild(texBtn);
    if (isTexTablePopoverOpen()) {
      const pop = el('div', 'overlay-popover');
      pop.id = 'tex-table-popover';
      pop.appendChild(el('div', 'tb-popover-head', 'Dungeon Texture Table'));
      pop.appendChild(buildTextureTableControls(host, { compact: true, idPrefix: 'view-tex-table' }));
      texWrap.appendChild(pop);
      syncFocusTrap(pop, true, {
        role: 'dialog',
        ariaLabel: 'Dungeon Texture Table',
        onEscape: () => {
          setTexTablePopoverOpen(false);
          host.syncUi();
        },
      });
    }
    extraControls.push(texWrap);
  }

  elBar.append(cutBtn, soloBtn, bordersBtn, surrBtn, ...extraControls, ovWrap, lightBtn, mapBtn, walkHereBtn);
}
