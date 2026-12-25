import { CLASSIC_SOUND_ID_MAX, listNamedSounds, lookupSoundName } from '@astrolabe/core';
import { playSoundPreview } from '../audio/soundEngine.ts';
import { readNumber } from './numberField.ts';
import type { StudioPanelHost } from './types.ts';

function normalizeSoundId(raw: number, fallback: number): number {
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(0, Math.round(raw));
}

/** Creates a DOM-only DAGGER.SND picker row with search filter, catalog select, numeric ID, and preview button. */
export function createSoundPickerRow(
  host: StudioPanelHost,
  opts: {
    soundIndex: number;
    label?: string;
    idPrefix: string;
    /** Highest ID the edited field can hold. */
    max?: number;
    onChange: (soundIndex: number, soundName: string) => void;
  },
): HTMLElement {
  const labelText = opts.label ?? 'Sound';
  let currentId = normalizeSoundId(opts.soundIndex, 0);
  const maxId = opts.max ?? CLASSIC_SOUND_ID_MAX;

  const row = document.createElement('div');
  row.className = 'insp-row sound-picker-row';
  row.id = `${opts.idPrefix}-row`;

  const lbl = document.createElement('span');
  lbl.className = 'field-label';
  lbl.textContent = labelText;

  const controls = document.createElement('div');
  controls.className = 'sound-picker-controls';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.id = `${opts.idPrefix}-search`;
  searchInput.className = 'sound-picker-search';
  searchInput.placeholder = 'Filter sounds...';
  searchInput.setAttribute('aria-label', `${labelText} filter`);

  const select = document.createElement('select');
  select.id = `${opts.idPrefix}-select`;
  select.className = 'sound-picker-select';
  select.setAttribute('aria-label', `${labelText} catalog`);

  const idRow = document.createElement('div');
  idRow.className = 'sound-picker-id-row';

  const idInput = document.createElement('input');
  idInput.type = 'number';
  idInput.id = `${opts.idPrefix}-id`;
  idInput.className = 'sound-picker-id';
  idInput.min = '0';
  idInput.max = String(maxId);
  idInput.step = '1';
  idInput.value = String(currentId);
  idInput.setAttribute('aria-label', `${labelText} ID`);

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.id = `${opts.idPrefix}-preview-btn`;
  previewBtn.className = 'solid sound-picker-preview-btn';
  previewBtn.textContent = 'Preview';
  previewBtn.title = `Preview ${labelText}`;

  const searchCatalog = (query: string) => {
    const trimmed = query.trim();
    if (host.assets && typeof host.assets.listSoundCatalog === 'function') {
      return host.assets.listSoundCatalog(trimmed || undefined);
    }
    return listNamedSounds(trimmed || undefined);
  };

  const listCatalog = (query: string) => searchCatalog(query).filter((entry) => entry.id <= maxId);

  const rebuildOptions = (query: string) => {
    const entries = listCatalog(query);
    const trimmed = query.trim();
    const frag = document.createDocumentFragment();
    const hasCurrent = entries.some((entry) => entry.id === currentId);

    if (!trimmed && !hasCurrent) {
      const customOpt = document.createElement('option');
      customOpt.value = String(currentId);
      customOpt.textContent = `${currentId}: ${lookupSoundName(currentId)}`;
      customOpt.selected = true;
      frag.appendChild(customOpt);
    }

    for (const entry of entries) {
      const opt = document.createElement('option');
      opt.value = String(entry.id);
      opt.textContent = `${entry.id}: ${entry.name}`;
      if (entry.id === currentId) opt.selected = true;
      frag.appendChild(opt);
    }

    if (trimmed && entries.length === 0) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = 'No matching sounds';
      emptyOpt.disabled = true;
      emptyOpt.selected = true;
      frag.appendChild(emptyOpt);
    }

    select.replaceChildren(frag);
    if (hasCurrent || !trimmed) {
      select.value = String(currentId);
    } else if (entries.length > 0) {
      // Otherwise the first match looks chosen, and picking it sends no change.
      select.selectedIndex = -1;
    }
  };

  const commit = (rawId: number) => {
    const nextId = Math.min(maxId, normalizeSoundId(rawId, currentId));
    currentId = nextId;
    idInput.value = String(nextId);
    rebuildOptions(searchInput.value);
    opts.onChange(nextId, lookupSoundName(nextId));
  };

  searchInput.addEventListener('input', () => {
    rebuildOptions(searchInput.value);
  });
  searchInput.addEventListener('change', () => {
    rebuildOptions(searchInput.value);
  });

  select.addEventListener('change', () => {
    if (select.value === '') return;
    commit(Number(select.value));
  });

  idInput.addEventListener('change', () => {
    const typed = readNumber(idInput.value);
    if (typed === null) idInput.value = String(currentId);
    else commit(typed);
  });

  previewBtn.addEventListener('click', () => {
    playSoundPreview(currentId, host.assets);
  });

  rebuildOptions('');
  idRow.append(idInput, previewBtn);
  controls.append(searchInput, select, idRow);
  row.append(lbl, controls);
  return row;
}
