import {
  decodePoimBlob,
  type DocNode,
  type LiquidKind,
  type PoimMeshComponent,
  type StageLiquidPlane,
  type TerrainBrushMode,
} from '@astrolabe/core';
import { DEFAULT_SPLAT_PALETTE, NATURE_SCATTER_PRESETS } from '@astrolabe/spatial';
import { clampNum, el } from '../app/dom.ts';
import { createAccordionSection } from './accordion.ts';
import { createIconButton } from './icons.ts';
import { bindNumberField, readNumber } from './numberField.ts';
import { hexToRgb } from '../render/markerThemes.ts';
import type { StudioPanelHost, StudioSculptBrushState } from './types.ts';

const SCULPT_MODE_OPTIONS: ReadonlyArray<{ value: 'off' | TerrainBrushMode | 'paintSplat' | 'scatter'; label: string }> = [
  { value: 'off', label: 'Off (Select)' },
  { value: 'raise', label: 'Raise' },
  { value: 'lower', label: 'Lower' },
  { value: 'smooth', label: 'Smooth' },
  { value: 'flatten', label: 'Flatten' },
  { value: 'paintSplat', label: 'Paint Texture' },
  { value: 'scatter', label: 'Scatter Nature' },
];

const POIM_TEX_PRESETS: ReadonlyArray<{ id: string; label: string; archive?: number; record?: number }> = [
  { id: 'default', label: 'Default' },
  { id: '74:2', label: 'Stone Block (74:2)', archive: 74, record: 2 },
  { id: '75:3', label: 'Crypt Masonry (75:3)', archive: 75, record: 3 },
  { id: '119:2', label: 'Wood Plank (119:2)', archive: 119, record: 2 },
  { id: '19:0', label: 'Marble (19:0)', archive: 19, record: 0 },
  { id: '13:2', label: 'Sandstone (13:2)', archive: 13, record: 2 },
  { id: 'custom', label: 'Custom' },
];

const LIQUID_KINDS: readonly LiquidKind[] = ['water', 'lava', 'acid', 'swamp'];
const DAMAGE_ELEMENTS: ReadonlyArray<NonNullable<StageLiquidPlane['damageElement']>> = [
  'fire',
  'poison',
  'shock',
  'magic',
  'physical',
];
const PHYSICS_SHAPES: ReadonlyArray<PoimMeshComponent['physicsShape']> = ['prim', 'convex', 'box', 'none'];

const LIQUID_PRESETS: Record<LiquidKind, {
  color: [number, number, number, number];
  swimmable: boolean;
  damagePerSec: number;
  damageElement: NonNullable<StageLiquidPlane['damageElement']>;
}> = {
  water: { color: [0.16, 0.44, 0.72, 0.62], swimmable: true, damagePerSec: 0, damageElement: 'physical' },
  lava: { color: [0.95, 0.28, 0.06, 0.9], swimmable: false, damagePerSec: 12, damageElement: 'fire' },
  acid: { color: [0.34, 0.86, 0.16, 0.76], swimmable: false, damagePerSec: 8, damageElement: 'poison' },
  swamp: { color: [0.24, 0.34, 0.16, 0.78], swimmable: true, damagePerSec: 2, damageElement: 'poison' },
};

