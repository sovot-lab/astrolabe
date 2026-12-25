import type { ItemMatchMode, ItemRequirementSpec } from '@astrolabe/core';
import {
  WEAPON_FAMILIES,
  WEAPON_MATERIALS,
  WEAPON_TEMPLATES,
  weaponTemplateName,
  type WeaponFamilyId,
} from '@astrolabe/simulation';
import { clampNum, el } from '../app/dom.ts';
import { bindNumberField } from './numberField.ts';

const DEFAULT_TEMPLATE = WEAPON_TEMPLATES.Longsword;
const DEFAULT_FAMILY: WeaponFamilyId = 'western-sword';

const MODE_OPTIONS: ReadonlyArray<{ value: ItemMatchMode | ''; label: string }> = [
  { value: '', label: 'None' },
  { value: 'exact', label: 'Exact item' },
  { value: 'template', label: 'Template + material' },
  { value: 'family', label: 'Weapon family + material' },
];

export interface ItemSpecControlsOptions {
  /** Prefix for element IDs; omit for repeated rows, which get classes only. */
  idPrefix?: string;
  /** Offers the 'None' mode, which clears the spec. */
  allowNone: boolean;
  /** Shows the 'Consume on accept' checkbox (requirements only). */
  showConsume: boolean;
}

function field(labelText: string, control: HTMLElement, cls: string): HTMLElement {
  const row = el('div', `insp-row item-rule-row ${cls}`);
  row.append(el('span', 'field-label', labelText), control);
  return row;
}

