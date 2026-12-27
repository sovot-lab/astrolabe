import type { StageAmbientZone, StageFog, Vec3 } from '@astrolabe/core';
import { clampNum, el } from '../app/dom.ts';
import { createAccordionSection } from './accordion.ts';
import { createIconButton } from './icons.ts';
import { bindNumberField } from './numberField.ts';
import { hexToRgb } from '../render/markerThemes.ts';
import type { StudioPanelHost } from './types.ts';

const FOG_MODES: readonly StageFog['mode'][] = ['off', 'linear', 'exp', 'exp2'];
const ZONE_SHAPES: readonly StageAmbientZone['shape'][] = ['box', 'sphere'];
const SFX_DATALIST_ID = 'ambient-zone-sfx-catalog';

function rgbToHex(rgb: readonly [number, number, number]): string {
  const byte = (v: number) => Math.round(clampNum(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
}

function cloneZone(z: StageAmbientZone): StageAmbientZone {
  return {
    ...z,
    center: [...z.center] as Vec3,
    halfExtents: z.halfExtents ? ([...z.halfExtents] as Vec3) : undefined,
    fogOverride: z.fogOverride ? { ...z.fogOverride, color: [...z.fogOverride.color] as Vec3 } : undefined,
    lightOverride: z.lightOverride
      ? {
          ...z.lightOverride,
          ...(z.lightOverride.ambientColor ? { ambientColor: [...z.lightOverride.ambientColor] as Vec3 } : {}),
        }
      : undefined,
  };
}

function defaultFogOverride(base?: StageFog): StageFog {
  return base
    ? { ...base, color: [...base.color] as Vec3 }
    : { mode: 'off', color: [0.35, 0.4, 0.48], start: 8, end: 80, density: 0.02, excludeSky: true };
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

/** Builds the Ambient Zones accordion for editing stage audio and fog override volumes. */
export function buildAmbientZonesSection(host: StudioPanelHost): HTMLElement {
  const getZones = (): StageAmbientZone[] =>
    (host.getStagesSnapshot().currentStage.environment.atmosphere.ambientZones ?? []).map(cloneZone);

  const commitZones = (next: StageAmbientZone[]): void => {
    if (host.updateStageAmbientZones) {
      host.updateStageAmbientZones(next);
      return;
    }
    host.store.transactStage('Update ambient zones', (draft) => {
      draft.environment.atmosphere.ambientZones = next.length > 0 ? next : undefined;
    });
    host.syncUi();
  };

  const zones = getZones();
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.id = 'add-ambient-zone-btn';
  addBtn.className = 'mini-btn';
  addBtn.textContent = '+';
  addBtn.title = 'Add Ambient Zone';
  addBtn.onclick = () => {
    const current = getZones();
    const baseKey = `zone-${current.length + 1}`;
    const existingKeys = new Set(current.map((z) => z.key));
    let key = baseKey;
    let suffix = 1;
    while (existingKeys.has(key)) {
      key = `${baseKey}-${suffix++}`;
    }
    current.push({
      key,
      shape: 'box',
      center: [0, 0, 0],
      halfExtents: [8, 4, 8],
      falloffMeters: 2,
      fogOverride: defaultFogOverride(),
    });
    commitZones(current);
  };

  const { section, body } = createAccordionSection('stage-ambient-zones', 'Ambient Zones', 'compass', {
    badge: String(zones.length),
    headerAction: addBtn,
  });

  if (zones.length === 0) {
    body.appendChild(el('div', 'insp-note', 'No ambient zones in this stage. Add a box or sphere to override fog, ambient sound, or music.'));
    return section;
  }

  const list = el('div', 'zone-list');
  const sfxCatalog = host.assets?.listSoundCatalog?.() ?? [];
  if (sfxCatalog.length > 0) {
    const datalist = document.createElement('datalist');
    datalist.id = SFX_DATALIST_ID;
    for (const entry of sfxCatalog.slice(0, 80)) {
      const opt = document.createElement('option');
      opt.value = entry.name;
      opt.label = `#${entry.id} ${entry.category}`;
      datalist.appendChild(opt);
    }
    list.appendChild(datalist);
  }
  const patchZone = (index: number, updater: (cur: StageAmbientZone) => StageAmbientZone) => {
    const next = getZones().map((z, i) => (i === index ? updater(z) : z));
    commitZones(next);
  };

  zones.forEach((zone, index) => {
    const card = el('div', 'zone-card');
    card.dataset.zoneKey = zone.key;
    card.dataset.zoneIndex = String(index);

    const head = el('div', 'zone-card-head');

    const keyIn = document.createElement('input');
    keyIn.type = 'text';
    keyIn.className = 'zone-key-input';
    keyIn.value = zone.key;
    keyIn.placeholder = 'zone-key';
    keyIn.onchange = () => {
      const current = getZones();
      const kept = current[index]?.key ?? zone.key;
      let nextKey = keyIn.value.trim() || kept;
      if (current.some((z, i) => i !== index && z.key === nextKey)) {
        host.showToast(`Another zone already uses the key '${nextKey}'`);
        nextKey = kept;
      }
      keyIn.value = nextKey;
      if (nextKey === kept) return;
      patchZone(index, (cur) => ({ ...cur, key: nextKey }));
    };

    const shapeSel = document.createElement('select');
    shapeSel.className = 'zone-shape-select';
    for (const s of ZONE_SHAPES) {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = s;
      if (s === zone.shape) opt.selected = true;
      shapeSel.appendChild(opt);
    }
    shapeSel.onchange = () => {
      const nextShape = shapeSel.value as StageAmbientZone['shape'];
      patchZone(index, (cur) =>
        nextShape === 'sphere'
          ? { ...cur, shape: 'sphere', radius: cur.radius ?? 8, halfExtents: undefined }
          : { ...cur, shape: 'box', halfExtents: cur.halfExtents ?? [8, 4, 8], radius: undefined },
      );
    };

    const rmBtn = createIconButton('trash', {
      title: 'Remove zone',
      className: 'mini-btn danger-btn zone-remove-btn',
      iconSize: 13,
    });
    rmBtn.onclick = () => {
      const next = getZones().filter((_, i) => i !== index);
      commitZones(next);
    };
    head.append(keyIn, shapeSel, rmBtn);
    card.appendChild(head);

    card.appendChild(el('div', 'vec3-group-label', 'Center (m)'));
    const centerRow = el('div', 'vec3-row');
    centerRow.append(
      makeAxisField('X', 'axis-x', zone.center[0], 0.5, (v) => patchZone(index, (cur) => ({ ...cur, center: [v, cur.center[1], cur.center[2]] })), { className: 'zone-center-x' }),
      makeAxisField('Y', 'axis-y', zone.center[1], 0.5, (v) => patchZone(index, (cur) => ({ ...cur, center: [cur.center[0], v, cur.center[2]] })), { className: 'zone-center-y' }),
      makeAxisField('Z', 'axis-z', zone.center[2], 0.5, (v) => patchZone(index, (cur) => ({ ...cur, center: [cur.center[0], cur.center[1], v] })), { className: 'zone-center-z' }),
    );
    card.appendChild(centerRow);

    if (zone.shape === 'box') {
      const he = zone.halfExtents ?? [8, 4, 8];
      card.appendChild(el('div', 'vec3-group-label', 'Half Extents (m)'));
      const heRow = el('div', 'vec3-row');
      heRow.append(
        makeAxisField('X', 'axis-x', he[0], 0.5, (v) => patchZone(index, (cur) => ({ ...cur, halfExtents: [v, cur.halfExtents?.[1] ?? 4, cur.halfExtents?.[2] ?? 8] })), { min: 0.5, max: 512, className: 'zone-half-x' }),
        makeAxisField('Y', 'axis-y', he[1], 0.5, (v) => patchZone(index, (cur) => ({ ...cur, halfExtents: [cur.halfExtents?.[0] ?? 8, v, cur.halfExtents?.[2] ?? 8] })), { min: 0.5, max: 256, className: 'zone-half-y' }),
        makeAxisField('Z', 'axis-z', he[2], 0.5, (v) => patchZone(index, (cur) => ({ ...cur, halfExtents: [cur.halfExtents?.[0] ?? 8, cur.halfExtents?.[1] ?? 4, v] })), { min: 0.5, max: 512, className: 'zone-half-z' }),
      );
      card.appendChild(heRow);

      const falloffRow = el('div', 'insp-row');
      falloffRow.appendChild(el('span', 'field-label', 'Falloff (m)'));
      const falloffIn = document.createElement('input');
      falloffIn.type = 'number';
      falloffIn.className = 'zone-falloff-input';
      falloffIn.min = '0';
      falloffIn.max = '64';
      falloffIn.step = '0.5';
      falloffIn.value = String(Number((zone.falloffMeters ?? 0).toFixed(2)));
      bindNumberField(falloffIn, (parsed) => {
        const nextF = Number(clampNum(parsed, 0, 64).toFixed(2));
        patchZone(index, (cur) => ({ ...cur, falloffMeters: nextF }));
        return nextF;
      });
      falloffRow.appendChild(falloffIn);
      card.appendChild(falloffRow);
    } else {
      const dimsRow = el('div', 'insp-split-2');
      const radWrap = el('label', 'num-field');
      radWrap.appendChild(el('span', undefined, 'Radius (m)'));
      const radIn = document.createElement('input');
      radIn.type = 'number';
      radIn.className = 'zone-radius-input';
      radIn.min = '0.5';
      radIn.max = '512';
      radIn.step = '0.5';
      radIn.value = String(Number((zone.radius ?? 8).toFixed(2)));
      bindNumberField(radIn, (parsed) => {
        const nextR = Number(clampNum(parsed, 0.5, 512).toFixed(2));
        patchZone(index, (cur) => ({ ...cur, radius: nextR }));
        return nextR;
      });
      radWrap.appendChild(radIn);

      const falloffWrap = el('label', 'num-field');
      falloffWrap.appendChild(el('span', undefined, 'Falloff (m)'));
      const falloffIn = document.createElement('input');
      falloffIn.type = 'number';
      falloffIn.className = 'zone-falloff-input';
      falloffIn.min = '0';
      falloffIn.max = '64';
      falloffIn.step = '0.5';
      falloffIn.value = String(Number((zone.falloffMeters ?? 0).toFixed(2)));
      bindNumberField(falloffIn, (parsed) => {
        const nextF = Number(clampNum(parsed, 0, 64).toFixed(2));
        patchZone(index, (cur) => ({ ...cur, falloffMeters: nextF }));
        return nextF;
      });
      falloffWrap.appendChild(falloffIn);
      dimsRow.append(radWrap, falloffWrap);
      card.appendChild(dimsRow);
    }

    const audioRow = el('div', 'insp-split-2');
    const soundWrap = el('label', 'num-field');
    soundWrap.appendChild(el('span', undefined, 'Ambient SFX'));
    const soundIn = document.createElement('input');
    soundIn.type = 'text';
    soundIn.className = 'zone-ambient-sound-input';
    soundIn.placeholder = 'Optional sound';
    soundIn.value = zone.ambientSound ?? '';
    if (sfxCatalog.length > 0) soundIn.setAttribute('list', SFX_DATALIST_ID);
    soundIn.onchange = () => patchZone(index, (cur) => ({ ...cur, ambientSound: soundIn.value.trim() || undefined }));
    soundWrap.appendChild(soundIn);

    const musicWrap = el('label', 'num-field');
    musicWrap.appendChild(el('span', undefined, 'Music Track'));
    const musicIn = document.createElement('input');
    musicIn.type = 'text';
    musicIn.className = 'zone-music-track-input';
    musicIn.placeholder = 'Optional track';
    musicIn.value = zone.musicTrack ?? '';
    musicIn.onchange = () => patchZone(index, (cur) => ({ ...cur, musicTrack: musicIn.value.trim() || undefined }));
    musicWrap.appendChild(musicIn);
    audioRow.append(soundWrap, musicWrap);
    card.appendChild(audioRow);

    const fog = defaultFogOverride(zone.fogOverride);
    const fogRow = el('div', 'zone-fog-grid');

    const fogModeWrap = el('label', 'num-field');
    fogModeWrap.appendChild(el('span', undefined, 'Fog Mode'));
    const fogModeSel = document.createElement('select');
    fogModeSel.className = 'zone-fog-mode-select';
    for (const m of FOG_MODES) {
      const opt = document.createElement('option');
      opt.value = m;
      opt.textContent = m;
      if (m === fog.mode) opt.selected = true;
      fogModeSel.appendChild(opt);
    }
    fogModeSel.onchange = () => {
      const nextMode = fogModeSel.value as StageFog['mode'];
      patchZone(index, (cur) => ({
        ...cur,
        fogOverride: { ...defaultFogOverride(cur.fogOverride), mode: nextMode },
      }));
    };
    fogModeWrap.appendChild(fogModeSel);

    const fogDensityWrap = el('label', 'num-field');
    fogDensityWrap.appendChild(el('span', undefined, 'Density'));
    const fogDensityIn = document.createElement('input');
    fogDensityIn.type = 'number';
    fogDensityIn.className = 'zone-fog-density-input';
    fogDensityIn.min = '0';
    fogDensityIn.max = '1';
    fogDensityIn.step = '0.005';
    fogDensityIn.value = String(Number(fog.density.toFixed(3)));
    bindNumberField(fogDensityIn, (parsed) => {
      const nextD = Number(clampNum(parsed, 0, 1).toFixed(3));
      patchZone(index, (cur) => ({
        ...cur,
        fogOverride: { ...defaultFogOverride(cur.fogOverride), density: nextD },
      }));
      return nextD;
    });
    fogDensityWrap.appendChild(fogDensityIn);

    const fogColorWrap = el('label', 'num-field zone-fog-color-field');
    fogColorWrap.appendChild(el('span', undefined, 'Color'));
    const fogColorIn = document.createElement('input');
    fogColorIn.type = 'color';
    fogColorIn.className = 'zone-fog-color-input';
    fogColorIn.value = rgbToHex(fog.color);
    fogColorIn.title = fogColorIn.value;
    fogColorIn.onchange = () => {
      fogColorIn.title = fogColorIn.value.toLowerCase();
      patchZone(index, (cur) => ({
        ...cur,
        fogOverride: { ...defaultFogOverride(cur.fogOverride), color: hexToRgb(fogColorIn.value, [0.5, 0.55, 0.6]) },
      }));
    };
    fogColorWrap.appendChild(fogColorIn);

    fogRow.append(fogModeWrap, fogDensityWrap, fogColorWrap);
    card.appendChild(fogRow);

    const light = zone.lightOverride;
    const lightRow = el('div', 'zone-fog-grid');
    const ambScaleWrap = el('label', 'num-field');
    ambScaleWrap.appendChild(el('span', undefined, 'Ambient'));
    const ambScaleIn = document.createElement('input');
    ambScaleIn.type = 'number';
    ambScaleIn.className = 'zone-light-ambient-input';
    ambScaleIn.min = '0';
    ambScaleIn.max = '2';
    ambScaleIn.step = '0.05';
    ambScaleIn.value = String(Number((light?.ambientScale ?? 1).toFixed(2)));
    bindNumberField(ambScaleIn, (parsed) => {
      const nextA = Number(clampNum(parsed, 0, 2).toFixed(2));
      patchZone(index, (cur) => ({
        ...cur,
        lightOverride: { ...(cur.lightOverride ?? {}), ambientScale: nextA },
      }));
      return nextA;
    });
    ambScaleWrap.appendChild(ambScaleIn);

    const sunScaleWrap = el('label', 'num-field');
    sunScaleWrap.appendChild(el('span', undefined, 'Sun'));
    const sunScaleIn = document.createElement('input');
    sunScaleIn.type = 'number';
    sunScaleIn.className = 'zone-light-sun-input';
    sunScaleIn.min = '0';
    sunScaleIn.max = '2';
    sunScaleIn.step = '0.05';
    sunScaleIn.value = String(Number((light?.sunScale ?? 1).toFixed(2)));
    bindNumberField(sunScaleIn, (parsed) => {
      const nextS = Number(clampNum(parsed, 0, 2).toFixed(2));
      patchZone(index, (cur) => ({
        ...cur,
        lightOverride: { ...(cur.lightOverride ?? {}), sunScale: nextS },
      }));
      return nextS;
    });
    sunScaleWrap.appendChild(sunScaleIn);

    const tintWrap = el('label', 'num-field zone-fog-color-field');
    tintWrap.appendChild(el('span', undefined, 'Tint'));
    const tintIn = document.createElement('input');
    tintIn.type = 'color';
    tintIn.className = 'zone-light-tint-input';
    tintIn.value = rgbToHex(light?.ambientColor ?? [0.08, 0.09, 0.12]);
    tintIn.title = tintIn.value;
    tintIn.onchange = () => {
      tintIn.title = tintIn.value.toLowerCase();
      patchZone(index, (cur) => ({
        ...cur,
        lightOverride: { ...(cur.lightOverride ?? {}), ambientColor: hexToRgb(tintIn.value, [0.08, 0.09, 0.12]) },
      }));
    };
    tintWrap.appendChild(tintIn);

    lightRow.append(ambScaleWrap, sunScaleWrap, tintWrap);
    card.appendChild(lightRow);

    list.appendChild(card);
  });

  body.appendChild(list);
  return section;
}
