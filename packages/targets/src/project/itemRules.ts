import type { DocNode, ItemRequirementSpec, ScriptRuleAction, ScriptRuleComponent } from '@astrolabe/core';

/**
 * Item-delivery lowering shared by the DFU, Bunnyfall, and DFO targets. Vanilla DFU QRC can only check for a
 * quest item the quest itself declared, so an 'exact' requirement on an NPC lowers to a native
 * `toting ... and ... clicked` clause. Template and family matching need the companion runtime, and the
 * ledger says so instead of pretending QRC can match arbitrary items.
 */

const ITEM_ACTIONS = new Set<ScriptRuleAction['type']>(['grantItem', 'takeItem']);

/** Exact item ID when the requirement can lower to a QRC toting clause, else null. */
export function exactQrcItemId(spec: ItemRequirementSpec | undefined): string | null {
  return spec?.matchMode === 'exact' && typeof spec.itemId === 'string' && spec.itemId.trim() ? spec.itemId.trim() : null;
}

/** Fills the documented defaults so runtimes never guess: enchanted off, damaged on, quest items only for exact. */
export function normalizeItemRequirement(spec: ItemRequirementSpec): ItemRequirementSpec {
  return {
    ...spec,
    allowEnchanted: spec.allowEnchanted ?? false,
    allowDamaged: spec.allowDamaged ?? true,
    allowQuestItems: spec.allowQuestItems ?? spec.matchMode === 'exact',
    consume: spec.consume ?? true,
    count: Math.max(1, Math.floor(spec.count ?? 1)),
  };
}

/** Script-rule JSON fields for runtime sidecars: the normalized requirement plus normalized action item specs. */
export function itemRuleExportFields(rule: ScriptRuleComponent): {
  itemRequirement?: ItemRequirementSpec;
  actions: ScriptRuleAction[];
} {
  const actions = rule.actions.map((a) => (a.itemSpec ? { ...a, itemSpec: normalizeItemRequirement(a.itemSpec) } : a));
  return rule.itemRequirement ? { itemRequirement: normalizeItemRequirement(rule.itemRequirement), actions } : { actions };
}

/** Ledger reason suffix that states how the item parts of a rule were lowered. */
export function itemRuleLedgerNote(rule: ScriptRuleComponent, qrcCapable: boolean): string {
  const req = rule.itemRequirement;
  const parts: string[] = [];
  if (req) {
    parts.push(
      exactQrcItemId(req) && qrcCapable
        ? ` Exact item '${exactQrcItemId(req)}' also lowers to a QRC 'toting ... clicked' clause when the rule targets an NPC.`
        : ` Item requirement (${req.matchMode}) is matched by the runtime companion; vanilla quest scripts cannot match ${req.matchMode === 'exact' ? 'this item' : 'arbitrary items by template or family'}.`,
    );
  }
  const itemActions = rule.actions.filter((a) => ITEM_ACTIONS.has(a.type)).length;
  if (itemActions > 0) parts.push(` ${itemActions} grantItem/takeItem action(s) run in the runtime companion.`);
  return parts.join('');
}

/** The runtime companion spawns by enemy id, so an empty spawn value takes the target encounter's id. */
export function withSpawnEnemyIds(rule: ScriptRuleComponent, nodes: Readonly<Record<string, DocNode>>): ScriptRuleComponent {
  const actions = rule.actions.map((a) => {
    if (a.type !== 'spawn' || a.value || !a.targetNodeId) return a;
    const enc = nodes[a.targetNodeId]?.components.find((c) => c.kind === 'encounter');
    return enc?.kind === 'encounter' ? { ...a, value: String(enc.enemyId) } : a;
  });
  return { ...rule, actions };
}
