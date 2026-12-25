import { listAllNodes, type AstrolabeDocument } from '@astrolabe/core';
import { exactQrcItemId } from '../project/itemRules.ts';
import { authoredPlaceName } from './placeTable.ts';
import type { DfuQrcDiagnostic, DfuQrcGenerationResult, DfuQuestLinks } from './types.ts';

const DFU_MONSTER_FOES = 'Giant_rat,Imp,Spriggan,Giant_bat,Grizzley_bear,Sabretooth_tiger,Spider,Orc,Centaur,Werewolf,Nymph,Slaughterfish,Orc_sergeant,Harpy,Wereboar,Skeletal_warrior,Giant,Zombie,Ghost,Mummy,Giant_scorpion,Orc_shaman,Gargoyle,Wraith,Orc_warlord,Frost_daedra,Fire_daedra,Daedroth,Vampire,Daedra_seducer,Ancient_vampire,Daedra_lord,Lich,Ancient_lich,Dragonling_souless,Fire_atronach,Iron_atronach,Flesh_atronach,Ice_atronach,,Dragonling,Dreugh,Lamia'.split(',');
const DFU_HUMAN_FOES = 'Mage,Spellsword,Battle_mage,Sorcerer,Healer,Nightblade,Bard,Burglar,Rogue,Acrobat,Thief,Assassin,Monk,Archer,Ranger,Barbarian,Warrior,Knight'.split(',');
const cleanLine = (text: string): string => text.replace(/[\r\n]+/g, ' ').trim();
// Parser.cs treats any line starting with these keywords as structure, even inside message text.
const RESERVED_LINE_RE = /^(?:quest|displayname|qrc|qbn)\s*:|^-/i;
const messageText = (text: string): string => {
  const line = cleanLine(text) || '...';
  return RESERVED_LINE_RE.test(line) ? `Beat ${line}` : line;
};
export function resolveDfuFoeKey(enemyId: number, enemyName?: string): { key: string; known: boolean } {
  const id = Math.round(enemyId);
  if (id >= 0 && id < DFU_MONSTER_FOES.length && DFU_MONSTER_FOES[id]) return { key: DFU_MONSTER_FOES[id]!, known: true };
  if (id >= 128 && id < 128 + DFU_HUMAN_FOES.length && DFU_HUMAN_FOES[id - 128]) return { key: DFU_HUMAN_FOES[id - 128]!, known: true };
  const norm = (enemyName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const hit = [...DFU_MONSTER_FOES, ...DFU_HUMAN_FOES].find((k) => k && k.toLowerCase().replace(/_/g, '') === norm);
  return hit ? { key: hit, known: true } : { key: 'Skeletal_warrior', known: false };
}

function deriveQuestId(doc: AstrolabeDocument): string {
  const raw = `${doc.stage.name || doc.id || 'ASTROLABE'}`.toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const safe = raw.slice(0, 20) || 'ASTROLABE001';
  return /^[0-9]/.test(safe) ? `Q${safe}`.slice(0, 20) : safe;
}

/** Generates parser-exact DFU QRC quest source from beats, encounters, loot keys, NPCs, and rules. */
export function generateDfuQrcQuest(doc: AstrolabeDocument): DfuQrcGenerationResult {
  const questId = deriveQuestId(doc);
  const title = cleanLine(doc.title || doc.stage.name || questId);
  const placeName = authoredPlaceName(questId);
  const links: DfuQuestLinks = { foes: [], people: [], rules: [] };
  const qrc: string[] = [];
  const decls: string[] = [`Place _dungeon_ permanent ${placeName}`];
  const tasks: string[] = [];
  const startup: string[] = [];
  const warnings: DfuQrcDiagnostic[] = [];
  const keys = new Map<string, string>();
  const items = new Map<string, string>();
  const keyTasks = new Map<string, string>();
  const msgIds: number[] = [];
  let nextMsg = 1010, nextLogStep = 0;
  let keyIdx = 0;
  let overflowCount = 0;
  const logStep = (mId: number): string[] => (nextLogStep < 10 ? [`log ${mId} step ${nextLogStep++}`] : []);

  const addMsg = (text: string): number | null => {
    if (nextMsg > 1099) { overflowCount++; return null; }
    const id = nextMsg++;
    msgIds.push(id);
    qrc.push(`Message: ${id}`, messageText(text), '');
    return id;
  };
  const ensureKey = (rawKey?: string): string | null => {
    const k = rawKey?.trim();
    if (!k) return null;
    const hit = keys.get(k);
    if (hit) return hit;
    const sym = `_key${++keyIdx}_`;
    keys.set(k, sym);
    decls.push(`Item ${sym} letter`);
    return sym;
  };
  // An exact item becomes a quest item the quest declares, the only kind vanilla QBN can test for.
  const ensureItem = (itemId: string): string => {
    const hit = items.get(itemId);
    if (hit) return hit;
    const sym = `_item${items.size + 1}_`;
    items.set(itemId, sym);
    decls.push(`Item ${sym} letter`);
    return sym;
  };

  const nodes = listAllNodes(doc);
  const beats = nodes.flatMap((n) => n.components.filter((c) => c.kind === 'scenarioBeat')).sort((a, b) => a.order - b.order);
  const encounters = nodes.flatMap((n) => n.components.flatMap((c) => (c.kind === 'encounter' ? [{ nodeId: n.id, c }] : [])));
  const loots = nodes.flatMap((n) => n.components.filter((c) => c.kind === 'loot'));
  const npcs = nodes.flatMap((n) => n.components.flatMap((c) => (c.kind === 'flat' && c.npcProfile ? [{ nodeId: n.id, prof: c.npcProfile }] : [])));
  const rules = nodes.flatMap((n) => n.components.flatMap((c) => (c.kind === 'scriptRule' ? [{ nodeId: n.id, c }] : [])));

  const entryMsgs: number[] = [];
  const defeatMsgs: number[] = [];
  let victoryMsgId: number | null = null;
  for (const c of beats) {
    ensureKey(c.requiredKeyId);
    const id = addMsg(`${c.title}: ${c.text}`);
    if (id === null) continue;
    if (c.beatKind === 'entryMessage' || c.beatKind === 'objective') entryMsgs.push(id);
    else if (c.beatKind === 'bossDefeat') defeatMsgs.push(id);
    else if (c.beatKind === 'exitUnlock') victoryMsgId = id;
  }
  if (victoryMsgId === null) victoryMsgId = addMsg(`You have completed ${title}.`);

  const obtainable = new Set<string>();
  // Tasks that are done as soon as the player walks in.
  const entryTasks = new Set<string>(['_entered_']);
  const omittedRules: string[] = [];
  // DFU clears a 'pc at' task whenever the player leaves, so it only starts the task that must happen once.
  startup.push('pc at _dungeon_ set _inside_');
  tasks.push('_inside_ task:\n    start task _entered_');
  tasks.push(['_entered_ task:', ...entryMsgs.flatMap((m) => [`    say ${m}`, ...logStep(m).map((l) => `    ${l}`)])].join('\n'));
  loots.forEach((c, i) => {
    const rawKey = c.grantsKeyId ?? c.keyId;
    const kSym = ensureKey(rawKey);
    if (kSym) {
      const tSym = `_loot${i + 1}_`;
      if (rawKey) { keyTasks.set(rawKey, tSym); obtainable.add(rawKey.trim()); }
      tasks.push(`${tSym} task:\n    when _entered_\n    get item ${kSym}`);
      entryTasks.add(tSym);
    }
  });

  if (keys.size > 0 && loots.some((c) => (c.grantsKeyId ?? c.keyId)?.trim())) {
    warnings.push({ severity: 'warn', line: 1, code: 'LOOT_KEY_ON_ENTRY', message: 'DFU quests cannot put a key in an authored chest, so loot keys are given on entering the quest dungeon.' });
  }

  const bossTasks: string[] = [];
  const slainTasks = new Map<string, string>();
  encounters.forEach(({ nodeId, c }, i) => {
    const sym = `_boss${i + 1}_`;
    const taskSym = `_slain${i + 1}_`;
    const foe = resolveDfuFoeKey(c.enemyId, c.displayName ?? c.enemyName);
    if (!foe.known) warnings.push({ severity: 'warn', line: 1, code: 'UNKNOWN_FOE_ID', message: `Unknown enemyId ${c.enemyId}; using '${foe.key}' in QBN.` });
    // Foe.cs clamps a quest foe count to 8.
    const count = Math.max(1, Math.min(8, Math.round(c.count) || 1));
    if (c.count > 8) warnings.push({ severity: 'warn', line: 1, code: 'FOE_COUNT_CLAMPED', message: `A DFU quest foe holds at most 8, not ${c.count}.` });
    decls.push(`Foe ${sym} is ${count > 1 ? `${count} ` : ''}${foe.key}`);
    if (!slainTasks.has(nodeId)) slainTasks.set(nodeId, taskSym);
    startup.unshift(`place foe ${sym} at _dungeon_`);
    links.foes.push({ nodeId, symbol: sym });
    const dropSym = ensureKey(c.dropsKeyId);
    if (c.dropsKeyId) { keyTasks.set(c.dropsKeyId, taskSym); obtainable.add(c.dropsKeyId.trim()); }
    const dm = defeatMsgs[i] ?? defeatMsgs[0];
    const lines = [`killed ${count} ${sym}`, ...(dropSym ? [`get item ${dropSym}`] : []), ...(dm !== undefined ? [`say ${dm}`, ...logStep(dm)] : [])];
    tasks.push(`${taskSym} task:\n    ${lines.join('\n    ')}`);
    bossTasks.push(taskSym);
  });

  const npcSyms = new Map<string, string>();
  const talkTasks: string[] = [];
  const npcTalk = new Map<string, string>();
  npcs.forEach(({ nodeId, prof }, i) => {
    const sym = `_npc${i + 1}_`;
    if (!npcSyms.has(nodeId)) npcSyms.set(nodeId, sym);
    links.people.push({ nodeId, symbol: sym });
    decls.push(`Person ${sym} group Questor male`);
    startup.unshift(`place npc ${sym} at _dungeon_`);
    const mId = addMsg(`${prof.name}: ${prof.lines.join(' ') || prof.dialogueNodes?.[0]?.text || 'Greetings.'}`);
    if (!npcTalk.has(nodeId)) npcTalk.set(nodeId, `_talk${i + 1}_`);
    talkTasks.push(`_talk${i + 1}_ task:\n    ${[`clicked npc ${sym}`, ...(mId !== null ? [`say ${mId}`] : [])].join('\n    ')}`);
  });

  // DFU checks 'toting' before 'clicked npc' on the same NPC only when the toting task comes first in QBN.
  const deliveryTasks: string[] = [];
  const ruleTasks: string[] = [];
  const conditional: Array<{ condition?: string; needs?: string; grants: string[]; gives: string[]; task: string; nodeId: string }> = [];
  rules.forEach(({ nodeId, c }, i) => {
    const source = c.sourceNodeId ?? nodeId;
    const exactId = exactQrcItemId(c.itemRequirement);
    const npcSym = exactId ? npcSyms.get(source) : undefined;
    const speaks = c.actions.some((a) => (a.type === 'grantItem' ? exactQrcItemId(a.itemSpec) !== null : (a.type === 'message' || a.type === 'grantKey') && Boolean(a.value)));
    if (!speaks && !npcSym) return;
    const condKey = c.conditionKeyId?.trim();
    // A walk-in volume is not the dungeon entrance, and DFU quests cannot see the player reach it.
    const volume = doc.nodes[source]?.components.some((s) => s.kind === 'trigger');
    const after = c.triggerEvent === 'onEnter' ? (volume ? undefined : '_entered_') : c.triggerEvent === 'onKill' ? slainTasks.get(source) : c.triggerEvent === 'onInteract' ? npcTalk.get(source) : undefined;
    if (!npcSym && !after && !(c.triggerEvent === 'onKeyUsed' && condKey)) {
      omittedRules.push(nodeId);
      warnings.push({ severity: 'warn', line: 1, code: 'RULE_TRIGGER_UNSUPPORTED', message: `Script rule '${nodeId}' (${c.triggerEvent}) has no DFU quest trigger and is left out of the quest.` });
      return;
    }
    if (!npcSym && c.triggerEvent === 'onKeyUsed') warnings.push({ severity: 'warn', line: 1, code: 'RULE_TRIGGER_APPROXIMATED', message: `DFU quests cannot see a key being used, so rule '${nodeId}' runs once the player holds it.` });
    const condSym = ensureKey(condKey);
    const deliverSym = exactId && npcSym ? ensureItem(exactId) : null;
    const taskSym = `_rule${i + 1}_`;
    const lines: string[] = [];
    const grants: string[] = [];
    const gives: string[] = [];
    for (const act of c.actions) {
      const mId = act.type === 'message' && act.value ? addMsg(act.value) : null;
      const kSym = act.type === 'grantKey' && act.value ? ensureKey(act.value) : null;
      const grantId = act.type === 'grantItem' ? exactQrcItemId(act.itemSpec) : null;
      if (grantId) {
        lines.push(`get item ${ensureItem(grantId)}`);
        gives.push(grantId);
      }
      if (mId !== null) lines.push(`say ${mId}`);
      if (kSym) {
        lines.push(`get item ${kSym}`);
        grants.push(act.value!);
      }
    }
    if (deliverSym && npcSym) {
      if (c.itemRequirement?.consume === false) warnings.push({ severity: 'warn', line: 1, code: 'TOTING_CONSUMES_ITEM', message: `DFU removes '${exactId}' on delivery even though consume is off.` });
      deliveryTasks.push(`${taskSym} task:\n    ${[`toting ${deliverSym} and ${npcSym} clicked`, ...lines].join('\n    ')}`);
      conditional.push({ needs: exactId!, grants, gives, task: taskSym, nodeId });
    } else if (lines.length > 0) {
      const when = after ? [after] : [];
      if (condSym) {
        // HaveItem only works inside a running task, so the startup block watches for the key.
        const held = `_have${i + 1}_`;
        startup.push(`have ${condSym} set ${held}`);
        ruleTasks.push(`variable ${held}`);
        when.push(held);
      }
      ruleTasks.push(`${taskSym} task:\n    ${[`when ${when.join(' and ')}`, ...lines].join('\n    ')}`);
      if (after === '_entered_' && !condSym) entryTasks.add(taskSym);
      conditional.push({ condition: condKey, grants, gives, task: taskSym, nodeId });
    }
  });
  // A rule gates victory only when the key it waits for can be granted, and a delivery needs its item first.
  const held = new Set<string>();
  const settle = (): void => {
    for (let grew = true; grew; ) {
      grew = false;
      for (const r of conditional) {
        if ((r.condition && !obtainable.has(r.condition)) || (r.needs && !held.has(r.needs))) continue;
        for (const id of r.gives) {
          if (held.has(id)) continue;
          held.add(id);
          grew = true;
        }
        for (const key of r.grants) {
          if (keyTasks.has(key)) continue;
          keyTasks.set(key, r.task);
          obtainable.add(key.trim());
          grew = true;
        }
      }
    }
  };
  settle();
  const wanted = [...new Set(conditional.flatMap((r) => r.needs ?? []))];
  for (let missing = wanted.filter((id) => !held.has(id)); missing.length > 0; missing = wanted.filter((id) => !held.has(id))) {
    const id = missing.find((m) => !conditional.some((r) => r.needs !== m && r.gives.includes(m))) ?? missing[0]!;
    ruleTasks.push(`_carry${items.get(id)!.replace(/\D/g, '')}_ task:\n    when _entered_\n    get item ${items.get(id)}`);
    warnings.push({ severity: 'warn', line: 1, code: 'ITEM_ON_ENTRY', message: `Nothing in the dungeon gives '${id}', so the quest gives it to the player on entering the quest dungeon.` });
    held.add(id);
    settle();
  }
  tasks.push(...deliveryTasks, ...talkTasks, ...ruleTasks);
  // A rule whose key the quest never gives stays silent here, so the companion mod has to speak for it.
  links.rules = conditional.flatMap((r) => (r.condition && !obtainable.has(r.condition) ? [] : [{ nodeId: r.nodeId, task: r.task, delivery: r.needs !== undefined }]));

  const nonEntryBeats = beats.filter((b) => b.beatKind !== 'entryMessage');
  let gateTasks: string[];
  if (nonEntryBeats.length > 0) {
    const derived = new Set<string>();
    for (const b of nonEntryBeats) {
      if (b.beatKind === 'bossDefeat') for (const bt of bossTasks) derived.add(bt);
      if (b.requiredKeyId) {
        const kt = keyTasks.get(b.requiredKeyId);
        if (kt) derived.add(kt);
      }
    }
    gateTasks = derived.size > 0 ? [...derived] : ['_entered_'];
  } else {
    gateTasks = bossTasks.length > 0 ? bossTasks : ['_entered_'];
  }
  if (gateTasks.every((t) => entryTasks.has(t))) {
    gateTasks = [...new Set([...gateTasks, ...bossTasks])];
    if (bossTasks.length === 0) warnings.push({ severity: 'warn', line: 1, code: 'QUEST_ENDS_ON_ENTRY', message: 'Nothing in this quest has to be done after entering, so it ends as soon as the player walks in. Add an encounter, or make the last beat need a key that a kill or a delivery gives.' });
  }
  tasks.push(`_victory_ task:\n    when ${gateTasks.join(' and ')}\n    ${victoryMsgId !== null ? [`say ${victoryMsgId}`, ...(beats.length > 0 ? logStep(victoryMsgId) : [])].join('\n    ') + '\n    ' : ''}end quest`);

  if (overflowCount > 0) warnings.push({ severity: 'warn', line: 1, code: 'MESSAGE_OVERFLOW', message: `${overflowCount} message(s) omitted past DFU message ID 1099.` });
  const source = [`Quest: ${questId}`, `DisplayName: ${title}`, '', 'QRC:', '', ...qrc, 'QBN:', ...decls, '', ...startup.map((l) => `\t${l}`), '', ...tasks.flatMap((t) => [t, ''])].join('\n');
  return { questId, placeName, links, filePath: `StreamingAssets/Quests/${questId}.txt`, source, messageCount: msgIds.length, symbolCount: decls.length + tasks.length, warnings, omittedRules };
}
