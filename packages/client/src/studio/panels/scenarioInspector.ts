import {
  listAllNodes,
  type AmbientSoundComponent,
  type DocComponent,
  type DocNode,
  type EncounterComponent,
  type LightComponent,
  type LootComponent,
  type ScenarioBeatComponent,
  type ScriptRuleAction,
  type ScriptRuleComponent,
  type TriggerComponent,
  type Vec3,
  type WaypointPathComponent,
} from '@astrolabe/core';
import { clampNum, el, suffixIds } from '../app/dom.ts';
import { createAccordionSection } from './accordion.ts';
import { bindInputGesture } from './inputGesture.ts';
import { buildItemSpecControls, specForMode } from './itemRuleControls.ts';
import { bindNumberField } from './numberField.ts';
import { createSoundPickerRow } from './soundPicker.ts';
import type { StudioPanelHost } from './types.ts';

const SCRIPT_EVENTS: ReadonlyArray<ScriptRuleComponent['triggerEvent']> = [
  'onEnter', 'onInteract', 'onKill', 'onKeyUsed', 'onTimer',
];
const SCRIPT_ACTION_TYPES: ReadonlyArray<ScriptRuleAction['type']> = [
  'unlock', 'activate', 'spawn', 'message', 'grantKey', 'completeBeat', 'grantItem', 'takeItem',
];
const ENCOUNTER_BEHAVIORS: ReadonlyArray<NonNullable<EncounterComponent['behavior']>> = [
  'guard', 'patrol', 'ambush', 'boss', 'rush',
];
const LOOT_TABLES: ReadonlyArray<LootComponent['lootTable']> = [
  'gold', 'potion', 'weapon', 'armor', 'artifact', 'key',
];
const BEAT_KINDS: ReadonlyArray<ScenarioBeatComponent['beatKind']> = [
  'entryMessage', 'objective', 'unlockGate', 'bossDefeat', 'exitUnlock',
];
const TRIGGER_ACTION_KINDS: ReadonlyArray<TriggerComponent['action']['kind']> = [
  'door', 'trap', 'message', 'script', 'portal',
];

const DEFAULT_LIGHT_HEX = '#ffc770';
const CUSTOM_PATROL_VALUE = '__custom__';

function normalizeHexColor(raw: string | undefined): string {
  if (!raw) return DEFAULT_LIGHT_HEX;
  const s = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return DEFAULT_LIGHT_HEX;
}

function getLatestNode(host: StudioPanelHost, nodeId: string, fallback: DocNode): DocNode {
  return host.store.activeDoc.nodes[nodeId] ?? fallback;
}

/** Where a section's component sits on its node, and how the section tells itself apart from others of its kind. */
interface ComponentSlot {
  index: number;
  /** Empty for the first component of a kind, then `-2`, `-3`, and so on. */
  suffix: string;
}

const slotTitle = (title: string, slot: ComponentSlot): string => (slot.suffix ? `${title} ${slot.suffix.slice(1)}` : title);

function componentAt<K extends DocComponent['kind']>(host: StudioPanelHost, node: DocNode, slot: ComponentSlot, kind: K): Extract<DocComponent, { kind: K }> | undefined {
  const found = getLatestNode(host, node.id, node).components[slot.index];
  return found?.kind === kind ? (found as Extract<DocComponent, { kind: K }>) : undefined;
}

function updateComponentAt<K extends DocComponent['kind']>(
  host: StudioPanelHost,
  node: DocNode,
  slot: ComponentSlot,
  kind: K,
  updater: (comp: Extract<DocComponent, { kind: K }>) => Extract<DocComponent, { kind: K }>,
  label: string,
  opts: { invalidateScene?: boolean; coalesce?: boolean } = {},
): void {
  const current = componentAt(host, node, slot, kind);
  if (!current) return;
  const components = getLatestNode(host, node.id, node).components.map((c, i) => (i === slot.index ? updater(current) : c));
  if (opts.coalesce) host.store.updateNodeCoalesced(node.id, { components }, label);
  else host.store.updateNode(node.id, { components }, label);
  if (opts.invalidateScene) host.renderer.invalidateScene();
}

function labeledRow(labelText: string, control: HTMLElement, id?: string): HTMLElement {
  const row = el('div', 'insp-row');
  if (id) row.id = id;
  row.append(el('span', 'field-label', labelText), control);
  return row;
}

function makeSelect(
  options: ReadonlyArray<{ value: string; label: string }>,
  selected: string,
  onChange: (value: string) => void,
  opts: { id?: string; className?: string } = {},
): HTMLSelectElement {
  const sel = document.createElement('select');
  if (opts.id) sel.id = opts.id;
  if (opts.className) sel.className = opts.className;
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

function makeTextInput(
  value: string,
  onChange: (val: string) => void,
  opts: { id?: string; className?: string; placeholder?: string } = {},
): HTMLInputElement {
  const inp = document.createElement('input');
  inp.type = 'text';
  if (opts.id) inp.id = opts.id;
  if (opts.className) inp.className = opts.className;
  if (opts.placeholder) inp.placeholder = opts.placeholder;
  inp.value = value;
  inp.onchange = () => onChange(inp.value);
  return inp;
}

/** A name that cannot be blank: clearing the field brings the kept name back. */
function makeNameInput(value: string, onChange: (val: string) => void, opts: { id: string; placeholder: string }): HTMLInputElement {
  let kept = value;
  const inp = makeTextInput(value, (raw) => {
    const next = raw.trim();
    if (next) onChange((kept = next));
    inp.value = kept;
  }, opts);
  return inp;
}

function makeLabeledNumberField(
  label: string,
  value: number,
  opts: { id?: string; min?: number; max?: number; step?: number; onChange: (num: number) => void },
): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = 'num-field';
  wrap.appendChild(el('span', undefined, label));
  const inp = document.createElement('input');
  if (opts.id) inp.id = opts.id;
  inp.type = 'number';
  if (opts.min !== undefined) inp.min = String(opts.min);
  if (opts.max !== undefined) inp.max = String(opts.max);
  if (opts.step !== undefined) inp.step = String(opts.step);
  inp.value = String(value);
  bindNumberField(inp, (parsed) => {
    const clamped = clampNum(parsed, opts.min ?? -10000, opts.max ?? 10000);
    opts.onChange(clamped);
    return clamped;
  });
  wrap.appendChild(inp);
  return wrap;
}

