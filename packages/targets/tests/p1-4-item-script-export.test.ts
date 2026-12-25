import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  migrateDocumentToV4,
  type AstrolabeDocument,
  type DocNode,
  type ItemRequirementSpec,
  type ScriptRuleAction,
} from '@astrolabe/core';
import { dfoTarget, dfuTarget, generateDfuQrcQuest, validateDfuQrcSource } from '@astrolabe/targets';

const decoder = new TextDecoder();

function addNode(doc: AstrolabeDocument, n: Omit<DocNode, 'parentId' | 'r' | 's'>): void {
  const room = doc.rootOrder[0]!;
  doc.nodes[n.id] = { ...n, parentId: room, r: [0, 0, 0], s: [1, 1, 1] };
  doc.children[room]!.push(n.id);
}

function deliveryDoc(itemRequirement: ItemRequirementSpec, actions: ScriptRuleAction[] = [{ type: 'grantKey', value: 'forge-key' }]): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  addNode(doc, {
    id: 'npc-smith',
    name: 'Smith Hale',
    kind: 'flat',
    t: [4, 0, 4],
    components: [{ kind: 'flat', textureArchive: 182, textureRecord: 0, npcProfile: { name: 'Smith Hale', lines: ['Bring me what I asked for.'] } }],
  });
  addNode(doc, {
    id: 'rule-delivery',
    name: 'Smith Delivery',
    kind: 'script',
    t: [2, 0, 2],
    components: [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'npc-smith', itemRequirement, actions }],
  });
  return doc;
}

const json = (files: Array<{ path: string; bytes: Uint8Array }>, path: string) => {
  const f = files.find((x) => x.path === path);
  if (!f) throw new Error(`missing ${path}`);
  return JSON.parse(decoder.decode(f.bytes));
};

describe('P1.4 exact item delivery lowers to DFU QRC', () => {
  it('places the toting clause before clicked npc for the same NPC and validates cleanly', () => {
    const doc = deliveryDoc({ matchMode: 'exact', itemId: 'sealed-letter' }, [
      { type: 'message', value: 'Hale breaks the seal.' },
      { type: 'grantItem', itemSpec: { matchMode: 'exact', itemId: 'forge-pass' } },
    ]);
    const gen = generateDfuQrcQuest(doc);
    const src = gen.source;
    expect(src).toContain('Item _item1_ letter');
    expect(src).toContain('Item _item2_ letter');
    const toting = src.indexOf('toting _item1_ and _npc1_ clicked');
    const clicked = src.indexOf('clicked npc _npc1_');
    expect(toting).toBeGreaterThan(0);
    expect(clicked).toBeGreaterThan(toting);
    expect(src).toMatch(/toting _item1_ and _npc1_ clicked\n {4}say \d+\n {4}get item _item2_/);

    const check = validateDfuQrcSource(src);
    expect(check.errors).toEqual([]);
    expect(check.ok).toBe(true);
    // The fixture crypt has its own loot key and lever rule, which DFU warns about.
    expect(gen.warnings.map((w) => w.code)).toEqual(['LOOT_KEY_ON_ENTRY', 'RULE_TRIGGER_UNSUPPORTED', 'ITEM_ON_ENTRY']);
  });

  it('warns that DFU consumes the item on toting when consume is off', () => {
    const gen = generateDfuQrcQuest(deliveryDoc({ matchMode: 'exact', itemId: 'sealed-letter', consume: false }));
    expect(gen.warnings.map((w) => w.code)).toContain('TOTING_CONSUMES_ITEM');
    expect(validateDfuQrcSource(gen.source).ok).toBe(true);
  });

  it('accepts the toting pattern in the QBN validator and rejects malformed variants', () => {
    const base = ['Quest: ITEMTEST', 'QRC:', 'QBN:', 'Item _item1_ letter', 'Person _npc1_ group Questor male', '_rule1_ task:'];
    expect(validateDfuQrcSource([...base, '    toting _item1_ and _npc1_ clicked'].join('\n')).errors).toEqual([]);
    expect(validateDfuQrcSource([...base, '    toting _item1_ _npc1_ clicked'].join('\n')).ok).toBe(false);
  });
});

