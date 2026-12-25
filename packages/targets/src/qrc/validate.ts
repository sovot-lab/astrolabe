import { DFU_FIXED_PLACES, DFU_TYPED_PLACES, isAuthoredPlace } from './placeTable.ts';
import type { DfuQrcValidateOptions, DfuQrcValidationResult } from './types.ts';

const SYM = '[a-zA-Z0-9_.-]+';
// Mirrors Place.cs: the DFU matcher is unanchored and case-sensitive on the keyword.
const DFU_PLACE_RE = new RegExp(`(?:Place|place) (${SYM}) (local|remote|permanent|randompermanent) ([a-zA-Z0-9_.,]+)( only)?`);
const STATIC_MESSAGES: Record<string, number> = {
  message: 0, questoroffer: 1000, refusequest: 1001, acceptquest: 1002, questfail: 1003, questcomplete: 1004,
  rumorsduringquest: 1005, rumorspostfailure: 1006, rumorspostsuccess: 1007, questorpostsuccess: 1008,
  questorpostfailure: 1009, questlogentry: 1010, questtimelapse: 1045,
};
const DECL_RE = /^(clock|item|person|foe|place|variable)\b/i;
const TASK_HEAD_RE = /^(.*?)([a-zA-Z0-9_.]+) task:(.*)$/;
const UNTIL_RE = /^until ([a-zA-Z0-9_.]+) performed:(.*)$/i;
const GLOBAL_LINK_RE = /^[A-Za-z][A-Za-z0-9]*\s+(_[A-Za-z0-9.]+_)\s*$/;
const RESERVED_LINE_RE = /^(quest|displayname|qrc|qbn):/i;
const S = '[a-zA-Z0-9_.-]+';
export const QBN_ACTION_RES = [
  new RegExp(`^pc at (?:any )?\\w+ (?:set|do) [a-zA-Z0-9_.]+(?: saying \\d+)?$`, 'i'),
  new RegExp(`^killed (?:\\d+ )?${S}(?: saying \\d+)?$`, 'i'),
  new RegExp(`^clicked npc ${S}(?: say (?:\\d+|\\w+))?$`, 'i'),
  new RegExp(`^toting ${S} and ${S} clicked(?: saying \\d+)?$`, 'i'),
  new RegExp(`^clicked ${S} and at least \\d+ gold otherwise do [a-zA-Z0-9_.]+$`, 'i'),
  new RegExp(`^have ${S} set ${S}$`, 'i'),
  new RegExp(`^place (?:foe|npc|item) ${S} at ${S}(?: marker \\d+)?$`, 'i'),
  /^when\s+.+$/i,
  /^start task\s+[a-zA-Z0-9_.]+$/i,
  /^say\s+\d+$/i,
  /^log\s+\d+(?:\s+step)?\s+\d+$/i,
  /^get item\s+_[A-Za-z0-9]+_$/i,
  /^end quest$/i,
];