function select(options: ReadonlyArray<{ value: string; label: string }>, selected: string, onChange: (v: string) => void): HTMLSelectElement {
  const sel = document.createElement('select');
  for (const o of options) {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.label;
    if (o.value === selected) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.onchange = () => onChange(sel.value);
  return sel;
}

function checkbox(labelText: string, checked: boolean, onChange: (v: boolean) => void): { wrap: HTMLLabelElement; input: HTMLInputElement } {
  const wrap = document.createElement('label');
  wrap.className = 'item-rule-check';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => onChange(input.checked);
  wrap.append(input, el('span', undefined, labelText));
  return { wrap, input };
}

/** A fresh spec for a mode, carrying over the shared flags, material, and count from the previous spec. */
export function specForMode(mode: ItemMatchMode, prev?: ItemRequirementSpec): ItemRequirementSpec {
  const shared: Partial<ItemRequirementSpec> = {};
  for (const key of ['material', 'count', 'allowEnchanted', 'allowDamaged', 'consume', 'label'] as const) {
    if (prev?.[key] !== undefined) (shared as Record<string, unknown>)[key] = prev[key];
  }
  if (mode === 'exact') return { ...shared, matchMode: 'exact', itemId: prev?.itemId ?? '' };
  if (mode === 'template') return { ...shared, matchMode: 'template', templateId: prev?.templateId ?? DEFAULT_TEMPLATE, itemGroup: 'Weapons' };
  return { ...shared, matchMode: 'family', familyId: prev?.familyId ?? DEFAULT_FAMILY };
}

/**
 * Builds the Direction 1 item matcher controls: match mode, exact ID, weapon template, weapon family,
 * material, count, and the condition, enchantment, quest-item, and consume checkboxes. Calls onChange with
 * the next spec (undefined for 'None') and rebuilds itself for the new mode.
 */
export function buildItemSpecControls(
  initial: ItemRequirementSpec | undefined,
  onChange: (next: ItemRequirementSpec | undefined) => void,
  opts: ItemSpecControlsOptions,
): HTMLElement {
  const root = el('div', 'item-rule-controls');
  if (opts.idPrefix) root.id = `${opts.idPrefix}-controls`;
  let spec = initial ? { ...initial } : undefined;
  const id = (suffix: string, node: HTMLElement) => {
    if (opts.idPrefix) node.id = `${opts.idPrefix}-${suffix}`;
    node.classList.add(`item-${suffix}`);
    return node;
  };
  const commit = (next: ItemRequirementSpec | undefined, rebuild = false) => {
    spec = next;
    onChange(next ? { ...next } : undefined);
    if (rebuild) render();
  };

  const render = () => {
    root.replaceChildren();
    const modes = opts.allowNone ? MODE_OPTIONS : MODE_OPTIONS.filter((m) => m.value !== '');
    root.appendChild(field('Match', id('match-mode-select', select(modes, spec?.matchMode ?? '', (v) => {
      commit(v ? specForMode(v as ItemMatchMode, spec) : undefined, true);
    })), 'item-rule-mode'));
    if (!spec) return;
    const cur = spec;

    if (cur.matchMode === 'exact') {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.placeholder = 'Item ID (quest item)';
      inp.value = cur.itemId ?? '';
      inp.onchange = () => commit({ ...spec!, itemId: inp.value.trim() });
      root.appendChild(field('Item ID', id('exact-id-input', inp), 'item-rule-exact'));
    } else if (cur.matchMode === 'template') {
      const options = Object.values(WEAPON_TEMPLATES).map((t) => ({ value: String(t), label: `${weaponTemplateName(t)} (${t})` }));
      root.appendChild(field('Template', id('template-select', select(options, String(cur.templateId ?? DEFAULT_TEMPLATE), (v) => {
        commit({ ...spec!, templateId: Number(v), itemGroup: spec!.itemGroup ?? 'Weapons' });
      })), 'item-rule-template'));
    } else {
      const options = (Object.keys(WEAPON_FAMILIES) as WeaponFamilyId[]).map((f) => ({ value: f, label: WEAPON_FAMILIES[f].label }));
      root.appendChild(field('Family', id('family-select', select(options, cur.familyId ?? DEFAULT_FAMILY, (v) => {
        commit({ ...spec!, familyId: v });
      })), 'item-rule-family'));
    }

    if (cur.matchMode !== 'exact') {
      const options = [{ value: '', label: 'Any' }, ...Object.entries(WEAPON_MATERIALS).map(([name, v]) => ({ value: String(v), label: name }))];
      root.appendChild(field('Material', id('material-select', select(options, cur.material === undefined ? '' : String(cur.material), (v) => {
        const next = { ...spec! };
        if (v === '') delete next.material;
        else next.material = Number(v);
        commit(next);
      })), 'item-rule-material'));
    }

    const count = document.createElement('input');
    count.type = 'number';
    count.min = '1';
    count.max = '999';
    count.step = '1';
    count.value = String(cur.count ?? 1);
    bindNumberField(count, (parsed) => {
      const n = Math.round(clampNum(parsed, 1, 999));
      commit({ ...spec!, count: n });
      return n;
    });
    root.appendChild(field('Count', id('count-input', count), 'item-rule-count'));

    const checks = el('div', 'item-rule-checks');
    const damaged = checkbox('Any condition/durability', cur.allowDamaged ?? true, (v) => commit({ ...spec!, allowDamaged: v }));
    const enchanted = checkbox('Allow enchanted', cur.allowEnchanted ?? false, (v) => commit({ ...spec!, allowEnchanted: v }));
    const quest = checkbox('Allow quest items', cur.allowQuestItems ?? cur.matchMode === 'exact', (v) => commit({ ...spec!, allowQuestItems: v }));
    id('allow-damaged', damaged.input);
    id('allow-enchanted', enchanted.input);
    id('allow-quest', quest.input);
    checks.append(damaged.wrap, enchanted.wrap, quest.wrap);
    if (opts.showConsume) {
      const consume = checkbox('Consume on accept', cur.consume ?? true, (v) => commit({ ...spec!, consume: v }));
      id('consume', consume.input);
      checks.appendChild(consume.wrap);
    }
    root.appendChild(checks);
  };

  render();
  return root;
}