describe('P1.4 template and family rules export as runtime data', () => {
  const FAMILY: ItemRequirementSpec = { matchMode: 'family', familyId: 'western-sword', material: 1 };
  const TEMPLATE: ItemRequirementSpec = { matchMode: 'template', itemGroup: 'Weapons', templateId: 120, material: 1, count: 2 };

  for (const [mode, spec] of [['family', FAMILY], ['template', TEMPLATE]] as const) {
    it(`marks a ${mode} rule adapted and runtimeRequired with zero silent drops, and emits no toting clause`, async () => {
      const doc = deliveryDoc(spec);
      const res = await dfuTarget.compile(migrateDocumentToV4(doc));
      expect(res.summary.zeroSilentDrops).toBe(true);
      const entry = res.ledger.find((l) => l.nodeId === 'rule-delivery');
      expect(entry).toMatchObject({ disposition: 'adapted', runtimeRequired: true });
      expect(entry?.reason).toMatch(/runtime companion/);
      expect(entry?.reason).toMatch(/cannot match arbitrary items/);

      const quest = res.files.find((f) => f.path.startsWith('StreamingAssets/Quests/'));
      if (quest) {
        const src = decoder.decode(quest.bytes);
        expect(src).not.toContain('toting');
        expect(validateDfuQrcSource(src).ok).toBe(true);
      }

      const rules = json(res.files, 'AstrolabeScripts/script-rules.json').rules;
      const rule = rules.find((r: { nodeId: string }) => r.nodeId === 'rule-delivery');
      expect(rule.itemRequirement).toEqual({
        ...spec,
        allowEnchanted: false,
        allowDamaged: true,
        allowQuestItems: false,
        consume: true,
        count: spec.count ?? 1,
      });
    });
  }

  it('forwards itemRequirement and grantItem/takeItem into script-rules.json and dfo/scripts.json', async () => {
    const actions: ScriptRuleAction[] = [
      { type: 'grantItem', itemSpec: { matchMode: 'template', templateId: 120, material: 4 } },
      { type: 'takeItem', itemSpec: { matchMode: 'family', familyId: 'axe', count: 1, allowEnchanted: true } },
    ];
    const doc = deliveryDoc(FAMILY, actions);

    const dfu = await dfuTarget.compile(migrateDocumentToV4(doc));
    const dfuRule = json(dfu.files, 'AstrolabeScripts/script-rules.json').rules.find((r: { nodeId: string }) => r.nodeId === 'rule-delivery');
    expect(dfuRule.itemRequirement.familyId).toBe('western-sword');
    expect(dfuRule.actions.map((a: { type: string }) => a.type)).toEqual(['grantItem', 'takeItem']);
    expect(dfuRule.actions[0].itemSpec).toMatchObject({ matchMode: 'template', templateId: 120, material: 4, allowEnchanted: false, allowQuestItems: false });
    expect(dfuRule.actions[1].itemSpec).toMatchObject({ matchMode: 'family', familyId: 'axe', allowEnchanted: true });
    expect(dfu.ledger.find((l) => l.nodeId === 'rule-delivery')?.reason).toMatch(/2 grantItem\/takeItem action\(s\)/);

    const dfo = await dfoTarget.compile(migrateDocumentToV4(doc));
    expect(dfo.summary.zeroSilentDrops).toBe(true);
    const dfoRule = json(dfo.files, 'dfo/scripts.json').scriptRules.find((r: { nodeId: string }) => r.nodeId === 'rule-delivery');
    expect(dfoRule.itemRequirement).toMatchObject({ matchMode: 'family', familyId: 'western-sword', material: 1 });
    expect(dfoRule.actions.map((a: { type: string }) => a.type)).toEqual(['grantItem', 'takeItem']);
    expect(dfo.ledger.find((l) => l.nodeId === 'rule-delivery')).toMatchObject({ disposition: 'adapted', runtimeRequired: true });
  });
});