function makeAxisInput(
  axis: 'X' | 'Y' | 'Z',
  title: string,
  value: number,
  opts: { id?: string; dataAxis?: string; min: number; max: number; step: number },
  onChange: (num: number) => void,
): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = 'axis-input';
  wrap.title = title;
  wrap.appendChild(el('span', `axis-tag axis-${axis.toLowerCase()}`, axis));
  const inp = document.createElement('input');
  if (opts.id) inp.id = opts.id;
  if (opts.dataAxis) inp.dataset.axis = opts.dataAxis;
  inp.type = 'number';
  inp.min = String(opts.min);
  inp.max = String(opts.max);
  inp.step = String(opts.step);
  inp.value = String(value);
  bindNumberField(inp, (parsed) => {
    const clamped = clampNum(parsed, opts.min, opts.max);
    onChange(clamped);
    return clamped;
  });
  wrap.appendChild(inp);
  return wrap;
}

function makeTargetPickRow(
  host: StudioPanelHost,
  labelText: string,
  value: string,
  opts: {
    inputId?: string;
    buttonId?: string;
    inputClass?: string;
    buttonClass?: string;
    placeholder?: string;
    pickLabel: string;
    onInput: (nextId: string | undefined) => void;
    onPick: (pickedId: string) => void;
  },
): HTMLElement {
  const wrap = el('div', 'insp-pick-field');
  if (labelText) wrap.appendChild(el('span', 'field-label', labelText));
  const row = el('div', 'insp-pick-row');
  const inp = makeTextInput(value, (raw) => opts.onInput(raw.trim() || undefined), {
    id: opts.inputId,
    className: opts.inputClass,
    placeholder: opts.placeholder ?? 'Target node ID',
  });
  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  if (opts.buttonId) pickBtn.id = opts.buttonId;
  pickBtn.className = opts.buttonClass ? `solid mini-btn ${opts.buttonClass}` : 'solid mini-btn';
  pickBtn.textContent = 'Pick';
  pickBtn.title = 'Click a target node in the 3D viewport';
  pickBtn.onclick = () => host.startTargetPick(opts.pickLabel, opts.onPick);
  row.append(inp, pickBtn);
  wrap.appendChild(row);
  return wrap;
}

function makeOrderControls(
  idx: number,
  length: number,
  opts: {
    removeLabel: string;
    removeDisabled?: boolean;
    clsPrefix?: string;
    onMove: (delta: -1 | 1) => void;
    onRemove: () => void;
  },
): HTMLElement {
  const pfx = opts.clsPrefix ? `${opts.clsPrefix}-` : '';
  const actions = el('div', 'insp-row-actions');
  const mkBtn = (text: string, cls: string, disabled: boolean, onclick: () => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = text;
    b.disabled = disabled;
    b.onclick = onclick;
    return b;
  };
  actions.append(
    mkBtn('Up', `mini-btn ${pfx}up`.trim(), idx === 0, () => opts.onMove(-1)),
    mkBtn('Dn', `mini-btn ${pfx}down`.trim(), idx >= length - 1, () => opts.onMove(1)),
    mkBtn(opts.removeLabel, `mini-btn danger-btn ${pfx}remove`.trim(), Boolean(opts.removeDisabled), opts.onRemove),
  );
  return actions;
}