function rgbToHex(rgb: readonly [number, number, number]): string {
  const byte = (v: number) => Math.round(clampNum(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
}

function makeAxisField(
  axisLabel: string,
  axisClass: string,
  value: number,
  step: number,
  onChange: (next: number) => void,
  opts: { min?: number; max?: number; className?: string } = {},
): HTMLElement {
  const wrap = el('label', opts.className ? `axis-input ${opts.className}` : 'axis-input');
  wrap.appendChild(el('span', `axis-tag ${axisClass}`, axisLabel));
  const input = document.createElement('input');
  input.type = 'number';
  input.step = String(step);
  if (opts.min !== undefined) input.min = String(opts.min);
  if (opts.max !== undefined) input.max = String(opts.max);
  input.value = String(Number(value.toFixed(2)));
  bindNumberField(input, (raw) => {
    const clamped = opts.min !== undefined || opts.max !== undefined
      ? clampNum(raw, opts.min ?? -Infinity, opts.max ?? Infinity)
      : raw;
    const rounded = Number(clamped.toFixed(2));
    onChange(rounded);
    return rounded;
  });
  wrap.appendChild(input);
  return wrap;
}

/** Builds the stage Liquid Planes accordion with add, edit, hazard, color, and remove controls. */
export function buildLiquidPlanesSection(host: StudioPanelHost): HTMLElement {
  const getLiquids = (): StageLiquidPlane[] =>
    host.getStagesSnapshot().currentStage.environment.liquids.map((l) => ({
      ...l,
      t: [...l.t] as [number, number, number],
      size: [...l.size] as [number, number],
      color: [...l.color] as [number, number, number, number],
    }));

  const liquids = getLiquids();
  const { section, body } = createAccordionSection('stage-liquids', 'Liquid Planes', 'layers', {
    badge: String(liquids.length),
  });

  const addBtn = createIconButton('plus', {
    id: 'add-liquid-btn',
    label: 'Add Liquid Plane',
    className: 'solid teal-on',
    iconSize: 13,
  });
  addBtn.onclick = () => {
    const current = getLiquids();
    const key = `liquid-${Date.now().toString(36).slice(-4)}-${current.length + 1}`;
    const preset = LIQUID_PRESETS.water;
    current.push({
      key,
      name: `Water #${current.length + 1}`,
      kind: 'water',
      t: [0, 0, 0],
      size: [16, 16],
      depth: 3,
      color: [...preset.color],
      swimmable: preset.swimmable,
      damagePerSec: preset.damagePerSec,
      damageElement: preset.damageElement,
    });
    host.updateStageLiquids(current);
  };
  body.appendChild(addBtn);

  if (liquids.length === 0) {
    body.appendChild(el('div', 'insp-note', 'No liquid planes in this stage. Add water, lava, acid, or swamp slabs.'));
    return section;
  }

  const list = el('div', 'liquid-list');
  const patchLiquid = (key: string, updater: (cur: StageLiquidPlane) => StageLiquidPlane) => {
    const next = getLiquids().map((l) => (l.key === key ? updater(l) : l));
    host.updateStageLiquids(next);
  };

  for (const liq of liquids) {
    const card = el('div', 'liquid-card');
    card.dataset.liquidKey = liq.key;

    const head = el('div', 'liquid-card-head');
    const kindSel = document.createElement('select');
    kindSel.className = 'liquid-kind-select';
    for (const k of LIQUID_KINDS) {
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = k;
      if (k === liq.kind) opt.selected = true;
      kindSel.appendChild(opt);
    }
    kindSel.onchange = () => {
      const nextKind = kindSel.value as LiquidKind;
      const preset = LIQUID_PRESETS[nextKind];
      patchLiquid(liq.key, (cur) => ({
        ...cur,
        kind: nextKind,
        color: [...preset.color],
        swimmable: preset.swimmable,
        damagePerSec: preset.damagePerSec,
        damageElement: preset.damageElement,
      }));
    };

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.className = 'mini-btn danger-btn liquid-remove-btn';
    rmBtn.textContent = 'Remove';
    rmBtn.onclick = () => {
      const next = getLiquids().filter((l) => l.key !== liq.key);
      host.updateStageLiquids(next);
    };
    head.append(kindSel, rmBtn);
    card.appendChild(head);

    card.appendChild(el('div', 'vec3-group-label', 'Position (m)'));
    const posRow = el('div', 'vec3-row');
    posRow.append(
      makeAxisField('X', 'axis-x', liq.t[0], 0.5, (v) => patchLiquid(liq.key, (cur) => ({ ...cur, t: [v, cur.t[1], cur.t[2]] })), { className: 'liquid-pos-x' }),
      makeAxisField('Y', 'axis-y', liq.t[1], 0.25, (v) => patchLiquid(liq.key, (cur) => ({ ...cur, t: [cur.t[0], v, cur.t[2]] })), { className: 'liquid-pos-y' }),
      makeAxisField('Z', 'axis-z', liq.t[2], 0.5, (v) => patchLiquid(liq.key, (cur) => ({ ...cur, t: [cur.t[0], cur.t[1], v] })), { className: 'liquid-pos-z' }),
    );
    card.appendChild(posRow);

    card.appendChild(el('div', 'vec3-group-label', 'Width / Depth / Height (m)'));
    const sizeRow = el('div', 'vec3-row');
    sizeRow.append(
      makeAxisField('W', 'axis-x', liq.size[0], 1, (v) => patchLiquid(liq.key, (cur) => ({ ...cur, size: [v, cur.size[1]] })), { min: 0.5, max: 512, className: 'liquid-size-w' }),
      makeAxisField('D', 'axis-z', liq.size[1], 1, (v) => patchLiquid(liq.key, (cur) => ({ ...cur, size: [cur.size[0], v] })), { min: 0.5, max: 512, className: 'liquid-size-d' }),
      makeAxisField('H', 'axis-y', liq.depth, 0.5, (v) => patchLiquid(liq.key, (cur) => ({ ...cur, depth: v })), { min: 0.25, max: 64, className: 'liquid-depth' }),
    );
    card.appendChild(sizeRow);

    const colorRow = el('div', 'insp-row');
    colorRow.appendChild(el('span', 'field-label', 'Color / Alpha'));
    const cWrap = el('div', 'insp-color-row');
    const cIn = document.createElement('input');
    cIn.type = 'color';
    cIn.className = 'liquid-color-input';
    cIn.value = rgbToHex([liq.color[0], liq.color[1], liq.color[2]]);
    const hexLbl = el('span', 'insp-color-hex', cIn.value);
    cIn.onchange = () => {
      const [r, g, b] = hexToRgb(cIn.value, [1, 1, 1]);
      hexLbl.textContent = cIn.value.toLowerCase();
      patchLiquid(liq.key, (cur) => ({ ...cur, color: [r, g, b, cur.color[3]] }));
    };
    const alphaIn = document.createElement('input');
    alphaIn.type = 'range';
    alphaIn.className = 'liquid-alpha-slider';
    alphaIn.min = '0.05';
    alphaIn.max = '1';
    alphaIn.step = '0.05';
    alphaIn.value = String(Number(liq.color[3].toFixed(2)));
    alphaIn.onchange = () => {
      const a = clampNum(Number(alphaIn.value), 0.05, 1);
      patchLiquid(liq.key, (cur) => ({ ...cur, color: [cur.color[0], cur.color[1], cur.color[2], a] }));
    };
    cWrap.append(cIn, hexLbl, alphaIn);
    colorRow.appendChild(cWrap);
    card.appendChild(colorRow);

    const swimLbl = el('label', 'insp-check-row');
    const swimIn = document.createElement('input');
    swimIn.type = 'checkbox';
    swimIn.className = 'liquid-swimmable-check';
    swimIn.checked = liq.swimmable;
    swimIn.onchange = () => patchLiquid(liq.key, (cur) => ({ ...cur, swimmable: swimIn.checked }));
    swimLbl.append(swimIn, el('span', undefined, 'Swimmable'));
    card.appendChild(swimLbl);

    const hazRow = el('div', 'insp-split-2');
    const dmgWrap = el('label', 'num-field');
    dmgWrap.appendChild(el('span', undefined, 'Damage / sec'));
    const dmgIn = document.createElement('input');
    dmgIn.type = 'number';
    dmgIn.className = 'liquid-damage-input';
    dmgIn.min = '0';
    dmgIn.max = '200';
    dmgIn.step = '1';
    dmgIn.value = String(liq.damagePerSec ?? 0);
    bindNumberField(dmgIn, (parsed) => {
      const dps = clampNum(parsed, 0, 200);
      patchLiquid(liq.key, (cur) => ({ ...cur, damagePerSec: dps }));
    });
    dmgWrap.appendChild(dmgIn);

    const elemWrap = el('label', 'num-field');
    elemWrap.appendChild(el('span', undefined, 'Element'));
    const elemSel = document.createElement('select');
    elemSel.className = 'liquid-element-select';
    for (const elKind of DAMAGE_ELEMENTS) {
      const opt = document.createElement('option');
      opt.value = elKind;
      opt.textContent = elKind;
      if (elKind === (liq.damageElement ?? 'physical')) opt.selected = true;
      elemSel.appendChild(opt);
    }
    elemSel.onchange = () => {
      patchLiquid(liq.key, (cur) => ({ ...cur, damageElement: elemSel.value as NonNullable<StageLiquidPlane['damageElement']> }));
    };
    elemWrap.appendChild(elemSel);
    hazRow.append(dmgWrap, elemWrap);
    card.appendChild(hazRow);

    list.appendChild(card);
  }

  body.appendChild(list);
  return section;
}

/** Builds the Terrain Sculpting accordion for enabling and painting ALND heightmaps. */
export function buildTerrainSculptSection(host: StudioPanelHost): HTMLElement {
  const ground = host.getStagesSnapshot().currentStage.environment.ground;
  const isLand = ground.mode === 'land';
  const { section, body } = createAccordionSection('stage-terrain-sculpt', 'Terrain Sculpt', 'mountain', {
    badge: isLand ? 'Land' : undefined,
  });

  if (!isLand) {
    body.appendChild(el('div', 'insp-note', 'Switch this stage ground to a 33x33 sculptable heightmap (ALND).'));
    const enableBtn = createIconButton('mountain', {
      id: 'enable-land-btn',
      label: 'Enable Sculptable Land',
      className: 'solid teal-on',
      iconSize: 13,
    });
    enableBtn.onclick = () => host.enableSculptableLand();
    body.appendChild(enableBtn);
    return section;
  }

  const brush = host.getSculptBrush();
  body.appendChild(
    el('div', 'insp-note', `ALND ${ground.config.gridX}x${ground.config.gridZ} grid (${ground.config.cellSize} m/cell). Drag on viewport terrain when brush is active.`),
  );

  const modeRow = el('div', 'insp-row');
  modeRow.appendChild(el('span', 'field-label', 'Brush'));
  const modeSel = document.createElement('select');
  modeSel.id = 'sculpt-mode-select';
  const activeMode = brush.active ? brush.mode : 'off';
  for (const item of SCULPT_MODE_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = item.value;
    opt.textContent = item.label;
    if (item.value === activeMode) opt.selected = true;
    modeSel.appendChild(opt);
  }
  modeSel.onchange = () => {
    const cur = host.getSculptBrush();
    if (modeSel.value === 'off') {
      host.setSculptBrush({ ...cur, active: false });
    } else {
      host.setSculptBrush({ ...cur, active: true, mode: modeSel.value as StudioSculptBrushState['mode'] });
    }
  };
  modeRow.appendChild(modeSel);
  body.appendChild(modeRow);

  const radRow = el('div', 'sculpt-slider-row');
  const radVal = el('span', 'sculpt-slider-val', `${brush.radiusM.toFixed(1)}m`);
  const radIn = document.createElement('input');
  radIn.id = 'sculpt-radius-slider';
  radIn.type = 'range';
  radIn.min = '1';
  radIn.max = '32';
  radIn.step = '0.5';
  radIn.value = String(brush.radiusM);
  radIn.oninput = () => {
    radVal.textContent = `${Number(radIn.value).toFixed(1)}m`;
  };
  radIn.onchange = () => {
    const cur = host.getSculptBrush();
    host.setSculptBrush({ ...cur, radiusM: clampNum(Number(radIn.value), 1, 32) });
  };
  radRow.append(el('span', 'field-label', 'Radius'), radIn, radVal);
  body.appendChild(radRow);

  if (brush.active && brush.mode === 'paintSplat') {
    body.appendChild(el('div', 'vec3-group-label', 'Splat Palette'));
    const grid = el('div', 'splat-swatch-grid');
    const selectedSplat = brush.splatIndex ?? 0;
    for (let i = 0; i < DEFAULT_SPLAT_PALETTE.length; i++) {
      const entry = DEFAULT_SPLAT_PALETTE[i]!;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `splat-slot-${entry.index}`;
      btn.className = entry.index === selectedSplat ? 'splat-swatch-btn is-active' : 'splat-swatch-btn';
      const dot = el('span', 'splat-swatch-dot');
      dot.style.backgroundColor = rgbToHex(entry.fallbackColor);
      btn.append(dot, el('span', undefined, ground.config.splatPalette[entry.index]?.name ?? entry.name));
      btn.onclick = () => {
        const cur = host.getSculptBrush();
        host.setSculptBrush({ ...cur, active: true, mode: 'paintSplat', splatIndex: entry.index });
      };
      grid.appendChild(btn);
    }
    body.appendChild(grid);
    return section;
  }

  if (brush.active && brush.mode === 'scatter') {
    const presetRow = el('div', 'insp-row');
    presetRow.appendChild(el('span', 'field-label', 'Nature'));
    const presetSel = document.createElement('select');
    presetSel.id = 'scatter-preset-select';
    const presets = NATURE_SCATTER_PRESETS.length > 0
      ? NATURE_SCATTER_PRESETS
      : ([
          { id: 'trees', label: 'Trees' },
          { id: 'bushes', label: 'Bushes' },
          { id: 'rocks', label: 'Rocks' },
        ] as const);
    const activePreset = brush.scatterPreset ?? 'trees';
    for (const p of presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      if (p.id === activePreset) opt.selected = true;
      presetSel.appendChild(opt);
    }
    presetSel.onchange = () => {
      const cur = host.getSculptBrush();
      host.setSculptBrush({ ...cur, active: true, mode: 'scatter', scatterPreset: presetSel.value as 'trees' | 'bushes' | 'rocks' });
    };
    presetRow.appendChild(presetSel);
    body.appendChild(presetRow);

    const countRow = el('div', 'insp-row');
    countRow.appendChild(el('span', 'field-label', 'Count'));
    const countIn = document.createElement('input');
    countIn.id = 'scatter-count-input';
    countIn.type = 'number';
    countIn.min = '1';
    countIn.max = '24';
    countIn.step = '1';
    countIn.value = String(brush.scatterCount ?? 6);
    bindNumberField(countIn, (parsed) => {
      const nextCount = Math.trunc(clampNum(parsed, 1, 24));
      host.setSculptBrush({ ...host.getSculptBrush(), active: true, mode: 'scatter', scatterCount: nextCount });
      return nextCount;
    });
    countRow.appendChild(countIn);
    body.appendChild(countRow);
    return section;
  }

  const strRow = el('div', 'sculpt-slider-row');
  const strVal = el('span', 'sculpt-slider-val', brush.strength.toFixed(2));
  const strIn = document.createElement('input');
  strIn.id = 'sculpt-strength-slider';
  strIn.type = 'range';
  strIn.min = '0.05';
  strIn.max = '2';
  strIn.step = '0.05';
  strIn.value = String(brush.strength);
  strIn.oninput = () => {
    strVal.textContent = Number(strIn.value).toFixed(2);
  };
  strIn.onchange = () => {
    const cur = host.getSculptBrush();
    host.setSculptBrush({ ...cur, strength: clampNum(Number(strIn.value), 0.05, 2) });
  };
  strRow.append(el('span', 'field-label', 'Strength'), strIn, strVal);
  body.appendChild(strRow);

  const flatRow = el('div', 'insp-row');
  flatRow.appendChild(el('span', 'field-label', 'Flatten Y'));
  const flatIn = document.createElement('input');
  flatIn.id = 'sculpt-target-y-input';
  flatIn.type = 'number';
  flatIn.min = '-64';
  flatIn.max = '128';
  flatIn.step = '0.25';
  flatIn.value = String(brush.targetHeight);
  bindNumberField(flatIn, (n) => {
    host.setSculptBrush({ ...host.getSculptBrush(), targetHeight: clampNum(n, -64, 128) });
  });
  flatRow.appendChild(flatIn);
  body.appendChild(flatRow);

  return section;
}

/** Builds the POIM custom mesh inspector section for physics shape and material slot 0 overrides. */
export function buildPoimMeshSection(
  host: StudioPanelHost,
  node: DocNode,
  comp: PoimMeshComponent,
): HTMLElement {
  const { section, body } = createAccordionSection('poim-mesh', 'Custom Mesh (POIM)', 'cube');

  const rawBlob = host.store.blobs.get(comp.assetHash);
  let statsText = `Blob missing (${comp.assetHash.slice(0, 12)})`;
  if (rawBlob) {
    try {
      const decoded = decodePoimBlob(rawBlob);
      const verts = decoded.positions.length / 3;
      const tris = decoded.indices.length / 3;
      statsText = `${decoded.name} · ${verts} verts · ${tris} tris · #${comp.assetHash.slice(0, 8)}`;
    } catch {
      statsText = `Invalid POIM blob (#${comp.assetHash.slice(0, 8)})`;
    }
  }
  const statsEl = el('div', 'insp-note poim-stats', statsText);
  body.appendChild(statsEl);

  const patchPoim = (updater: (cur: PoimMeshComponent) => PoimMeshComponent, label: string) => {
    const curNode = host.store.activeDoc.nodes[node.id] ?? node;
    const nextComps = curNode.components.map((c) => (c.kind === 'poimMesh' ? updater(c as PoimMeshComponent) : c));
    host.store.updateNode(node.id, { components: nextComps }, label);
    host.renderer.invalidateScene();
  };

  const physRow = el('div', 'insp-row');
  physRow.appendChild(el('span', 'field-label', 'Physics'));
  const physSel = document.createElement('select');
  physSel.id = 'poim-physics-select';
  for (const sh of PHYSICS_SHAPES) {
    const opt = document.createElement('option');
    opt.value = sh;
    opt.textContent = sh;
    if (sh === comp.physicsShape) opt.selected = true;
    physSel.appendChild(opt);
  }
  physSel.onchange = () => {
    patchPoim((cur) => ({ ...cur, physicsShape: physSel.value as PoimMeshComponent['physicsShape'] }), 'Change POIM physics shape');
  };
  physRow.appendChild(physSel);
  body.appendChild(physRow);

  const dblLbl = el('label', 'insp-check-row');
  const dblIn = document.createElement('input');
  dblIn.id = 'poim-double-sided-check';
  dblIn.type = 'checkbox';
  dblIn.checked = Boolean(comp.doubleSided);
  dblIn.onchange = () => {
    patchPoim((cur) => ({ ...cur, doubleSided: dblIn.checked }), 'Toggle POIM double-sided');
  };
  dblLbl.append(dblIn, el('span', undefined, 'Double-sided'));
  body.appendChild(dblLbl);

  const mat0 = comp.materialOverrides?.[0] ?? {};
  type Mat0Slot = NonNullable<PoimMeshComponent['materialOverrides']>[number];
  const patchMat0 = (patch: Partial<Mat0Slot>, label: string) => {
    patchPoim((cur) => {
      const prevOverrides = cur.materialOverrides ?? {};
      const nextSlot: Mat0Slot = { ...(prevOverrides[0] ?? {}), ...patch };
      if ('textureSha' in patch && patch.textureSha === undefined) delete nextSlot.textureSha;
      if ('textureArchive' in patch && patch.textureArchive === undefined) delete nextSlot.textureArchive;
      if ('textureRecord' in patch && patch.textureRecord === undefined) delete nextSlot.textureRecord;
      return {
        ...cur,
        materialOverrides: {
          ...prevOverrides,
          0: nextSlot,
        },
      };
    }, label);
  };

  body.appendChild(el('div', 'vec3-group-label', 'Material Slot 0 Override'));

  if (mat0.textureSha) {
    const embRow = el('div', 'poim-tex-embedded-row');
    const pill = el('span', 'poim-tex-pill', `Embedded: #${mat0.textureSha.slice(0, 8)}`);
    pill.id = 'poim-embedded-tex-pill';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.id = 'poim-clear-embedded-btn';
    clearBtn.className = 'mini-btn danger-btn';
    clearBtn.textContent = 'Clear Embedded';
    clearBtn.onclick = () => {
      patchMat0({ textureSha: undefined }, 'Clear POIM embedded texture');
    };
    embRow.append(pill, clearBtn);
    body.appendChild(embRow);
  }

  const latestMat0 = (): Mat0Slot => {
    const cur = (host.store.activeDoc.nodes[node.id] ?? node).components.find((c) => c.kind === 'poimMesh');
    return (cur as PoimMeshComponent | undefined)?.materialOverrides?.[0] ?? {};
  };
  // A blank field keeps the stored value, and record 0 is a real record.
  const texField = (input: HTMLInputElement, stored: number | undefined, fallback: number, max: number): number =>
    Math.trunc(clampNum(readNumber(input.value) ?? stored ?? fallback, 0, max));

  const texPresetRow = el('div', 'insp-row');
  texPresetRow.appendChild(el('span', 'field-label', 'Texture'));
  const texPresetSel = document.createElement('select');
  texPresetSel.id = 'poim-tex-preset-select';
  const curPresetId =
    mat0.textureArchive !== undefined && mat0.textureRecord !== undefined
      ? (POIM_TEX_PRESETS.find((p) => p.archive === mat0.textureArchive && p.record === mat0.textureRecord)?.id ?? 'custom')
      : 'default';
  for (const p of POIM_TEX_PRESETS) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    if (p.id === curPresetId) opt.selected = true;
    texPresetSel.appendChild(opt);
  }
  const texInputsRow = el('div', 'insp-split-2');
  const archWrap = el('label', 'num-field');
  archWrap.appendChild(el('span', undefined, 'Archive'));
  const archIn = document.createElement('input');
  archIn.id = 'poim-tex-archive';
  archIn.type = 'number';
  archIn.min = '0';
  archIn.max = '999';
  archIn.step = '1';
  archIn.value = mat0.textureArchive !== undefined ? String(mat0.textureArchive) : '';
  archIn.placeholder = '74';
  archWrap.appendChild(archIn);

  const recWrap = el('label', 'num-field');
  recWrap.appendChild(el('span', undefined, 'Record'));
  const recIn = document.createElement('input');
  recIn.id = 'poim-tex-record';
  recIn.type = 'number';
  recIn.min = '0';
  recIn.max = '255';
  recIn.step = '1';
  recIn.value = mat0.textureRecord !== undefined ? String(mat0.textureRecord) : '';
  recIn.placeholder = '2';
  recWrap.appendChild(recIn);
  texInputsRow.append(archWrap, recWrap);

  texPresetSel.onchange = () => {
    const chosen = POIM_TEX_PRESETS.find((p) => p.id === texPresetSel.value);
    if (!chosen || chosen.id === 'default') {
      archIn.value = '';
      recIn.value = '';
      patchMat0({ textureSha: undefined, textureArchive: undefined, textureRecord: undefined }, 'Reset POIM texture');
    } else if (chosen.id === 'custom') {
      const nextA = texField(archIn, latestMat0().textureArchive, 74, 999);
      const nextR = texField(recIn, latestMat0().textureRecord, 2, 255);
      archIn.value = String(nextA);
      recIn.value = String(nextR);
      patchMat0({ textureSha: undefined, textureArchive: nextA, textureRecord: nextR }, 'Set POIM classic texture');
    } else {
      archIn.value = String(chosen.archive!);
      recIn.value = String(chosen.record!);
      patchMat0({ textureSha: undefined, textureArchive: chosen.archive, textureRecord: chosen.record }, 'Set POIM classic texture');
    }
  };
  const applyCustomClassicTex = () => {
    const nextA = texField(archIn, latestMat0().textureArchive, 74, 999);
    const nextR = texField(recIn, latestMat0().textureRecord, 2, 255);
    archIn.value = String(nextA);
    recIn.value = String(nextR);
    patchMat0({ textureSha: undefined, textureArchive: nextA, textureRecord: nextR }, 'Set POIM classic texture');
  };
  archIn.onchange = applyCustomClassicTex;
  recIn.onchange = applyCustomClassicTex;

  texPresetRow.appendChild(texPresetSel);
  body.append(texPresetRow, texInputsRow);

  const tintRow = el('div', 'insp-row');
  tintRow.appendChild(el('span', 'field-label', 'Tint'));
  const tintWrap = el('div', 'insp-color-row');
  const tintIn = document.createElement('input');
  tintIn.id = 'poim-mat0-tint';
  tintIn.type = 'color';
  tintIn.value = rgbToHex(mat0.tint ?? [1, 1, 1]);
  const tintHex = el('span', 'insp-color-hex', tintIn.value);
  tintIn.onchange = () => {
    tintHex.textContent = tintIn.value.toLowerCase();
    patchMat0({ tint: hexToRgb(tintIn.value, [1, 1, 1]) }, 'Set POIM material tint');
  };
  tintWrap.append(tintIn, tintHex);
  tintRow.appendChild(tintWrap);
  body.appendChild(tintRow);

  const alphaCur = mat0.alpha ?? 1;
  const alphaRow = el('div', 'sculpt-slider-row');
  const alphaVal = el('span', 'sculpt-slider-val', alphaCur.toFixed(2));
  const alphaIn = document.createElement('input');
  alphaIn.id = 'poim-mat0-alpha';
  alphaIn.type = 'range';
  alphaIn.min = '0.05';
  alphaIn.max = '1';
  alphaIn.step = '0.05';
  alphaIn.value = String(alphaCur);
  alphaIn.oninput = () => {
    alphaVal.textContent = Number(alphaIn.value).toFixed(2);
  };
  alphaIn.onchange = () => {
    patchMat0({ alpha: clampNum(Number(alphaIn.value), 0.05, 1) }, 'Set POIM material alpha');
  };
  alphaRow.append(el('span', 'field-label', 'Alpha'), alphaIn, alphaVal);
  body.appendChild(alphaRow);

  const emiCur = mat0.emissive ?? 0;
  const emiRow = el('div', 'sculpt-slider-row');
  const emiVal = el('span', 'sculpt-slider-val', emiCur.toFixed(2));
  const emiIn = document.createElement('input');
  emiIn.id = 'poim-mat0-emissive';
  emiIn.type = 'range';
  emiIn.min = '0';
  emiIn.max = '2';
  emiIn.step = '0.05';
  emiIn.value = String(emiCur);
  emiIn.oninput = () => {
    emiVal.textContent = Number(emiIn.value).toFixed(2);
  };
  emiIn.onchange = () => {
    patchMat0({ emissive: clampNum(Number(emiIn.value), 0, 2) }, 'Set POIM material emissive');
  };
  emiRow.append(el('span', 'field-label', 'Emissive'), emiIn, emiVal);
  body.appendChild(emiRow);

  return section;
}
