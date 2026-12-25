import { canonicalJson, type DocNode, type StageScene } from '@astrolabe/core';
import type { LiveStageSync } from './liveClient.ts';

type Fields = Record<string, unknown>;

const same = (a: unknown, b: unknown): boolean => a === b || (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b));

/** Field by field: a field `mine` changed from `base` keeps the value of `mine`, and the rest come from `theirs`. */
function mergeFields(base: Fields, mine: Fields, theirs: Fields): Fields {
  const out: Fields = {};
  for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    const value = same(mine[key], base[key]) ? theirs[key] : mine[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Three-way merge of one stage. Where both sides changed the same node field, `mine` wins. */
export function mergeStage(base: StageScene, mine: StageScene, theirs: StageScene): StageScene {
  const nodes: Record<string, DocNode> = {};
  for (const id of new Set([...Object.keys(theirs.nodes), ...Object.keys(mine.nodes)])) {
    const [b, m, t] = [base, mine, theirs].map((s) => (Object.hasOwn(s.nodes, id) ? s.nodes[id] : undefined));
    let node: DocNode | undefined;
    if (m && t) node = same(m, b) ? t : same(t, b) ? m : (mergeFields((b ?? {}) as unknown as Fields, m as unknown as Fields, t as unknown as Fields) as unknown as DocNode);
    else if (m) node = b && same(m, b) ? undefined : m;
    else node = b ? undefined : t;
    if (node) nodes[id] = node;
  }
  const listed = (parentId: string | null, a: readonly string[] = [], b: readonly string[] = []): string[] =>
    [...new Set([...a, ...b])].filter((id) => Object.hasOwn(nodes, id) && nodes[id]!.parentId === parentId);
  const children: Record<string, string[]> = {};
  for (const id of new Set([...Object.keys(theirs.children), ...Object.keys(mine.children)])) {
    if (Object.hasOwn(nodes, id)) children[id] = listed(id, theirs.children[id], mine.children[id]);
  }
  const rest = (s: StageScene): Fields => ({ ...s, nodes: undefined, rootOrder: undefined, children: undefined });
  return {
    ...(mergeFields(rest(base), rest(mine), rest(theirs)) as unknown as StageScene),
    nodes,
    rootOrder: listed(null, theirs.rootOrder, mine.rootOrder),
    children,
  };
}

/** The agent's answer to a human sync it did not apply. */
export interface SyncRefusal {
  stageId: string;
  seq: number;
  reason: 'stale' | 'project' | 'missing_blob' | 'invalid';
  /** The resend must be based on at least this revision, and on this revision of the stage. */
  revision: number;
  stageRevision: number;
  missing?: string[];
}

export interface DeliveryHost {
  stage(stageId: string): StageScene | undefined;
  /** Installs a merged stage as a human edit, which sends it. */
  apply(stage: StageScene): void;
  /** Sends the stage; `before` is the agent's version of it, so the sent edit is the difference. */
  send(stageId: string, before: StageScene): void;
  resend(stageId: string, seq: number, missing: string[]): void;
  notify(text: string): void;
}

interface Sent {
  seq: number;
  revision: number;
  before: StageScene;
  after: StageScene;
}

const HISTORY = 500;

/** Remembers the human syncs on the wire, so a refused one can be applied again on top of the agent's stage. */
export class HumanSyncLog {
  private seq = 0;
  private readonly sent = new Map<string, Sent[]>();
  private readonly agent = new Map<string, { stage: StageScene; revision: number }>();
  private readonly waiting = new Map<string, { before: StageScene; after: StageScene; revision: number; stageRevision: number }>();
  private revision = 0;
  private readonly retried = new Set<string>();
  private listed: ReadonlySet<string> | null = null;

  constructor(private readonly host: DeliveryHost) {}

  record(stageId: string, revision: number, before: StageScene, after: StageScene): number {
    const seq = ++this.seq;
    this.sent.set(stageId, [...(this.sent.get(stageId) ?? []), { seq, revision, before, after }].slice(-HISTORY));
    return seq;
  }

  /** The agent's stage plus the edits it had not received when it sent the stage. */
  withUnconfirmed(sync: LiveStageSync): StageScene {
    const waiting = this.waiting.get(sync.stageId);
    const unseen = (this.sent.get(sync.stageId) ?? []).filter((e) => e.seq > (sync.ackSeq ?? Infinity));
    return [...(waiting ? [waiting] : []), ...unseen].reduce((stage, e) => mergeStage(e.before, e.after, stage), sync.stage);
  }

  /** `stage` is the agent's version, as the editor stores it. */
  applied(sync: LiveStageSync, stage: StageScene | undefined): void {
    this.listed = new Set(sync.stages.map((s) => s.id));
    if (stage) this.agent.set(sync.stageId, { stage, revision: sync.revision });
    this.revision = sync.revision;
    this.retried.clear();
    for (const stageId of [...this.waiting.keys()]) this.reapply(stageId);
  }

  refused({ stageId, seq, reason, revision, stageRevision, missing = [] }: SyncRefusal): void {
    if (reason === 'missing_blob') {
      const key = `${stageId}:${missing.join()}`;
      if (this.retried.has(key)) return;
      this.retried.add(key);
      this.host.resend(stageId, seq, missing);
      return;
    }
    const all = this.sent.get(stageId) ?? [];
    const lost = all.filter((e) => e.seq >= seq && e.revision < revision);
    // A later refusal of the same batch finds nothing left to handle.
    if (reason === 'stale' && lost.length === 0) return;
    this.sent.set(stageId, all.filter((e) => !lost.includes(e)));
    if (reason === 'project') return this.host.notify('The agent opened a different project before your last edit arrived, so it did not take the edit. Undo brings your version back.');
    if (reason !== 'stale') return this.host.notify('The agent could not read your last edit. The edit is still here, but the agent does not have it.');
    if (this.listed && !this.listed.has(stageId)) return this.host.notify('The agent removed this stage, so it did not take your last edit. Your copy is still here.');
    const prior = this.waiting.get(stageId);
    this.waiting.set(stageId, { before: prior?.before ?? lost[0]!.before, after: lost.at(-1)!.after, revision, stageRevision });
    this.reapply(stageId);
  }

  /** Waits until the agent stage that caused the refusal is applied, so each resend needs a new agent change. */
  private reapply(stageId: string): void {
    const edit = this.waiting.get(stageId);
    const agent = this.agent.get(stageId);
    const current = this.host.stage(stageId);
    if (!edit || !current || this.revision < edit.revision || (agent?.revision ?? 0) < edit.stageRevision) return;
    this.waiting.delete(stageId);
    const merged = agent ? mergeStage(agent.stage, current, mergeStage(edit.before, edit.after, agent.stage)) : current;
    if (!same(merged, current)) this.host.apply(merged);
    else if (!agent || !same(current, agent.stage)) this.host.send(stageId, agent?.stage ?? edit.before);
    this.host.notify('The agent made a change while you were editing, so it did not take your edit at first. Your edit was applied again on top of the change.');
  }
}