function buildEncounterSection(host: StudioPanelHost, sel: DocNode, enc: EncounterComponent, slot: ComponentSlot): HTMLElement {
  const { section: sec, body } = createAccordionSection(`encounter${slot.suffix}`, slotTitle('Encounter Spawn', slot), 'swords', {
    badge: enc.behavior ?? `Mobile #${enc.enemyId}`,
  });
  const updateEnc = (patch: Partial<EncounterComponent>) => {
    updateComponentAt(host, sel, slot, 'encounter', (cur) => ({ ...cur, ...patch }), `Edit encounter ${sel.name}`);
  };

  body.append(
    labeledRow('Display', makeTextInput(enc.displayName ?? '', (v) => updateEnc({ displayName: v.trim() || undefined }), {
      id: 'enc-display-name-input',
      placeholder: 'Optional display title',
    })),
    labeledRow('Enemy', makeNameInput(enc.enemyName, (enemyName) => updateEnc({ enemyName }), {
      id: 'enc-enemy-name-input',
      placeholder: 'Enemy archetype name',
    })),
  );

  const coreGrid = el('div', 'vec3-row');
  coreGrid.append(
    makeLabeledNumberField('Enemy ID', enc.enemyId, { id: 'enc-enemy-id-input', min: 0, max: 9999, step: 1, onChange: (v) => updateEnc({ enemyId: Math.round(v) }) }),
    makeLabeledNumberField('Count', enc.count, { id: 'enc-count-input', min: 1, max: 99, step: 1, onChange: (v) => updateEnc({ count: Math.round(v) }) }),
    makeLabeledNumberField('Tier', enc.levelTier, { id: 'enc-level-tier-input', min: 1, max: 20, step: 1, onChange: (v) => updateEnc({ levelTier: Math.round(v) }) }),
  );
  const statsGrid = el('div', 'vec3-row');
  statsGrid.append(
    makeLabeledNumberField('HP', enc.hp ?? 80, { id: 'enc-hp-input', min: 1, max: 99999, step: 5, onChange: (v) => updateEnc({ hp: Math.round(v) }) }),
    makeLabeledNumberField('Dmg Min', enc.damageMin ?? 4, { id: 'enc-damage-min-input', min: 0, max: 9999, step: 1, onChange: (v) => updateEnc({ damageMin: Math.round(v) }) }),
    makeLabeledNumberField('Dmg Max', enc.damageMax ?? 12, { id: 'enc-damage-max-input', min: 0, max: 9999, step: 1, onChange: (v) => updateEnc({ damageMax: Math.round(v) }) }),
  );

  const moveRow = el('div', 'insp-split-2');
  const behaviorWrap = document.createElement('label');
  behaviorWrap.className = 'num-field';
  behaviorWrap.append(
    el('span', undefined, 'Behavior'),
    makeSelect(
      ENCOUNTER_BEHAVIORS.map((b) => ({ value: b, label: b })),
      enc.behavior ?? 'guard',
      (v) => updateEnc({ behavior: v as EncounterComponent['behavior'] }),
      { id: 'enc-behavior-select' },
    ),
  );
  moveRow.append(
    makeLabeledNumberField('Speed m/s', enc.speed ?? 2.4, { id: 'enc-speed-input', min: 0, max: 25, step: 0.2, onChange: (v) => updateEnc({ speed: Number(v.toFixed(2)) }) }),
    behaviorWrap,
  );
  body.append(coreGrid, statsGrid, moveRow);

  const rewardRow = el('div', 'insp-split-2');
  rewardRow.append(
    makeLabeledNumberField('Aggro (m)', enc.aggroRadius ?? 0, {
      id: 'enc-aggro-radius-input',
      min: 0,
      max: 120,
      step: 1,
      onChange: (v) => updateEnc({ aggroRadius: v > 0 ? Number(v.toFixed(1)) : undefined }),
    }),
    makeLabeledNumberField('Drops Gold', enc.dropsGold ?? 0, {
      id: 'enc-drops-gold-input',
      min: 0,
      max: 99999,
      step: 5,
      onChange: (v) => updateEnc({ dropsGold: Math.round(v) > 0 ? Math.round(v) : undefined }),
    }),
  );
  body.appendChild(rewardRow);

  body.appendChild(labeledRow('Drops Key', makeTextInput(enc.dropsKeyId ?? '', (v) => updateEnc({ dropsKeyId: v.trim() || undefined }), {
    id: 'enc-drops-key-input',
    placeholder: 'Optional key ID on defeat',
  })));

  const waypointNodes = listAllNodes(host.store.activeDoc).filter((n) => n.components.some((c) => c.kind === 'waypointPath'));
  const isCustomPath = Boolean(enc.patrolPathId) && !waypointNodes.some((n) => n.id === enc.patrolPathId);
  const customPathIn = makeTextInput(isCustomPath ? (enc.patrolPathId ?? '') : '', (v) => updateEnc({ patrolPathId: v.trim() || undefined }), {
    id: 'enc-patrol-custom-input',
    placeholder: 'waypoint node ID',
  });
  const customPathRow = labeledRow('Custom Path', customPathIn);
  customPathRow.hidden = !isCustomPath;

  const patrolSel = makeSelect(
    [
      { value: '', label: 'None' },
      ...waypointNodes.map((n) => ({ value: n.id, label: n.name })),
      { value: CUSTOM_PATROL_VALUE, label: 'Custom ID...' },
    ],
    isCustomPath ? CUSTOM_PATROL_VALUE : (enc.patrolPathId ?? ''),
    (val) => {
      if (val === CUSTOM_PATROL_VALUE) {
        customPathRow.hidden = false;
        customPathIn.focus();
        return;
      }
      customPathRow.hidden = true;
      updateEnc({ patrolPathId: val || undefined });
    },
    { id: 'enc-patrol-path-select' },
  );
  body.append(labeledRow('Patrol Path', patrolSel), customPathRow);

  const respawnLabel = document.createElement('label');
  respawnLabel.className = 'insp-check-row';
  const respawnIn = document.createElement('input');
  respawnIn.id = 'enc-respawn-check';
  respawnIn.type = 'checkbox';
  respawnIn.checked = Boolean(enc.respawn);
  respawnIn.onchange = () => updateEnc({ respawn: respawnIn.checked });
  respawnLabel.append(respawnIn, el('span', undefined, 'Respawn encounter after reset'));
  body.append(
    respawnLabel,
    labeledRow('Tags', makeTextInput((enc.customTags ?? []).join(', '), (v) => {
      const tags = v.split(',').map((s) => s.trim()).filter(Boolean);
      updateEnc({ customTags: tags.length > 0 ? tags : undefined });
    }, { id: 'enc-custom-tags-input', placeholder: 'boss, undead, shrine' })),
  );

  return sec;
}

