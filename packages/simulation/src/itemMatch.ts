import { isRecord, type ItemMatchMode, type ItemRequirementSpec } from '@astrolabe/core';

/** Classic weapon template indices (equal to the runtime Weapons enum values). */
export const WEAPON_TEMPLATES = {
  Dagger: 113,
  Tanto: 114,
  Staff: 115,
  Shortsword: 116,
  Wakazashi: 117,
  Broadsword: 118,
  Saber: 119,
  Longsword: 120,
  Katana: 121,
  Claymore: 122,
  Dai_Katana: 123,
  Mace: 124,
  Flail: 125,
  Warhammer: 126,
  Battle_Axe: 127,
  War_Axe: 128,
  Short_Bow: 129,
  Long_Bow: 130,
  Arrow: 131,
} as const;

/** Classic weapon material indices (equal to the runtime WeaponMaterialTypes enum values). */
export const WEAPON_MATERIALS = {
  Iron: 0,
  Steel: 1,
  Silver: 2,
  Elven: 3,
  Dwarven: 4,
  Mithril: 5,
  Adamantium: 6,
  Ebony: 7,
  Orcish: 8,
  Daedric: 9,
} as const;

export type WeaponFamilyId = 'western-sword' | 'all-swords' | 'axe' | 'blunt' | 'bow';

/** Weapon families by template index; 'western-sword' leaves out the Wakazashi, Katana, and Dai-Katana. */
export const WEAPON_FAMILIES: Readonly<Record<WeaponFamilyId, { label: string; templates: readonly number[] }>> = {
  'western-sword': { label: 'Western Swords', templates: [116, 118, 119, 120, 122] },
  'all-swords': { label: 'All Swords', templates: [116, 117, 118, 119, 120, 121, 122, 123] },
  axe: { label: 'Axes', templates: [127, 128] },
  blunt: { label: 'Blunt Weapons', templates: [115, 124, 125, 126] },
  bow: { label: 'Bows', templates: [129, 130] },
};

export const WEAPONS_ITEM_GROUP = 'Weapons';
const MAX_ITEM_COUNT = 999;
const MAX_INVENTORY_ITEMS = 4096;

/** One inventory entry in the headless simulation; count is a stack size and defaults to 1. */
export interface SimInventoryItem {
  uid: string;
  itemId?: string;
  itemGroup: string;
  templateId: number;
  material: number;
  name: string;
  /** Remaining condition in percent (0..100); below 100 means damaged. */
  conditionPct?: number;
  enchanted?: boolean;
  isQuestItem?: boolean;
  count?: number;
}

/** Requirement with every default applied. */
export interface ResolvedItemRequirement {
  matchMode: ItemMatchMode;
  itemId?: string;
  itemGroup?: string;
  templates: readonly number[];
  material?: number;
  allowEnchanted: boolean;
  allowDamaged: boolean;
  allowQuestItems: boolean;
  consume: boolean;
  count: number;
}

const templateNameById = new Map<number, string>(Object.entries(WEAPON_TEMPLATES).map(([k, v]) => [v, k.replace(/_/g, '-')]));
const materialNameById = new Map<number, string>(Object.entries(WEAPON_MATERIALS).map(([k, v]) => [v, k]));

export function weaponTemplateName(templateId: number): string {
  return templateNameById.get(templateId) ?? `Template ${templateId}`;
}

export function weaponMaterialName(material: number): string {
  return materialNameById.get(material) ?? `Material ${material}`;
}

export function isWeaponFamilyId(v: unknown): v is WeaponFamilyId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(WEAPON_FAMILIES, v);
}

/**
 * Applies defaults: enchanted items are rejected and damaged items accepted unless the spec says otherwise.
 * Template and family modes reject quest items by default; exact mode names one item by ID, so it accepts a
 * quest item unless allowQuestItems is false.
 */
export function resolveItemRequirement(req: ItemRequirementSpec): ResolvedItemRequirement {
  const exact = req.matchMode === 'exact';
  const templates =
    req.matchMode === 'template' && typeof req.templateId === 'number'
      ? [req.templateId]
      : req.matchMode === 'family' && isWeaponFamilyId(req.familyId)
        ? WEAPON_FAMILIES[req.familyId].templates
        : [];
  return {
    matchMode: req.matchMode,
    itemId: req.itemId,
    itemGroup: req.itemGroup ?? (req.matchMode === 'family' ? WEAPONS_ITEM_GROUP : undefined),
    templates,
    material: typeof req.material === 'number' && req.material >= 0 ? req.material : undefined,
    allowEnchanted: req.allowEnchanted ?? false,
    allowDamaged: req.allowDamaged ?? true,
    allowQuestItems: req.allowQuestItems ?? exact,
    consume: req.consume ?? true,
    count: Math.max(1, Math.min(MAX_ITEM_COUNT, Math.floor(req.count ?? 1))),
  };
}

