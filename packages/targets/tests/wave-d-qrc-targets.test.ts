import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  migrateDocumentToV4,
  sha256Hex,
  type AstrolabeDocument,
  type StageLiquidPlane,
} from '@astrolabe/core';
import {
  buildForkHookCompileRequest,
  dfoTarget,
  dfuTarget,
  generateDfuQrcQuest,
  validateDfuQrcSource,
} from '@astrolabe/targets';

const decoder = new TextDecoder();

function makeRichDoc(): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  const room = doc.rootOrder[0]!;
  doc.nodes['npc-guide'] = {
    id: 'npc-guide',
    parentId: room,
    name: 'Brother Aldric',
    kind: 'flat',
    t: [4, 0, 4],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'flat',
      textureArchive: 184,
      textureRecord: 2,
      npcProfile: {
        name: 'Brother Aldric',
        lines: ['The crypt seal broke at dusk.', 'Carry the lantern well.'],
        routeNodeId: 'patrol-1',
        heightM: 1.8,
        yawDeg: 90,
        conditionalLines: [{ whenKeyId: 'shrine-key', lines: ['You found the shrine key.'] }],
      },
    }],
  };
  doc.children[room]!.push('npc-guide');
  doc.nodes['boss-crypt'] = {
    id: 'boss-crypt',
    parentId: room,
    name: 'Crypt Warden',
    kind: 'encounter',
    t: [8, 0, 8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'encounter',
      enemyId: 15,
      enemyName: 'Skeleton Warrior',
      displayName: 'Crypt Warden',
      count: 1,
      levelTier: 4,
      behavior: 'boss',
      hp: 250,
      dropsKeyId: 'warden-key',
    }],
  };
  doc.children[room]!.push('boss-crypt');
  doc.nodes['beat-boss'] = {
    id: 'beat-boss',
    parentId: room,
    name: 'Boss Defeated',
    kind: 'scenario',
    t: [8, 0, 8],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'scenarioBeat', beatKind: 'bossDefeat', order: 3, title: 'Warden Falls', text: 'The crypt falls silent.' }],
  };
  doc.children[room]!.push('beat-boss');
  doc.nodes['beat-exit'] = {
    id: 'beat-exit',
    parentId: room,
    name: 'Exit Unlocked',
    kind: 'scenario',
    t: [10, 0, 10],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 4, title: 'Escape', text: 'The outer gate stands open.', requiredKeyId: 'warden-key' }],
  };
  doc.children[room]!.push('beat-exit');
  doc.nodes['rule-key'] = {
    id: 'rule-key',
    parentId: room,
    name: 'Seal Rule',
    kind: 'script',
    t: [2, 0, 2],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'scriptRule',
      triggerEvent: 'onKeyUsed',
      conditionKeyId: 'warden-key',
      actions: [
        { type: 'message', value: 'The ancient lock yields.' },
        { type: 'grantKey', value: 'vault-sigil' },
      ],
      targetScripts: { dfu: 'public class UnsafeHook { void Hack() {} }' },
    }],
  };
  doc.children[room]!.push('rule-key');
  doc.nodes['sound-drip'] = {
    id: 'sound-drip',
    parentId: room,
    name: 'Cavern Drip',
    kind: 'sound',
    t: [5, 1, 5],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'ambientSound', soundIndex: 7, soundName: 'Water Drip', radius: 10, volume: 0.6, loop: true }],
  };
  doc.children[room]!.push('sound-drip');
  return doc;
}

const SAMPLE_LIQUID: StageLiquidPlane = {
  key: 'flooded-hall',
  name: 'Flooded Hall',
  kind: 'water',
  t: [12, -0.5, 12],
  size: [16, 16],
  depth: 2.5,
  color: [0.1, 0.35, 0.5, 0.75],
  fogColor: [0.05, 0.15, 0.2],
  fogDensity: 0.08,
  swimmable: true,
};