function buildTriggerSection(host: StudioPanelHost, sel: DocNode, trig: TriggerComponent, slot: ComponentSlot): HTMLElement {
  const { section: sec, body } = createAccordionSection(`trigger${slot.suffix}`, slotTitle('Trigger Zone', slot), 'zap', {
    badge: `${trig.shape} · ${trig.action.kind}`,
  });
  const updateTrig = (updater: (cur: TriggerComponent) => TriggerComponent) => {
    updateComponentAt(host, sel, slot, 'trigger', updater, `Edit trigger ${sel.name}`, { invalidateScene: true });
  };

  const boxWrap = el('div', 'vec3-row');
  boxWrap.id = 'trigger-box-extents';
  boxWrap.hidden = trig.shape !== 'box';
  (['X', 'Y', 'Z'] as const).forEach((axis, i) => {
    boxWrap.appendChild(
      makeAxisInput(
        axis,
        `Half Extent ${axis} (m)`,
        trig.halfExtents[i]!,
        { id: `trigger-half-${axis.toLowerCase()}`, min: 0.25, max: 100, step: 0.25 },
        (next) => updateTrig((cur) => {
          const he: Vec3 = [...cur.halfExtents];
          he[i] = next;
          return { ...cur, halfExtents: he };
        }),
      ),
    );
  });

  const radIn = document.createElement('input');
  radIn.id = 'trigger-radius-input';
  radIn.type = 'number';
  radIn.min = '0.25';
  radIn.max = '100';
  radIn.step = '0.25';
  radIn.value = String(trig.radius);
  bindNumberField(radIn, (parsed) => {
    const next = clampNum(parsed, 0.25, 100);
    updateTrig((cur) => ({ ...cur, radius: next }));
    return next;
  });
  const sphereWrap = labeledRow('Radius (m)', radIn, 'trigger-sphere-radius');
  sphereWrap.hidden = trig.shape !== 'sphere';

  const shapeSel = makeSelect(
    [{ value: 'box', label: 'box' }, { value: 'sphere', label: 'sphere' }],
    trig.shape,
    (v) => {
      boxWrap.hidden = v !== 'box';
      sphereWrap.hidden = v !== 'sphere';
      updateTrig((cur) => ({ ...cur, shape: v as TriggerComponent['shape'] }));
    },
    { id: 'trigger-shape-select' },
  );

  body.append(
    labeledRow('Shape', shapeSel),
    boxWrap,
    sphereWrap,
    labeledRow('Action', makeSelect(
      TRIGGER_ACTION_KINDS.map((k) => ({ value: k, label: k })),
      trig.action.kind,
      (v) => updateTrig((cur) => ({ ...cur, action: { ...cur.action, kind: v as TriggerComponent['action']['kind'] } })),
      { id: 'trigger-action-kind-select' },
    )),
    makeTargetPickRow(host, 'Target', trig.action.targetNodeId ?? '', {
      inputId: 'trigger-target-node-input',
      buttonId: 'trigger-pick-target-btn',
      placeholder: 'Target node ID (optional)',
      pickLabel: `${sel.name} trigger target`,
      onInput: (nextId) => updateTrig((cur) => ({ ...cur, action: { ...cur.action, targetNodeId: nextId } })),
      onPick: (pickedId) => {
        updateTrig((cur) => ({ ...cur, action: { ...cur.action, targetNodeId: pickedId } }));
        host.syncUi();
      },
    }),
    labeledRow('Message', makeTextInput(trig.action.message ?? '', (v) => updateTrig((cur) => ({
      ...cur,
      action: { ...cur.action, message: v.trim() || undefined },
    })), { id: 'trigger-message-input', placeholder: 'Optional trigger message' })),
  );

  return sec;
}

function buildLightSection(host: StudioPanelHost, sel: DocNode, light: LightComponent, slot: ComponentSlot): HTMLElement {
  const initialRadius = clampNum(Number(light.radius) || 8.0, 1.0, 24.0);
  const initialColor = normalizeHexColor(light.color);
  const { section: sec, body } = createAccordionSection(`light${slot.suffix}`, slotTitle('Point Light', slot), 'flame', {
    badge: `${initialRadius.toFixed(1)} m`,
  });

  const radiusRow = el('div', 'insp-light-radius-row');
  const rangeIn = document.createElement('input');
  rangeIn.id = 'light-radius-slider';
  rangeIn.type = 'range';
  const numIn = document.createElement('input');
  numIn.id = 'light-radius-input';
  numIn.type = 'number';
  for (const inp of [rangeIn, numIn]) {
    inp.min = '1.0';
    inp.max = '24.0';
    inp.step = '0.5';
    inp.value = String(initialRadius);
  }

  bindInputGesture(host, rangeIn, `Adjust light radius on ${sel.name}`, () => {
    const val = clampNum(Number(rangeIn.value) || initialRadius, 1.0, 24.0);
    numIn.value = String(val);
    updateComponentAt(host, sel, slot, 'light', (cur) => ({ ...cur, radius: val }), `Adjust light radius on ${sel.name}`, { invalidateScene: true, coalesce: true });
  });

  bindNumberField(numIn, (parsed) => {
    const val = clampNum(parsed, 1.0, 24.0);
    rangeIn.value = String(val);
    updateComponentAt(host, sel, slot, 'light', (cur) => ({ ...cur, radius: val }), `Set light radius on ${sel.name}`, { invalidateScene: true });
    return val;
  });
  radiusRow.append(rangeIn, numIn);

  const colorRow = el('div', 'insp-color-row');
  const colorIn = document.createElement('input');
  colorIn.id = 'light-color-input';
  colorIn.type = 'color';
  colorIn.value = initialColor;
  const hexLbl = el('span', 'insp-color-hex', initialColor);
  const applyColor = () => {
    const hex = normalizeHexColor(colorIn.value);
    hexLbl.textContent = hex;
    updateComponentAt(host, sel, slot, 'light', (cur) => ({ ...cur, color: hex }), `Set light color on ${sel.name}`, { invalidateScene: true, coalesce: true });
  };
  bindInputGesture(host, colorIn, `Set light color on ${sel.name}`, applyColor);
  colorRow.append(colorIn, hexLbl);

  body.append(labeledRow('Radius (m)', radiusRow), labeledRow('Color', colorRow));
  return sec;
}