/** Validates DFU QRC/QBN source using the same line classification as the DFU quest parser. */
export function validateDfuQrcSource(source: string, opts: DfuQrcValidateOptions = {}): DfuQrcValidationResult {
  const soft = opts.userAuthored === true;
  const errors: DfuQrcValidationResult['errors'] = [];
  const warnings: DfuQrcValidationResult['warnings'] = [];
  const push = (severity: 'error' | 'warn', line: number, code: string, message: string) =>
    (severity === 'error' ? errors : warnings).push({ severity, line, code, message });
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const msgSet = new Set<number>();
  const varSet = new Set<string>();
  const taskSet = new Set<string>();
  const refs: Array<{ line: number; kind: 'msg' | 'sym'; value: string }> = [];
  const scanBody = (ln: number, body: string) => {
    if (!QBN_ACTION_RES.some((re) => re.test(body))) push(soft ? 'warn' : 'error', ln, 'INVALID_QBN_ACTION', `Unsupported DFU QBN statement '${body}'.`);
    for (const m of body.matchAll(/\b(?:say|log|saying)\s+(\d+)\b/gi)) refs.push({ line: ln, kind: 'msg', value: m[1]! });
    for (const m of body.matchAll(/\b(_[A-Za-z0-9.]+_)(?![A-Za-z0-9])/g)) refs.push({ line: ln, kind: 'sym', value: m[1]! });
  };

  let section: 'header' | 'qrc' | 'qbn' = 'header';
  let sawQuest = false, sawQrc = false, sawQbn = false, sawStartup = false;
  let openMsg: { id: number; sepLine: number | null; textAfterSep: boolean } | null = null;
  let inBody = false;
  const closeMsg = () => {
    if (openMsg && openMsg.sepLine !== null && !openMsg.textAfterSep) push('warn', openMsg.sepLine, 'EMPTY_MESSAGE_VARIANT', `Message ${openMsg.id} ends with '<--->' and creates an empty random variant.`);
    openMsg = null;
    inBody = false;
  };
  // Same rule as Parser.PeekMessageEnd: after a blank line, a ':' or '-' line or another blank line ends the block.
  const bodyEndsAfter = (i: number): boolean => {
    const next = lines[i + 1];
    return next === undefined || next.includes(':') || next.startsWith('-') || next.trim() === '';
  };

  const qbnStart = lines.findIndex((l) => /^qbn:/i.test(l.trim()));
  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const raw = lines[i]!;
    const trimmed = raw.trim();
    if (section !== 'qrc' || !inBody) {
      if (!trimmed) continue;
      if (section !== 'qrc' && trimmed.startsWith('--')) continue;
      if (/^qrc:/i.test(trimmed)) { sawQrc = true; section = 'qrc'; continue; }
      if (/^qbn:/i.test(trimmed)) { closeMsg(); sawQbn = true; section = 'qbn'; break; }
    }
    if (section === 'header') {
      const qm = trimmed.match(/^Quest:\s*(.*)$/i);
      if (qm) {
        sawQuest = true;
        const id = qm[1]!.trim();
        if (!/^[A-Za-z0-9_]+$/.test(id)) push(soft ? 'warn' : 'error', ln, 'INVALID_QUEST_ID', `Quest ID '${id}' must match ^[A-Za-z0-9_]+$.`);
      }
      continue;
    }
    // QRC section
    const hdr = trimmed.match(/^(\w+):\s*(\d+|\[[^\]]*\])\s*$/);
    if (inBody && hdr && STATIC_MESSAGES[hdr[1]!.toLowerCase()] !== undefined) {
      push('warn', ln, 'MESSAGE_MISSING_BLANK_LINE', `DFU reads '${trimmed}' as message text because no blank line precedes it.`);
      closeMsg();
    }
    if (inBody) {
      if (/^(qrc|qbn):/i.test(trimmed) && trimmed.replace(/^\w+:/, '').trim() === '') { closeMsg(); if (/^qbn:/i.test(trimmed)) { sawQbn = true; section = 'qbn'; break; } continue; }
      if (RESERVED_LINE_RE.test(trimmed)) push('error', ln, 'RESERVED_LINE_IN_MESSAGE', `Message text line '${trimmed}' starts with a DFU structural keyword.`);
      if (raw.replace(/\r$/, '') === '') {
        if (bodyEndsAfter(i)) inBody = false;
      } else if (trimmed === '<--->') {
        if (openMsg) {
          if (openMsg.sepLine !== null && !openMsg.textAfterSep) push('warn', openMsg.sepLine, 'EMPTY_MESSAGE_VARIANT', `Message ${openMsg.id} has an empty variant around '<--->'.`);
          openMsg.sepLine = ln;
          openMsg.textAfterSep = false;
        }
      } else if (openMsg?.sepLine !== null && openMsg) openMsg.textAfterSep = true;
      if (!inBody) closeMsg();
      continue;
    }
    if (trimmed.startsWith('-')) continue;
    if (trimmed === '<--->') { push('warn', ln, 'STRAY_TERMINATOR', "Found '<--->' with no open Message block."); continue; }
    const mm = trimmed.match(/^(\w+):\s*(\S*)\s*$/);
    const staticId = mm ? STATIC_MESSAGES[mm[1]!.toLowerCase()] : undefined;
    if (!mm || staticId === undefined) { push('error', ln, 'INVALID_MESSAGE_HEADER', `Could not parse message block near '${trimmed}'.`); continue; }
    let num = staticId;
    if (staticId === 0 || !/^\[.*\]$/.test(mm[2]!)) num = Number(mm[2]);
    if (!Number.isInteger(num) || num < 0 || mm[2] === '') push('error', ln, 'INVALID_MESSAGE_ID', `Invalid message ID '${mm[2]}'.`);
    else if (msgSet.has(num)) push('error', ln, 'DUPLICATE_MESSAGE_ID', `Duplicate Message ID ${num}.`);
    else {
      msgSet.add(num);
      if (num >= 1000 && num <= 1009 && staticId === 0) push('warn', ln, 'RESERVED_MESSAGE_ID', `Message ID ${num} collides with DFU reserved QuestMessages (1000..1009).`);
    }
    openMsg = { id: Number.isInteger(num) ? num : -1, sepLine: null, textAfterSep: false };
    inBody = true;
  }
  closeMsg();

  if (sawQbn) scanQbn(lines, qbnStart, push, varSet, taskSet, scanBody, () => sawStartup, () => { sawStartup = true; });
  if (!sawQuest) push('error', 1, 'MISSING_QUEST_HEADER', "Missing 'Quest: <ID>' header.");
  if (!sawQrc) push('error', 1, 'MISSING_QRC_SECTION', "Missing 'QRC:' section.");
  if (!sawQbn) push('error', 1, 'MISSING_QBN_SECTION', "Missing 'QBN:' section.");
  for (const r of refs) {
    if (r.kind === 'msg' && !msgSet.has(Number(r.value))) push('error', r.line, 'UNKNOWN_MESSAGE_REF', `Referenced message ${r.value} is not defined in QRC:.`);
    else if (r.kind === 'sym' && !varSet.has(r.value) && !taskSet.has(r.value)) push(soft ? 'warn' : 'error', r.line, 'UNDECLARED_SYMBOL', `Symbol '${r.value}' is used in a task but not declared in QBN:.`);
  }
  return { ok: errors.length === 0, errors, warnings, symbols: { messages: [...msgSet], variables: [...varSet], tasks: [...taskSet] } };
}

