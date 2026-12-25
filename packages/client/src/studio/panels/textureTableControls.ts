import {
  DUNGEON_TEXTURE_PRESETS,
  generateClassicDungeonTextureTable,
  matchDungeonTexturePreset,
  resolveStageDungeonTextureTable,
  VALID_DUNGEON_SLOT_ARCHIVES,
  VALID_SEWER_ARCHIVES,
} from '@astrolabe/spatial';
import { el } from '../app/dom.ts';
import { readNumber } from './numberField.ts';
import type { StudioPanelHost } from './types.ts';

const SLOT_LABELS = ['Wall 0', 'Wall 1', 'Floor 2', 'Trim 3', 'Vault 4', 'Sewer 5'] as const;

/** Renders preset dropdown, DFU Location-ID seed generator, and live 6-slot archive editor. */
export function buildTextureTableControls(
  host: StudioPanelHost,
  opts: { compact?: boolean; idPrefix?: string } = {},
): HTMLElement {
  const prefix = opts.idPrefix ?? 'tex-table';
  const doc = host.store.activeDoc;
  const curTable = [...resolveStageDungeonTextureTable(doc.stage)];
  const curPreset = matchDungeonTexturePreset(curTable);
  const mode = host.session.assetMode;

  const wrap = el('div', opts.compact ? 'tex-table-panel is-compact' : 'tex-table-panel');
  wrap.id = `${prefix}-panel`;

  const applyTable = (nextTable: number[]) => {
    host.store.updateStageMetadata({ textureTable: nextTable });
    host.renderer.invalidateScene();
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const presetRow = el('div', 'grid-meta-row');
  presetRow.appendChild(el('span', 'grid-meta-label', 'Preset'));
  const presetSel = document.createElement('select');
  presetSel.id = `${prefix}-preset-select`;
  presetSel.setAttribute('aria-label', 'Dungeon texture table preset');
  for (const preset of DUNGEON_TEXTURE_PRESETS) {
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    if (preset.id === curPreset) opt.selected = true;
    presetSel.appendChild(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = 'custom';
  customOpt.textContent = 'Custom 6-Slot';
  if (curPreset === 'custom') customOpt.selected = true;
  presetSel.appendChild(customOpt);
  presetSel.onchange = () => {
    const chosen = DUNGEON_TEXTURE_PRESETS.find((p) => p.id === presetSel.value);
    if (chosen) applyTable([...chosen.table]);
  };
  presetRow.appendChild(presetSel);
  wrap.appendChild(presetRow);

  const seedRow = el('div', 'tex-table-seed-row');
  const seedLabel = el('span', 'grid-meta-label', 'Loc ID');
  const seedIn = document.createElement('input');
  seedIn.id = `${prefix}-seed-input`;
  seedIn.type = 'number';
  seedIn.min = '0';
  seedIn.max = '65535';
  seedIn.step = '1';
  seedIn.value = String(Math.max(1, doc.stage.dungeonNumber || 18776));
  seedIn.setAttribute('aria-label', 'DFU location ID seed');
  const seedBtn = document.createElement('button');
  seedBtn.type = 'button';
  seedBtn.id = `${prefix}-seed-btn`;
  seedBtn.className = 'mini-btn';
  seedBtn.textContent = 'Seed';
  seedBtn.title = 'Generate classic DFU DungeonTextureTables values from Location ID';
  seedBtn.onclick = () => {
    const seed = Math.max(0, Math.round(readNumber(seedIn.value) ?? Math.max(1, doc.stage.dungeonNumber || 18776)));
    seedIn.value = String(seed);
    const table = generateClassicDungeonTextureTable(seed, doc.stage.worldClimate);
    applyTable(table);
    host.showToast(`Applied DFU texture table seed ${seed}`);
  };
  seedRow.append(seedLabel, seedIn, seedBtn);
  wrap.appendChild(seedRow);

  const grid = el('div', 'tex-table-grid');
  for (let slot = 0; slot < 6; slot++) {
    const card = el('div', 'tex-table-slot');
    const thumb = document.createElement('img');
    thumb.className = 'tex-table-thumb';
    thumb.alt = `${SLOT_LABELS[slot]} archive ${curTable[slot]}`;
    void host.assets.getTextureThumbnailUrl(curTable[slot]!, 0, mode, false).then((url) => {
      if (thumb.isConnected) thumb.src = url;
    });
    const sel = document.createElement('select');
    sel.id = `${prefix}-slot-${slot}`;
    sel.dataset.texSlot = String(slot);
    sel.setAttribute('aria-label', `${SLOT_LABELS[slot]} texture archive`);
    const choices = slot === 5 ? VALID_SEWER_ARCHIVES : VALID_DUNGEON_SLOT_ARCHIVES;
    for (const arch of choices) {
      const opt = document.createElement('option');
      opt.value = String(arch);
      opt.textContent = String(arch);
      if (arch === curTable[slot]) opt.selected = true;
      sel.appendChild(opt);
    }
    if (!choices.includes(curTable[slot]!)) {
      const cur = document.createElement('option');
      cur.value = String(curTable[slot]);
      cur.textContent = String(curTable[slot]);
      cur.selected = true;
      sel.appendChild(cur);
    }
    sel.onchange = () => {
      const next = [...curTable];
      next[slot] = Number(sel.value);
      applyTable(next);
    };
    card.append(thumb, el('span', 'tex-table-slot-lbl', SLOT_LABELS[slot]!), sel);
    grid.appendChild(card);
  }
  wrap.appendChild(grid);
  return wrap;
}