function buildLootSection(host: StudioPanelHost, sel: DocNode, loot: LootComponent, slot: ComponentSlot): HTMLElement {
  const { section: sec, body } = createAccordionSection(`loot${slot.suffix}`, slotTitle('Loot Container', slot), 'gem', {
    badge: loot.lootTable,
  });
  const updateLoot = (patch: Partial<LootComponent>, label: string) => {
    updateComponentAt(host, sel, slot, 'loot', (cur) => ({ ...cur, ...patch }), label);
  };

  const lockRow = el('div', 'insp-split-2');
  const reqKeyWrap = document.createElement('label');
  reqKeyWrap.className = 'num-field';
  reqKeyWrap.append(
    el('span', undefined, 'Required Key'),
    makeTextInput(loot.keyId ?? '', (v) => updateLoot({ keyId: v.trim() || undefined }, `Edit required key on ${sel.name}`), {
      id: 'loot-key-id-input',
      placeholder: 'Optional key ID',
    }),
  );
  lockRow.append(
    makeLabeledNumberField('Lock Level', loot.lockLevel ?? 0, {
      id: 'loot-lock-level-input',
      min: 0,
      max: 100,
      step: 1,
      onChange: (v) => updateLoot({ lockLevel: Math.round(v) > 0 ? Math.round(v) : undefined }, `Edit lock level on ${sel.name}`),
    }),
    reqKeyWrap,
  );

  body.append(
    labeledRow('Container', makeNameInput(loot.containerName, (containerName) => updateLoot({ containerName }, `Rename loot container on ${sel.name}`), { id: 'loot-container-name-input', placeholder: 'Container name' })),
    labeledRow('Table', makeSelect(
      LOOT_TABLES.map((t) => ({ value: t, label: t })),
      loot.lootTable,
      (v) => updateLoot({ lootTable: v as LootComponent['lootTable'] }, `Edit loot table on ${sel.name}`),
      { id: 'loot-table-select' },
    )),
    lockRow,
    labeledRow('Grants Key', makeTextInput(loot.grantsKeyId ?? '', (v) => updateLoot({ grantsKeyId: v.trim() || undefined }, `Update key grant on ${sel.name}`), {
      id: 'loot-grants-key-input',
      placeholder: 'Grants key ID (optional)',
    })),
  );
  return sec;
}

function buildBeatSection(host: StudioPanelHost, sel: DocNode, beat: ScenarioBeatComponent, slot: ComponentSlot): HTMLElement {
  const { section: sec, body } = createAccordionSection(`beat${slot.suffix}`, `Scenario Beat #${beat.order}`, 'flag', {
    badge: beat.beatKind,
  });
  const updateBeat = (patch: Partial<ScenarioBeatComponent>, label: string) => {
    updateComponentAt(host, sel, slot, 'scenarioBeat', (cur) => ({ ...cur, ...patch }), label);
  };

  const topRow = el('div', 'insp-split-2');
  const kindWrap = document.createElement('label');
  kindWrap.className = 'num-field';
  kindWrap.append(
    el('span', undefined, 'Beat Kind'),
    makeSelect(
      BEAT_KINDS.map((bk) => ({ value: bk, label: bk })),
      beat.beatKind,
      (v) => updateBeat({ beatKind: v as ScenarioBeatComponent['beatKind'] }, 'Update beat kind'),
      { id: 'beat-kind-select' },
    ),
  );
  topRow.append(
    kindWrap,
    makeLabeledNumberField('Order', beat.order, {
      id: 'beat-order-input',
      min: 0,
      max: 999,
      step: 1,
      onChange: (v) => updateBeat({ order: Math.round(v) }, 'Update beat order'),
    }),
  );

  body.append(
    topRow,
    labeledRow('Title', makeTextInput(beat.title, (v) => updateBeat({ title: v }, 'Update beat title'), { id: 'beat-title-input' })),
    labeledRow('Text', makeTextInput(beat.text, (v) => updateBeat({ text: v }, 'Update beat text'), { id: 'beat-text-input' })),
    labeledRow('Req Key', makeTextInput(beat.requiredKeyId ?? '', (v) => updateBeat({ requiredKeyId: v.trim() || undefined }, 'Update beat key'), {
      id: 'beat-required-key-input',
      placeholder: 'Optional required key ID',
    })),
    makeTargetPickRow(host, 'Target', beat.targetNodeId ?? '', {
      inputId: 'beat-target-node-input',
      buttonId: 'beat-pick-target-btn',
      placeholder: 'Target node ID (optional)',
      pickLabel: `${sel.name} beat target`,
      onInput: (nextId) => updateBeat({ targetNodeId: nextId }, 'Update beat target'),
      onPick: (pickedId) => {
        updateBeat({ targetNodeId: pickedId }, 'Pick beat target');
        host.syncUi();
      },
    }),
  );
  return sec;
}

