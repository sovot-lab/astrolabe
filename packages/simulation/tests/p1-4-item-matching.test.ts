import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type DocNode, type ItemRequirementSpec, type ScriptRuleComponent } from '@astrolabe/core';
import {
  WEAPON_MATERIALS as M,
  WEAPON_TEMPLATES as T,
  SimulationEngine,
  consumeMatchingItems,
  countMatchingItems,
  matchItemRequirement,
  parseItemRequirementSpec,
  resolveItemRequirement,
  simulatePlaythrough,
  type SimInventoryItem,
} from '../src/index.ts';

function weapon(uid: string, templateId: number, material: number, extra: Partial<SimInventoryItem> = {}): SimInventoryItem {
  return { uid, itemGroup: 'Weapons', templateId, material, name: `${uid}`, conditionPct: 100, ...extra };
}

const steelLongsword = weapon('steel-longsword', T.Longsword, M.Steel);
const steelKatana = weapon('steel-katana', T.Katana, M.Steel);
const ironLongsword = weapon('iron-longsword', T.Longsword, M.Iron);
const questLetter: SimInventoryItem = { uid: 'letter', itemId: 'sealed-letter', itemGroup: 'QuestItems', templateId: -1, material: -1, name: 'Sealed Letter', isQuestItem: true };

describe('P1.4 item matching modes and defaults', () => {
  it('matches exact items by id only', () => {
    const req: ItemRequirementSpec = { matchMode: 'exact', itemId: 'sealed-letter' };
    expect(matchItemRequirement(questLetter, req)).toBe(true);
    expect(matchItemRequirement({ ...questLetter, itemId: 'other' }, req)).toBe(false);
    expect(matchItemRequirement(steelLongsword, req)).toBe(false);
  });

  it('matches template plus material', () => {
    const req: ItemRequirementSpec = { matchMode: 'template', itemGroup: 'Weapons', templateId: T.Longsword, material: M.Steel };
    expect(matchItemRequirement(steelLongsword, req)).toBe(true);
    expect(matchItemRequirement(ironLongsword, req)).toBe(false);
    expect(matchItemRequirement(steelKatana, req)).toBe(false);
    expect(matchItemRequirement(ironLongsword, { ...req, material: undefined })).toBe(true);
  });

  it('rejects a Katana for western swords and accepts it for all swords', () => {
    const western: ItemRequirementSpec = { matchMode: 'family', familyId: 'western-sword', material: M.Steel };
    const all: ItemRequirementSpec = { matchMode: 'family', familyId: 'all-swords', material: M.Steel };
    expect(matchItemRequirement(steelKatana, western)).toBe(false);
    expect(matchItemRequirement(steelKatana, all)).toBe(true);
    expect(matchItemRequirement(steelLongsword, western)).toBe(true);
    expect(matchItemRequirement(weapon('steel-axe', T.War_Axe, M.Steel), all)).toBe(false);
  });

  it('rejects Iron when Steel is required', () => {
    const req: ItemRequirementSpec = { matchMode: 'family', familyId: 'western-sword', material: M.Steel };
    expect(matchItemRequirement(ironLongsword, req)).toBe(false);
    expect(countMatchingItems([ironLongsword, steelKatana], req)).toBe(0);
  });

  it('defaults allowEnchanted to false, allowDamaged to true, and allowQuestItems to false for template and family', () => {
    for (const mode of ['exact', 'template', 'family'] as const) {
      expect(resolveItemRequirement({ matchMode: mode }).allowEnchanted).toBe(false);
      expect(resolveItemRequirement({ matchMode: mode }).allowDamaged).toBe(true);
    }
    expect(resolveItemRequirement({ matchMode: 'template' }).allowQuestItems).toBe(false);
    expect(resolveItemRequirement({ matchMode: 'family' }).allowQuestItems).toBe(false);

    const family: ItemRequirementSpec = { matchMode: 'family', familyId: 'western-sword' };
    expect(matchItemRequirement({ ...steelLongsword, enchanted: true }, family)).toBe(false);
    expect(matchItemRequirement({ ...steelLongsword, enchanted: true }, { ...family, allowEnchanted: true })).toBe(true);
    expect(matchItemRequirement({ ...steelLongsword, conditionPct: 40 }, family)).toBe(true);
    expect(matchItemRequirement({ ...steelLongsword, conditionPct: 40 }, { ...family, allowDamaged: false })).toBe(false);
    expect(matchItemRequirement({ ...steelLongsword, isQuestItem: true }, family)).toBe(false);
    expect(matchItemRequirement({ ...steelLongsword, isQuestItem: true }, { ...family, allowQuestItems: true })).toBe(true);
    const template: ItemRequirementSpec = { matchMode: 'template', templateId: T.Longsword };
    expect(matchItemRequirement({ ...steelLongsword, isQuestItem: true }, template)).toBe(false);
  });

  it('consumes the requested count all-or-nothing and shrinks stacks first', () => {
    const arrows = weapon('arrows', T.Arrow, M.Iron, { count: 5 });
    const req: ItemRequirementSpec = { matchMode: 'template', templateId: T.Arrow, count: 3 };
    const inv = [arrows];
    const res = consumeMatchingItems(inv, req);
    expect(res.ok).toBe(true);
    expect(res.taken).toEqual([{ ...arrows, count: 3 }]);
    expect(inv[0]?.count).toBe(2);

    const tooMany = consumeMatchingItems(inv, { ...req, count: 4 });
    expect(tooMany).toMatchObject({ ok: false, required: 4, available: 2 });
    expect(inv[0]?.count).toBe(2);

    const two = [steelLongsword, weapon('steel-saber', T.Saber, M.Steel)];
    expect(consumeMatchingItems(two, { matchMode: 'family', familyId: 'western-sword', count: 2 }).ok).toBe(true);
    expect(two).toEqual([]);
  });

  it('validates untrusted specs strictly', () => {
    expect(parseItemRequirementSpec({ matchMode: 'family', familyId: 'all-swords', material: 1 })).toMatchObject({ familyId: 'all-swords' });
    expect(() => parseItemRequirementSpec({ matchMode: 'family', familyId: 'spoons' })).toThrow(/familyId/);
    expect(() => parseItemRequirementSpec({ matchMode: 'exact' })).toThrow(/itemId/);
    expect(() => parseItemRequirementSpec({ matchMode: 'template', templateId: 120, bogus: 1 })).toThrow(/Unknown/);
    expect(() => parseItemRequirementSpec({ matchMode: 'template', templateId: 120, count: 0 })).toThrow(/count/);
  });
});