/** True when one inventory item satisfies the requirement's identity and condition filters (count is ignored). */
export function matchItemRequirement(item: SimInventoryItem, req: ItemRequirementSpec): boolean {
  const r = resolveItemRequirement(req);
  if (!r.allowEnchanted && item.enchanted) return false;
  if (!r.allowQuestItems && item.isQuestItem) return false;
  if (!r.allowDamaged && (item.conditionPct ?? 100) < 100) return false;
  if (r.matchMode === 'exact') return Boolean(r.itemId) && item.itemId === r.itemId;
  if (r.itemGroup && item.itemGroup.toLowerCase() !== r.itemGroup.toLowerCase()) return false;
  if (!r.templates.includes(item.templateId)) return false;
  return r.material === undefined || item.material === r.material;
}

export function findMatchingInventoryItems(inventory: readonly SimInventoryItem[], req: ItemRequirementSpec): SimInventoryItem[] {
  return inventory.filter((item) => matchItemRequirement(item, req));
}

/** Total stack count the inventory holds toward the requirement. */
export function countMatchingItems(inventory: readonly SimInventoryItem[], req: ItemRequirementSpec): number {
  return findMatchingInventoryItems(inventory, req).reduce((n, item) => n + Math.max(1, item.count ?? 1), 0);
}

export interface ConsumeResult {
  ok: boolean;
  /** Items (with the taken stack size) removed from the inventory. */
  taken: SimInventoryItem[];
  required: number;
  available: number;
}

/**
 * Removes `count` matching items in inventory order when enough exist; changes nothing otherwise. Stacks shrink
 * before whole entries are removed.
 */
export function consumeMatchingItems(inventory: SimInventoryItem[], req: ItemRequirementSpec): ConsumeResult {
  const required = resolveItemRequirement(req).count;
  const available = countMatchingItems(inventory, req);
  if (available < required) return { ok: false, taken: [], required, available };
  let left = required;
  const taken: SimInventoryItem[] = [];
  for (let i = 0; i < inventory.length && left > 0; ) {
    const item = inventory[i]!;
    if (!matchItemRequirement(item, req)) {
      i++;
      continue;
    }
    const stack = Math.max(1, item.count ?? 1);
    const take = Math.min(stack, left);
    left -= take;
    taken.push({ ...item, count: take });
    if (take === stack) inventory.splice(i, 1);
    else {
      inventory[i] = { ...item, count: stack - take };
      i++;
    }
  }
  return { ok: true, taken, required, available };
}

/** Short human label for prompts and logs, such as 'Steel Western Swords' or 'item ebony-key'. */
export function describeItemRequirement(req: ItemRequirementSpec): string {
  if (req.label?.trim()) return req.label.trim();
  const r = resolveItemRequirement(req);
  const qty = r.count > 1 ? `${r.count}x ` : '';
  if (r.matchMode === 'exact') return `${qty}item '${r.itemId ?? '?'}'`;
  const mat = r.material === undefined ? 'any material' : weaponMaterialName(r.material);
  const what =
    r.matchMode === 'family' && isWeaponFamilyId(req.familyId)
      ? WEAPON_FAMILIES[req.familyId].label
      : typeof req.templateId === 'number'
        ? weaponTemplateName(req.templateId)
        : 'item';
  return r.material === undefined ? `${qty}${what} (${mat})` : `${qty}${mat} ${what}`;
}

/** Builds the inventory entries a grantItem action creates, with deterministic uids. */
export function createItemsFromSpec(spec: ItemRequirementSpec, uidPrefix: string): SimInventoryItem[] {
  const r = resolveItemRequirement(spec);
  const templateId = r.templates[0] ?? (typeof spec.templateId === 'number' ? spec.templateId : -1);
  const material = r.material ?? (r.matchMode === 'exact' ? -1 : WEAPON_MATERIALS.Iron);
  const name =
    spec.label?.trim() ||
    (r.matchMode === 'exact' ? (r.itemId ?? 'Item') : `${weaponMaterialName(material)} ${weaponTemplateName(templateId)}`);
  return [{
    uid: `${uidPrefix}:0`,
    ...(r.itemId ? { itemId: r.itemId } : {}),
    itemGroup: r.itemGroup ?? (r.matchMode === 'exact' ? 'QuestItems' : WEAPONS_ITEM_GROUP),
    templateId,
    material,
    name,
    conditionPct: 100,
    ...(r.count > 1 ? { count: r.count } : {}),
  }];
}

function optInt(v: unknown, label: string, min: number, max: number): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`Invalid ${label}: expected integer ${min}..${max}`);
  }
  return v;
}

function optBool(v: unknown, label: string): boolean | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'boolean') throw new Error(`Invalid ${label}: expected boolean`);
  return v;
}

function optStr(v: unknown, label: string, max = 128): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) {
    throw new Error(`Invalid ${label}: expected non-empty string of at most ${max} characters`);
  }
  return v.trim();
}