function buildWaypointSection(host: StudioPanelHost, sel: DocNode, wp: WaypointPathComponent, slot: ComponentSlot): HTMLElement {
  const { section: sec, body } = createAccordionSection(`waypoint${slot.suffix}`, slotTitle('Waypoint Patrol', slot), 'route', {
    badge: `${wp.points.length} pts`,
  });
  const updateWp = (patch: Partial<WaypointPathComponent>) => {
    updateComponentAt(host, sel, slot, 'waypointPath', (cur) => ({ ...cur, ...patch }), `Edit waypoint ${sel.name}`, { invalidateScene: true });
  };
  const getCurrentPoints = (): Vec3[] => {
    const curWp = componentAt(host, sel, slot, 'waypointPath');
    return (curWp?.points ?? wp.points).map((p) => [...p] as Vec3);
  };

  const loopBtn = document.createElement('button');
  loopBtn.type = 'button';
  loopBtn.id = 'wp-loop-toggle';
  loopBtn.className = wp.loop ? 'teal-on' : 'solid';
  loopBtn.textContent = wp.loop ? 'Loop: On' : 'Ping-Pong';
  loopBtn.onclick = () => {
    const curWp = componentAt(host, sel, slot, 'waypointPath');
    if (!curWp) return;
    updateWp({ loop: !curWp.loop });
    host.syncUi();
  };

  const settingsRow = el('div', 'vec3-row');
  settingsRow.append(
    makeLabeledNumberField('Speed m/s', wp.speed, { id: 'wp-speed-input', min: 0.2, max: 20, step: 0.2, onChange: (v) => updateWp({ speed: Number(v.toFixed(2)) }) }),
    makeLabeledNumberField('Wait (s)', wp.waitSec, { id: 'wp-wait-sec-input', min: 0, max: 60, step: 0.25, onChange: (v) => updateWp({ waitSec: Number(v.toFixed(2)) }) }),
    loopBtn,
  );

  const pointList = el('div', 'wp-point-list');
  wp.points.forEach((pt, idx) => {
    const row = el('div', 'wp-point-row');
    row.dataset.pointIndex = String(idx);
    const head = el('div', 'wp-point-head');
    head.append(
      el('span', 'wp-point-index', `#${idx + 1}`),
      makeOrderControls(idx, wp.points.length, {
        removeLabel: 'Del',
        removeDisabled: wp.points.length <= 2,
        onMove: (delta) => {
          const pts = getCurrentPoints();
          const swap = idx + delta;
          if (swap < 0 || swap >= pts.length) return;
          [pts[idx], pts[swap]] = [pts[swap]!, pts[idx]!];
          updateWp({ points: pts });
          host.syncUi();
        },
        onRemove: () => {
          const pts = getCurrentPoints();
          if (pts.length <= 2) return;
          pts.splice(idx, 1);
          updateWp({ points: pts });
          host.syncUi();
        },
      }),
    );

    const coords = el('div', 'vec3-row');
    (['X', 'Y', 'Z'] as const).forEach((axis, axisIdx) => {
      coords.appendChild(
        makeAxisInput(
          axis,
          `Point #${idx + 1} ${axis} (m)`,
          pt[axisIdx]!,
          { dataAxis: axis.toLowerCase(), min: -10000, max: 10000, step: 0.25 },
          (val) => {
            const pts = getCurrentPoints();
            if (!pts[idx]) return;
            pts[idx]![axisIdx] = Number(val.toFixed(2));
            updateWp({ points: pts });
          },
        ),
      );
    });
    row.append(head, coords);
    pointList.appendChild(row);
  });

  const btnRow = el('div', 'pin-btn-row');
  const mkWpBtn = (id: string, text: string, cls: string, onclick: () => void, disabled = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.className = cls;
    b.textContent = text;
    b.disabled = disabled;
    b.onclick = onclick;
    return b;
  };
  btnRow.append(
    mkWpBtn('waypoint-add-point-btn', `+ Point (#${wp.points.length + 1})`, 'solid', () => {
      const pts = getCurrentPoints();
      const last = pts[pts.length - 1] ?? sel.t;
      updateWp({ points: [...pts, [Number((last[0] + 2).toFixed(2)), last[1], last[2]]] });
      host.syncUi();
    }),
    mkWpBtn('wp-add-point-3d-btn', 'Drop Point in 3D', 'solid', () => {
      host.startPlacement(`Waypoint #${wp.points.length + 1}`, (pos) => {
        updateWp({ points: [...getCurrentPoints(), pos] });
        host.syncUi();
        return getLatestNode(host, sel.id, sel);
      });
    }),
    mkWpBtn('wp-remove-last-btn', 'Remove Last', 'solid', () => {
      const pts = getCurrentPoints();
      if (pts.length <= 2) return;
      updateWp({ points: pts.slice(0, -1) });
      host.syncUi();
    }, wp.points.length <= 2),
    mkWpBtn('wp-preview-toggle', host.patrolPreview ? 'Stop Preview' : 'Preview Patrol', host.patrolPreview ? 'teal-on' : 'solid', () => {
      host.patrolPreview = !host.patrolPreview;
      host.renderer.setPatrolPreview(host.patrolPreview);
      host.syncUi();
    }),
  );

  body.append(settingsRow, pointList, btnRow);
  return sec;
}