type Push = (severity: 'error' | 'warn', line: number, code: string, message: string) => void;

/** Walks QBN lines the way Parser.ParseQBN does: declarations, task blocks, then one headless startup block. */
function scanQbn(
  lines: string[], start: number, push: Push, varSet: Set<string>, taskSet: Set<string>,
  scanBody: (ln: number, body: string) => void, startupSeen: () => boolean, markStartup: () => void,
): void {
  const block = (i: number): number => {
    let j = i;
    while (j + 1 < lines.length && lines[j + 1]!.trim() !== '') j++;
    return j;
  };
  for (let i = start + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('-')) continue;
    const ln = i + 1;
    const decl = raw.match(DECL_RE);
    if (decl) {
      const kind = decl[1]!.toLowerCase();
      const sym = raw.trim().split(/\s+/)[1];
      if (sym) varSet.add(sym);
      if (kind === 'place') checkPlace(raw, ln, push);
      continue;
    }
    const until = trimmed.match(UNTIL_RE);
    const task = raw.includes('task:') ? raw.match(TASK_HEAD_RE) : null;
    if (until || task || GLOBAL_LINK_RE.test(trimmed)) {
      const end = block(i);
      if (task) { taskSet.add(task[2]!); if (task[3]!.trim()) scanBody(ln, task[3]!.trim()); }
      else if (until) { if (until[2]!.trim()) scanBody(ln, until[2]!.trim()); }
      else taskSet.add(trimmed.match(GLOBAL_LINK_RE)![1]!);
      for (let j = i + 1; j <= end; j++) { const t = lines[j]!.trim(); if (t && !t.startsWith('-')) scanBody(j + 1, t); }
      i = end;
      continue;
    }
    if (startupSeen()) { push('error', ln, 'UNKNOWN_QBN_LINE', `Unknown line signature '${trimmed}'.`); continue; }
    markStartup();
    const end = block(i);
    for (let j = i; j <= end; j++) { const t = lines[j]!.trim(); if (t && !t.startsWith('-')) scanBody(j + 1, t); }
    i = end;
  }
}

const isFixed = (name: string): boolean => DFU_FIXED_PLACES.has(name) || isAuthoredPlace(name);

function checkPlace(raw: string, ln: number, push: Push): void {
  const m = raw.match(DFU_PLACE_RE);
  if (!m) { push('error', ln, 'INVALID_PLACE_DECL', `Place declaration '${raw.trim()}' requires '<symbol> <scope> <siteList>'.`); return; }
  const scope = m[2]!;
  const sites = m[3]!.split(',');
  const name = sites[0]!;
  for (const s of sites) {
    if (!isFixed(s) && !DFU_TYPED_PLACES.has(s)) { push('error', ln, 'UNKNOWN_PLACE_NAME', `Place site '${s}' is not in the DFU places table.`); return; }
  }
  if (scope.endsWith('permanent') && !isFixed(name)) push('error', ln, 'INVALID_PLACE_SCOPE', `Place '${name}' is a site type, not a fixed location, so '${scope}' is invalid. Use local or remote.`);
}