const SPEC_KEYS = new Set([
  'matchMode', 'itemId', 'itemGroup', 'templateId', 'familyId', 'material',
  'allowEnchanted', 'allowDamaged', 'allowQuestItems', 'consume', 'count', 'label',
]);

/** Validates untrusted JSON (MCP, files) into an ItemRequirementSpec, or throws with the offending field. */
export function parseItemRequirementSpec(raw: unknown, label = 'itemRequirement'): ItemRequirementSpec {
  if (!isRecord(raw)) throw new Error(`Invalid ${label}: expected an object`);
  const unknown = Object.keys(raw).filter((k) => !SPEC_KEYS.has(k));
  if (unknown.length > 0) throw new Error(`Unknown ${label} field(s) ${unknown.join(', ')}`);
  const mode = raw.matchMode;
  if (mode !== 'exact' && mode !== 'template' && mode !== 'family') {
    throw new Error(`Invalid ${label}.matchMode: expected 'exact', 'template', or 'family'`);
  }
  const spec: ItemRequirementSpec = { matchMode: mode };
  const itemId = optStr(raw.itemId, `${label}.itemId`);
  const itemGroup = optStr(raw.itemGroup, `${label}.itemGroup`, 64);
  const templateId = optInt(raw.templateId, `${label}.templateId`, 0, 65535);
  const familyId = optStr(raw.familyId, `${label}.familyId`, 64);
  const material = optInt(raw.material, `${label}.material`, 0, 255);
  const count = optInt(raw.count, `${label}.count`, 1, MAX_ITEM_COUNT);
  const text = optStr(raw.label, `${label}.label`, 96);
  if (mode === 'exact' && !itemId) throw new Error(`${label}.itemId is required for matchMode 'exact'`);
  if (mode === 'template' && templateId === undefined) throw new Error(`${label}.templateId is required for matchMode 'template'`);
  if (mode === 'family' && !isWeaponFamilyId(familyId)) {
    throw new Error(`${label}.familyId must be one of ${Object.keys(WEAPON_FAMILIES).join(', ')} for matchMode 'family'`);
  }
  if (itemId) spec.itemId = itemId;
  if (itemGroup) spec.itemGroup = itemGroup;
  if (templateId !== undefined) spec.templateId = templateId;
  if (familyId) spec.familyId = familyId;
  if (material !== undefined) spec.material = material;
  if (count !== undefined) spec.count = count;
  if (text) spec.label = text;
  for (const key of ['allowEnchanted', 'allowDamaged', 'allowQuestItems', 'consume'] as const) {
    const b = optBool(raw[key], `${label}.${key}`);
    if (b !== undefined) spec[key] = b;
  }
  return spec;
}

/** Validates an untrusted inventory list (for example simulate_playthrough initialInventory). */
export function parseSimInventory(raw: unknown, label = 'initialInventory'): SimInventoryItem[] {
  if (!Array.isArray(raw) || raw.length > MAX_INVENTORY_ITEMS) {
    throw new Error(`Invalid ${label}: expected an array of at most ${MAX_INVENTORY_ITEMS} items`);
  }
  return raw.map((entry, i) => {
    const at = `${label}[${i}]`;
    if (!isRecord(entry)) throw new Error(`Invalid ${at}: expected an object`);
    const templateId = optInt(entry.templateId, `${at}.templateId`, -1, 65535) ?? -1;
    const material = optInt(entry.material, `${at}.material`, -1, 255) ?? -1;
    const itemId = optStr(entry.itemId, `${at}.itemId`);
    const item: SimInventoryItem = {
      uid: optStr(entry.uid, `${at}.uid`) ?? `inv-${i}`,
      itemGroup: optStr(entry.itemGroup, `${at}.itemGroup`, 64) ?? (templateId >= 113 && templateId <= 131 ? WEAPONS_ITEM_GROUP : 'Items'),
      templateId,
      material,
      name: optStr(entry.name, `${at}.name`) ?? itemId ?? (templateId >= 0 ? `${weaponMaterialName(material)} ${weaponTemplateName(templateId)}` : 'Item'),
    };
    if (itemId) item.itemId = itemId;
    if (entry.conditionPct !== undefined) {
      const c = entry.conditionPct;
      if (typeof c !== 'number' || !Number.isFinite(c) || c < 0 || c > 100) throw new Error(`Invalid ${at}.conditionPct: expected 0..100`);
      item.conditionPct = c;
    }
    const enchanted = optBool(entry.enchanted, `${at}.enchanted`);
    const quest = optBool(entry.isQuestItem, `${at}.isQuestItem`);
    const count = optInt(entry.count, `${at}.count`, 1, MAX_ITEM_COUNT);
    if (enchanted !== undefined) item.enchanted = enchanted;
    if (quest !== undefined) item.isQuestItem = quest;
    if (count !== undefined) item.count = count;
    return item;
  });
}