function buildScriptRuleSection(host: StudioPanelHost, sel: DocNode, rule: ScriptRuleComponent, slot: ComponentSlot): HTMLElement {
  const delayBadge = typeof rule.delaySec === 'number' && rule.delaySec > 0 ? ` · +${Number(rule.delaySec.toFixed(2))}s` : '';
  const { section: sec, body } = createAccordionSection(`script-rule${slot.suffix}`, slotTitle('Script Rule', slot), 'scroll', {
    badge: `${rule.triggerEvent}${delayBadge} · ${rule.actions.length}`,
  });
  const updateRule = (updater: (cur: ScriptRuleComponent) => ScriptRuleComponent) => {
    updateComponentAt(host, sel, slot, 'scriptRule', updater, `Edit script rule ${sel.name}`);
  };
  const getCurrentActions = (): ScriptRuleAction[] => {
    const curRule = componentAt(host, sel, slot, 'scriptRule');
    return (curRule?.actions ?? rule.actions).map((a) => ({ ...a }));
  };

  const delayInput = document.createElement('input');
  delayInput.id = 'script-delay-sec-input';
  delayInput.type = 'number';
  delayInput.min = '0';
  delayInput.max = '3600';
  delayInput.step = '0.5';
  delayInput.placeholder = '0 (immediate)';
  delayInput.value = typeof rule.delaySec === 'number' && rule.delaySec > 0 ? String(rule.delaySec) : '';
  delayInput.onchange = () => {
    const raw = Number(delayInput.value);
    const delaySec = Number.isFinite(raw) && raw > 0 ? Math.min(3600, Number(raw.toFixed(2))) : undefined;
    delayInput.value = delaySec !== undefined ? String(delaySec) : '';
    updateRule((cur) => {
      const { delaySec: _old, ...rest } = cur;
      return delaySec !== undefined ? { ...rest, delaySec } : rest;
    });
  };

  body.append(
    labeledRow('Event', makeSelect(
      SCRIPT_EVENTS.map((ev) => ({ value: ev, label: ev })),
      rule.triggerEvent,
      (v) => updateRule((cur) => ({ ...cur, triggerEvent: v as ScriptRuleComponent['triggerEvent'] })),
      { id: 'script-event-select' },
    )),
    labeledRow('Delay (s)', delayInput),
    labeledRow('Cond Key', makeTextInput(rule.conditionKeyId ?? '', (v) => updateRule((cur) => ({
      ...cur,
      conditionKeyId: v.trim() || undefined,
    })), { id: 'script-condition-key-input', placeholder: 'Optional required key ID' })),
    makeTargetPickRow(host, 'Source', rule.sourceNodeId ?? '', {
      inputId: 'script-source-node-input',
      buttonId: 'script-pick-source-btn',
      placeholder: 'Source node ID (optional)',
      pickLabel: `${sel.name} source`,
      onInput: (nextId) => updateRule((cur) => ({ ...cur, sourceNodeId: nextId })),
      onPick: (pickedId) => {
        updateRule((cur) => ({ ...cur, sourceNodeId: pickedId }));
        host.syncUi();
      },
    }),
    el('div', 'vec3-group-label', 'Item Requirement'),
    buildItemSpecControls(rule.itemRequirement, (next) => updateRule((cur) => {
      const { itemRequirement: _old, ...rest } = cur;
      return next ? { ...rest, itemRequirement: next } : rest;
    }), { idPrefix: 'item', allowNone: true, showConsume: true }),
    el('div', 'vec3-group-label', `Actions (${rule.actions.length})`),
  );

  const listEl = el('div', 'script-action-list');
  rule.actions.forEach((act, idx) => {
    const card = el('div', 'script-action-row');
    card.dataset.actionIndex = String(idx);
    const head = el('div', 'script-action-head');
    head.append(
      makeSelect(
        SCRIPT_ACTION_TYPES.map((t) => ({ value: t, label: t })),
        act.type,
        (v) => {
          const acts = getCurrentActions();
          if (!acts[idx]) return;
          const type = v as ScriptRuleAction['type'];
          const isItem = type === 'grantItem' || type === 'takeItem';
          const { itemSpec, ...base } = acts[idx]!;
          acts[idx] = isItem ? { ...base, type, itemSpec: itemSpec ?? specForMode('template') } : { ...base, type };
          updateRule((cur) => ({ ...cur, actions: acts }));
          if (isItem) host.syncUi();
        },
        { className: 'script-action-type' },
      ),
      makeOrderControls(idx, rule.actions.length, {
        removeLabel: 'Remove',
        clsPrefix: 'script-action',
        onMove: (delta) => {
          const acts = getCurrentActions();
          const swap = idx + delta;
          if (swap < 0 || swap >= acts.length) return;
          [acts[idx], acts[swap]] = [acts[swap]!, acts[idx]!];
          updateRule((cur) => ({ ...cur, actions: acts }));
          host.syncUi();
        },
        onRemove: () => {
          const acts = getCurrentActions();
          acts.splice(idx, 1);
          updateRule((cur) => ({ ...cur, actions: acts }));
          host.syncUi();
        },
      }),
    );

    const valIn = makeTextInput(act.value ?? '', (v) => {
      const acts = getCurrentActions();
      if (!acts[idx]) return;
      acts[idx] = { ...acts[idx]!, value: v || undefined };
      updateRule((cur) => ({ ...cur, actions: acts }));
    }, { className: 'script-action-value', placeholder: 'Value (message, key ID, beat ID)' });

    const targetRow = makeTargetPickRow(host, '', act.targetNodeId ?? '', {
      inputClass: 'script-action-target',
      buttonClass: 'script-action-pick-target',
      placeholder: 'Target node ID (optional)',
      pickLabel: `${sel.name} action #${idx + 1} target`,
      onInput: (nextId) => {
        const acts = getCurrentActions();
        if (!acts[idx]) return;
        acts[idx] = { ...acts[idx]!, targetNodeId: nextId };
        updateRule((cur) => ({ ...cur, actions: acts }));
      },
      onPick: (pickedId) => {
        const acts = getCurrentActions();
        if (!acts[idx]) return;
        acts[idx] = { ...acts[idx]!, targetNodeId: pickedId };
        updateRule((cur) => ({ ...cur, actions: acts }));
        host.syncUi();
      },
    });
    card.append(head, valIn, targetRow);
    if (act.type === 'grantItem' || act.type === 'takeItem') {
      card.appendChild(buildItemSpecControls(act.itemSpec, (next) => {
        const acts = getCurrentActions();
        if (!acts[idx] || !next) return;
        acts[idx] = { ...acts[idx]!, itemSpec: next };
        updateRule((cur) => ({ ...cur, actions: acts }));
      }, { allowNone: false, showConsume: false }));
    }
    listEl.appendChild(card);
  });

  const addActBtn = document.createElement('button');
  addActBtn.type = 'button';
  addActBtn.id = 'script-add-action-btn';
  addActBtn.className = 'solid';
  addActBtn.textContent = 'Add Action';
  addActBtn.onclick = () => {
    const acts = getCurrentActions();
    acts.push({ type: 'message', value: '' });
    updateRule((cur) => ({ ...cur, actions: acts }));
    host.syncUi();
  };

  body.append(listEl, addActBtn);
  return sec;
}