describe('Wave D: DFU QRC generator/validator, inert runtime exports, DFO enrichment, and v4 fork forwarding', () => {
  it('generates valid DFU QRC quests that pass validateDfuQrcSource cleanly', () => {
    const rich = makeRichDoc();
    rich.stage.name = '9th Crypt: Echoes!';
    const gen = generateDfuQrcQuest(rich);
    expect(gen.questId).toMatch(/^[A-Z][A-Z0-9]{0,19}$/);
    expect(gen.filePath).toBe(`StreamingAssets/Quests/${gen.questId}.txt`);
    expect(gen.source).toContain(`Place _dungeon_ permanent Astrolabe_${gen.questId}`);
    expect(gen.source).toContain('Item _key1_ letter');
    expect(gen.source).toContain('Foe _boss1_ is');
    expect(gen.source).toContain('Person _npc1_ group Questor male');
    expect(gen.source).toContain('Brother Aldric:');
    expect(gen.source).toContain('end quest');
    expect(gen.messageCount).toBeGreaterThanOrEqual(5);

    const check = validateDfuQrcSource(gen.source);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    expect(check.warnings).toEqual([]);
    expect(check.symbols.messages.every((id) => id >= 1010 && id <= 1099)).toBe(true);
    expect(check.symbols.variables).toContain('_dungeon_');
    expect(check.symbols.tasks).toContain('_entered_');
    expect(check.symbols.tasks).toContain('_victory_');

    // Empty stage still produces a valid minimal quest.
    const empty = createTwoRoomCryptFixture();
    empty.nodes = {};
    empty.rootOrder = [];
    empty.children = {};
    empty.stage.name = '!!!';
    const emptyGen = generateDfuQrcQuest(empty);
    expect(emptyGen.questId).toBe('ASTROLABE001');
    expect(validateDfuQrcSource(emptyGen.source).ok).toBe(true);
  });

  it('reports line-numbered QRC syntax and symbol errors accurately', () => {
    const bad = [
      'Quest: bad id!',
      'QRC:',
      'Message: 1000',
      'Reserved ID line',
      '<--->',
      'Message: 1000',
      'Duplicate id line',
      'QBN:',
      'Place _dungeon_ permanent',
      '_entry_ task: pc at _missing_',
      '    say 1999',
      '    when _later_',
      '',
      '_later_ task:',
      '    log 1000',
    ].join('\n');
    const res = validateDfuQrcSource(bad);
    expect(res.ok).toBe(false);
    const codes = res.errors.map((e) => e.code);
    expect(codes).toContain('INVALID_QUEST_ID');
    expect(codes).toContain('INVALID_PLACE_DECL');
    expect(codes).toContain('INVALID_QBN_ACTION');
    expect(codes).toContain('DUPLICATE_MESSAGE_ID');
    expect(codes).toContain('UNDECLARED_SYMBOL');
    expect(codes).toContain('UNKNOWN_MESSAGE_REF');
    expect(res.warnings.map((w) => w.code)).toContain('RESERVED_MESSAGE_ID');
    expect(res.warnings.map((w) => w.code)).toContain('EMPTY_MESSAGE_VARIANT');
    expect(res.errors.every((e) => e.line >= 1)).toBe(true);
    // Forward task reference _later_ must not trigger UNDECLARED_SYMBOL.
    expect(res.errors.some((e) => e.message.includes('_later_'))).toBe(false);

    const missing = validateDfuQrcSource('DisplayName: Empty');
    expect(missing.ok).toBe(false);
    expect(missing.errors.map((e) => e.code)).toEqual(
      expect.arrayContaining(['MISSING_QUEST_HEADER', 'MISSING_QRC_SECTION', 'MISSING_QBN_SECTION']),
    );

    const stray = validateDfuQrcSource('Quest: STRAY1\nQRC:\n<--->\nQBN:\nPlace _dungeon_ remote dungeon\n');
    expect(stray.ok).toBe(true);
    expect(stray.warnings.map((w) => w.code)).toContain('STRAY_TERMINATOR');
  });

  it('emits compilable DFU quest, inert sidecars, manifest.json, and zero .cs files', async () => {
    const doc = makeRichDoc();
    const project = migrateDocumentToV4(doc);
    project.stages[project.entryStageId]!.environment.liquids = [SAMPLE_LIQUID];

    const res = await dfuTarget.compile(project);
    expect(res.summary.zeroSilentDrops).toBe(true);
    expect(res.files.some((f) => f.path.toLowerCase().endsWith('.cs'))).toBe(false);

    const questFile = res.files.find((f) => f.path.startsWith('StreamingAssets/Quests/') && f.path.endsWith('.txt'));
    expect(questFile).toBeDefined();
    expect(validateDfuQrcSource(decoder.decode(questFile!.bytes)).ok).toBe(true);
    expect(res.files.some((f) => f.path === 'Handoff/dfu-scenario-quest.txt')).toBe(true);

    const npcs = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'AstrolabeScripts/npcs.json')!.bytes));
    const guideNpc = npcs.npcs.find((n: { nodeId: string }) => n.nodeId === 'npc-guide');
    expect(guideNpc).toBeDefined();
    expect(guideNpc.routeNodeId).toBe('patrol-1');
    expect(guideNpc.conditionalLines).toHaveLength(1);

    const liquids = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'AstrolabeScripts/liquids.json')!.bytes));
    expect(liquids.liquids).toHaveLength(1);
    expect(liquids.liquids[0].key).toBe('flooded-hall');

    const manifest = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'AstrolabeScripts/manifest.json')!.bytes));
    expect(manifest.format).toBe('astrolabe-runtime/1');
    expect(manifest.questFile).toBe(questFile!.path);
    expect(manifest.sidecars).toEqual(expect.arrayContaining([
      'AstrolabeScripts/custom-encounters.json',
      'AstrolabeScripts/patrol-paths.json',
      'AstrolabeScripts/script-rules.json',
      'AstrolabeScripts/ambient-sounds.json',
      'AstrolabeScripts/npcs.json',
      'AstrolabeScripts/liquids.json',
    ]));
    for (const sc of manifest.sidecars) {
      expect(res.files.some((f) => f.path === sc)).toBe(true);
    }
  });

  it('uses valid qrcOverride and omits broken qrcOverride while surfacing validator diagnostics', async () => {
    const doc = makeRichDoc();
    doc.qrcOverride = 'Quest: CUSTOMOVR1\nQRC:\nQBN:\n_entry_ task:\n    say 1555\n    pc at _ghost_\n';
    const res = await dfuTarget.compile(doc);
    expect(res.files.find((f) => f.path === 'StreamingAssets/Quests/CUSTOMOVR1.txt')).toBeUndefined();
    const manifest = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'AstrolabeScripts/manifest.json')!.bytes));
    expect(manifest.questFile).toBeNull();
    expect(res.diagnostics.some((d) => d.code === 'DFU_QRC_UNKNOWN_MESSAGE_REF')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'DFU_QRC_UNDECLARED_SYMBOL')).toBe(true);
    expect(res.diagnostics.some((d) => d.code === 'DFU_QRC_INVALID_QBN_ACTION')).toBe(true);

    doc.qrcOverride = 'Quest: CUSTOMOVR2\nQRC:\n\nMessage: 1010\nHello.\n\nQBN:\nPlace _dungeon_ remote dungeon\n\n\tpc at _dungeon_ set _done_\n\n_done_ task:\n    say 1010\n    end quest\n';
    const okRes = await dfuTarget.compile(doc);
    const okOut = okRes.files.find((f) => f.path === 'StreamingAssets/Quests/CUSTOMOVR2.txt');
    expect(okOut).toBeDefined();
    expect(decoder.decode(okOut!.bytes)).toBe(doc.qrcOverride);
    const okManifest = JSON.parse(decoder.decode(okRes.files.find((f) => f.path === 'AstrolabeScripts/manifest.json')!.bytes));
    expect(okManifest.questFile).toBe('StreamingAssets/Quests/CUSTOMOVR2.txt');
  });

  it('enriches DFO output with npcs, liquids, and qrcOverride while keeping zeroSilentDrops', async () => {
    const doc = makeRichDoc();
    doc.qrcOverride = 'Quest: DFOOVR1\nQRC:\nQBN:\nPlace _dungeon_ permanent\n';
    const project = migrateDocumentToV4(doc);
    project.stages[project.entryStageId]!.environment.liquids = [SAMPLE_LIQUID];

    const res = await dfoTarget.compile(project);
    expect(res.summary.zeroSilentDrops).toBe(true);
    const manifest = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/manifest.json')!.bytes));
    expect(manifest.npcCount).toBeGreaterThanOrEqual(1);
    expect(manifest.liquidCount).toBe(1);
    expect(manifest.qrcOverride).toBe(doc.qrcOverride);

    const scripts = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/scripts.json')!.bytes));
    expect(scripts.npcs).toHaveLength(manifest.npcCount);
    const guideNpc = scripts.npcs.find((n: { nodeId: string }) => n.nodeId === 'npc-guide');
    expect(guideNpc).toBeDefined();
    expect(guideNpc.routeNodeId).toBe('patrol-1');
    expect(guideNpc.conditionalLines).toHaveLength(1);
    expect(scripts.liquids).toHaveLength(1);
    expect(scripts.liquids[0].kind).toBe('water');
  });

  it('forwards the full v4 project untouched through buildForkHookCompileRequest', async () => {
    const doc = makeRichDoc();
    doc.qrcOverride = 'Quest: FORKQRC1\nQRC:\nQBN:\nPlace _dungeon_ permanent\n';
    const project = migrateDocumentToV4(doc);
    const stage = project.stages[project.entryStageId]!;
    stage.environment.liquids = [SAMPLE_LIQUID];
    stage.environment.ground = { mode: 'groundSnap', padHalfExtentM: 32, padY: 1.5, snapObjects: true };
    stage.environment.atmosphere.ambientSound = 'cavern-wind';
    const hash = await sha256Hex(new Uint8Array([1, 2, 3]));
    project.assets[hash] = { hash, kind: 'binary', byteLength: 3, label: 'extra.bin' };

    const req = buildForkHookCompileRequest('custom-fork', project);
    expect(req.project).toBe(project);
    expect(req.project.stages[req.stageId]!.environment.liquids).toEqual([SAMPLE_LIQUID]);
    expect(req.project.stages[req.stageId]!.environment.ground).toEqual(stage.environment.ground);
    expect(req.project.stages[req.stageId]!.environment.atmosphere.ambientSound).toBe('cavern-wind');
    expect(req.project.stages[req.stageId]!.qrcOverride).toBe(doc.qrcOverride);
    expect(req.project.assets[hash]).toEqual(project.assets[hash]);
  });
});