function node(id: string, kind: DocNode['kind'], name: string, t: [number, number, number], components: DocNode['components']): DocNode {
  return { id, parentId: null, name, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
}

function deliveryDoc(itemRequirement: ItemRequirementSpec, extraActions: ScriptRuleComponent['actions'] = []) {
  const doc = createBlankDungeonDocument({ title: 'Delivery' });
  const nodes = [
    node('smith', 'flat', 'Smith', [4, 0, 4], [{ kind: 'flat', textureArchive: 182, textureRecord: 0, npcProfile: { name: 'Smith Hale', lines: ['Bring me a blade.'] } }]),
    node('rule', 'script', 'Blade Delivery', [0, 0, 0], [{
      kind: 'scriptRule',
      triggerEvent: 'onInteract',
      sourceNodeId: 'smith',
      itemRequirement,
      actions: [{ type: 'grantKey', value: 'forge-key' }, ...extraActions],
    }]),
  ];
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}

const WESTERN_STEEL: ItemRequirementSpec = { matchMode: 'family', familyId: 'western-sword', material: M.Steel, label: 'a Steel western sword' };

describe('P1.4 item delivery in SimulationEngine and simulatePlaythrough', () => {
  it('hints when the item is missing and fires once the player carries it', () => {
    const doc = deliveryDoc(WESTERN_STEEL);
    const engine = new SimulationEngine();
    engine.setInventory([steelKatana]);
    expect(engine.itemDeliveryPrompt(doc, 'smith', 'Smith Hale')).toBe('Talk to Smith Hale (wants a Steel western sword)');
    engine.interact(doc, 'smith');
    expect(engine.collectedKeys.has('forge-key')).toBe(false);
    expect(engine.messages.at(-1)).toMatch(/Smith Hale wants a Steel western sword\. You have 0 of 1/);

    engine.setInventory([steelKatana, steelLongsword]);
    expect(engine.itemDeliveryPrompt(doc, 'smith', 'Smith Hale')).toBe('Give a Steel western sword to Smith Hale');
    engine.interact(doc, 'smith');
    expect(engine.collectedKeys.has('forge-key')).toBe(true);
    expect(engine.inventory.map((i) => i.uid)).toEqual(['steel-katana']);
    expect(engine.eventLog.some((e) => e.value === 'item-delivered:steel-longsword')).toBe(true);
  });

  it('keeps the item when consume is false', () => {
    const doc = deliveryDoc({ ...WESTERN_STEEL, consume: false });
    const engine = new SimulationEngine();
    engine.setInventory([steelLongsword]);
    engine.interact(doc, 'smith');
    expect(engine.collectedKeys.has('forge-key')).toBe(true);
    expect(engine.inventory).toHaveLength(1);
  });

  it('runs grantItem and takeItem actions in the engine', () => {
    const doc = deliveryDoc({ matchMode: 'exact', itemId: 'sealed-letter' }, [
      { type: 'grantItem', itemSpec: { matchMode: 'template', templateId: T.Longsword, material: M.Dwarven } },
      { type: 'takeItem', itemSpec: { matchMode: 'template', templateId: T.Arrow, count: 2 } },
    ]);
    const engine = new SimulationEngine();
    engine.setInventory([questLetter, weapon('arrows', T.Arrow, M.Iron, { count: 3 })]);
    engine.interact(doc, 'smith');
    expect(engine.inventory.find((i) => i.templateId === T.Longsword)).toMatchObject({ material: M.Dwarven, name: 'Dwarven Longsword' });
    expect(engine.inventory.find((i) => i.uid === 'arrows')?.count).toBe(1);
    expect(engine.inventory.some((i) => i.uid === 'letter')).toBe(false);
  });

  it('threads initialInventory through simulatePlaythrough', () => {
    const doc = deliveryDoc(WESTERN_STEEL, [{ type: 'grantItem', itemSpec: { matchMode: 'exact', itemId: 'forge-pass', label: 'Forge Pass' } }]);
    const steps = [{ kind: 'interact' as const, nodeId: 'smith' }];
    const without = simulatePlaythrough(doc, undefined, steps);
    expect(without.keysCollected).not.toContain('forge-key');
    expect(without.inventory).toEqual([]);

    const withSword = simulatePlaythrough(doc, undefined, steps, { initialInventory: [steelLongsword] });
    expect(withSword.keysCollected).toContain('forge-key');
    expect(withSword.inventory?.map((i) => i.itemId ?? i.uid)).toEqual(['forge-pass']);

    const withKatana = simulatePlaythrough(doc, undefined, steps, { initialInventory: [steelKatana] });
    expect(withKatana.keysCollected).not.toContain('forge-key');
  });
});