function buildAmbientSoundSection(host: StudioPanelHost, sel: DocNode, sound: AmbientSoundComponent, slot: ComponentSlot): HTMLElement {
  const initialRadius = clampNum(Number(sound.radius) || 14, 1, 60);
  const initialVolume = clampNum(Number.isFinite(Number(sound.volume)) ? Number(sound.volume) : 0.75, 0, 1);
  const { section: sec, body } = createAccordionSection(`ambient-sound${slot.suffix}`, slotTitle('Ambient Sound', slot), 'zap', {
    badge: `#${sound.soundIndex} · ${initialRadius.toFixed(0)} m`,
  });

  const makeSliderAndNumber = (opts: {
    label: string;
    sliderId: string;
    inputId: string;
    value: number;
    min: number;
    max: number;
    step: number;
    field: 'radius' | 'volume';
  }) => {
    const row = el('div', 'insp-light-radius-row');
    const rangeIn = document.createElement('input');
    rangeIn.id = opts.sliderId;
    rangeIn.type = 'range';
    const numIn = document.createElement('input');
    numIn.id = opts.inputId;
    numIn.type = 'number';
    for (const inp of [rangeIn, numIn]) {
      inp.min = String(opts.min);
      inp.max = String(opts.max);
      inp.step = String(opts.step);
      inp.value = String(opts.value);
    }

    bindInputGesture(host, rangeIn, `Adjust sound ${opts.field} on ${sel.name}`, () => {
      const val = clampNum(Number(rangeIn.value), opts.min, opts.max);
      numIn.value = String(val);
      updateComponentAt(host, sel, slot, 'ambientSound', (cur) => ({ ...cur, [opts.field]: val }), `Adjust sound ${opts.field} on ${sel.name}`, { coalesce: true });
    });

    bindNumberField(numIn, (parsed) => {
      const val = clampNum(parsed, opts.min, opts.max);
      rangeIn.value = String(val);
      updateComponentAt(
        host,
        sel,
        slot,
        'ambientSound',
        (cur) => ({ ...cur, [opts.field]: val }),
        `Set sound ${opts.field} on ${sel.name}`,
      );
      return val;
    });
    row.append(rangeIn, numIn);
    return labeledRow(opts.label, row);
  };

  const pickerRow = createSoundPickerRow(host, {
    soundIndex: sound.soundIndex,
    label: 'Sound',
    idPrefix: 'ambient-sound',
    onChange: (soundIndex, soundName) => {
      updateComponentAt(
        host,
        sel,
        slot,
        'ambientSound',
        (cur) => ({ ...cur, soundIndex, soundName }),
        `Set sound #${soundIndex} on ${sel.name}`,
      );
    },
  });

  const loopLabel = document.createElement('label');
  loopLabel.className = 'insp-check-row';
  const loopIn = document.createElement('input');
  loopIn.id = 'ambient-sound-loop-check';
  loopIn.type = 'checkbox';
  loopIn.checked = Boolean(sound.loop);
  loopIn.onchange = () => {
    updateComponentAt(
      host,
      sel,
      slot,
      'ambientSound',
      (cur) => ({ ...cur, loop: loopIn.checked }),
      `Toggle sound loop on ${sel.name}`,
    );
  };
  loopLabel.append(loopIn, el('span', undefined, 'Loop ambient playback'));

  body.append(
    pickerRow,
    makeSliderAndNumber({
      label: 'Radius (m)',
      sliderId: 'ambient-sound-radius-slider',
      inputId: 'ambient-sound-radius-input',
      value: initialRadius,
      min: 1,
      max: 60,
      step: 0.5,
      field: 'radius',
    }),
    makeSliderAndNumber({
      label: 'Volume',
      sliderId: 'ambient-sound-volume-slider',
      inputId: 'ambient-sound-volume-input',
      value: initialVolume,
      min: 0,
      max: 1,
      step: 0.05,
      field: 'volume',
    }),
    loopLabel,
  );
  return sec;
}

function sectionFor(host: StudioPanelHost, sel: DocNode, comp: DocComponent, slot: ComponentSlot): HTMLElement | null {
  switch (comp.kind) {
    case 'encounter': return buildEncounterSection(host, sel, comp, slot);
    case 'trigger': return buildTriggerSection(host, sel, comp, slot);
    case 'light': return buildLightSection(host, sel, comp, slot);
    case 'ambientSound': return buildAmbientSoundSection(host, sel, comp, slot);
    case 'loot': return buildLootSection(host, sel, comp, slot);
    case 'scenarioBeat': return buildBeatSection(host, sel, comp, slot);
    case 'waypointPath': return buildWaypointSection(host, sel, comp, slot);
    case 'scriptRule': return buildScriptRuleSection(host, sel, comp, slot);
    default: return null;
  }
}

const SECTION_KINDS: ReadonlyArray<DocComponent['kind']> = ['encounter', 'trigger', 'light', 'ambientSound', 'loot', 'scenarioBeat', 'waypointPath', 'scriptRule'];

/** Builds one inspector section for every scenario component of a node, grouped by kind. */
export function buildScenarioSections(host: StudioPanelHost, sel: DocNode): HTMLElement[] {
  return SECTION_KINDS.flatMap((kind) =>
    sel.components
      .flatMap((comp, index) => (comp.kind === kind ? [{ comp, index }] : []))
      .flatMap(({ comp, index }, nth) => {
        const slot = { index, suffix: nth === 0 ? '' : `-${nth + 1}` };
        const section = sectionFor(host, sel, comp, slot);
        if (section) suffixIds(section, slot.suffix);
        return section ?? [];
      }),
  );
}
