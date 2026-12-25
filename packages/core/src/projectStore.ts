import { BlobStore } from './blobStore.ts';
import * as graph from './nodeGraph.ts';
import type { AssetMode, AstrolabeDocument, AuthoringMode, DocNode, HistoryOrigin, StageLocation } from './schema.ts';
import {
  defaultStageEnvironment,
  migrateDocumentToV4,
  validateStageScene,
  viewStage,
  type AstrolabeProjectV4,
  type AuthoringStageKind,
  type StageEnvironment,
  type StageInteriorRef,
  type StageScene,
} from './schemaV4.ts';
import { canonicalJson, cloneDocument, nodeUnchanged, sanitizeNode } from './store.ts';
import { metaDelta, type ProjectMeta } from './classic/editSupport.ts';

const MAX_STAGE_HISTORY = 100;

interface StageHistoryEntry {
  label: string;
  origin: HistoryOrigin;
  before: StageScene;
  after: StageScene;
  metaBefore?: Partial<ProjectMeta>;
  metaAfter?: Partial<ProjectMeta>;
}

/** Options for one edit. `tag` is passed to listeners untouched, for example to skip echoing a sync. */
export interface EditOptions {
  origin?: HistoryOrigin;
  stageId?: string;
  tag?: string;
}

/** `stageId` is the stage the change touched, which can differ from the active stage. */
export type ProjectListener = (project: AstrolabeProjectV4, activeStageId: string, label: string, origin: HistoryOrigin, tag?: string, stageId?: string) => void;

export interface CreateStageSpec {
  id?: string;
  name: string;
  kind: AuthoringStageKind;
  environment?: Partial<StageEnvironment>;
  interior?: StageInteriorRef;
  switchTo?: boolean;
  /** A stage installed with its content has no undo step that empties it. */
  content?: Pick<StageScene, 'nodes' | 'rootOrder' | 'children'> & Partial<Pick<StageScene, 'focusNodeId' | 'metadata'>>;
}

/** Copies the containers of a stage so node-graph ops can write copy-on-write without touching history. */
function shallowStage(stage: StageScene): StageScene {
  const children: Record<string, string[]> = {};
  for (const id of Object.keys(stage.children)) children[id] = [...stage.children[id]!];
  return { ...stage, metadata: { ...stage.metadata }, nodes: { ...stage.nodes }, rootOrder: [...stage.rootOrder], children };
}

function cloneStage(stage: StageScene): StageScene {
  const next = shallowStage(stage);
  for (const id of Object.keys(next.nodes)) next.nodes[id] = structuredClone(next.nodes[id]!);
  next.environment = structuredClone(stage.environment);
  next.interior = stage.interior ? structuredClone(stage.interior) : undefined;
  next.blockSnapshots = stage.blockSnapshots ? { ...stage.blockSnapshots } : undefined;
  return next;
}

/** Keeps the identity of nodes a draft did not change and sanitizes the rest; returns how many were kept. */
function reuseUnchanged(before: StageScene | undefined, draft: StageScene): number {
  let kept = 0;
  for (const id of Object.keys(draft.nodes)) {
    const prev = before?.nodes[id];
    const same = prev !== undefined && nodeUnchanged(prev, draft.nodes[id]);
    draft.nodes[id] = same ? prev : sanitizeNode(draft.nodes[id]!);
    kept += same ? 1 : 0;
  }
  return kept;
}

/** True when a draft holds the same content as `before`. Fields that kept their identity are not read. */
function sameStage(before: StageScene, draft: StageScene): boolean {
  const ids = Object.keys(draft.nodes);
  if (ids.length !== Object.keys(before.nodes).length || !ids.every((id) => before.nodes[id] !== undefined && nodeUnchanged(before.nodes[id]!, draft.nodes[id]))) return false;
  const [a, b] = [before, draft] as unknown as Record<string, unknown>[];
  const keys = new Set([...Object.keys(a!), ...Object.keys(b!)]);
  keys.delete('nodes');
  return [...keys].every((k) => a![k] === b![k] || canonicalJson(a![k] ?? null) === canonicalJson(b![k] ?? null));
}

/** Splits an edit that lands mid-drag: `base` is the edit without the drag, and `next` keeps the dragged node fields. */
function underDrag(start: StageScene, live: StageScene, edit: StageScene) {
  const [base, next] = [shallowStage(edit), shallowStage(edit)];
  for (const [id, node] of Object.entries(live.nodes)) {
    const [old, to] = [start.nodes[id], edit.nodes[id]];
    if (node === old || !to) continue;
    const keys = (Object.keys(node) as (keyof DocNode)[]).filter((k) => canonicalJson(node[k] ?? null) !== canonicalJson(old?.[k] ?? null));
    const take = (from: DocNode) => ({ ...to, ...Object.fromEntries(keys.map((k) => [k, from[k]])) }) as DocNode;
    next.nodes[id] = take(node);
    if (old) base.nodes[id] = take(old);
    else if (Object.hasOwn(base.nodes, id)) graph.deleteSubtree(base, id);
  }
  return { base, next };
}

function metaOf(p: ProjectMeta): ProjectMeta {
  return { id: p.id, title: p.title, author: p.author, description: p.description, authoringMode: p.authoringMode };
}

/** The single authoritative editing store: every stage, per-stage undo stacks, and a session stage cursor. */
export class ProjectStore {
  private project!: AstrolabeProjectV4;
  readonly blobs: BlobStore;
  private activeStageKey = '';
  private undoByStage = new Map<string, StageHistoryEntry[]>();
  private redoByStage = new Map<string, StageHistoryEntry[]>();
  private listeners = new Set<ProjectListener>();
  private gesture: { stageId: string; label: string; origin: HistoryOrigin; before: StageScene; pending?: boolean } | null = null;
  private viewCache: { key: unknown[]; doc: AstrolabeDocument } | null = null;
  private nextUid = 1;
  private revision = 1;
  /** Session asset mode reflected into activeDoc; never written into the saved project. */
  assetMode: AssetMode = 'fallback';

  constructor(initial: AstrolabeProjectV4 | AstrolabeDocument | Record<string, unknown>, blobs = new BlobStore(), opts?: { assetMode?: AssetMode }) {
    this.blobs = blobs;
    this.load(initial, opts?.assetMode);
  }

  private load(initial: AstrolabeProjectV4 | AstrolabeDocument | Record<string, unknown>, assetMode?: AssetMode): void {
    const initialMode = (initial as { assetMode?: unknown }).assetMode;
    this.assetMode = assetMode ?? (initialMode === 'arena2' || initialMode === 'fallback' ? initialMode : 'fallback');
    const project = migrateDocumentToV4(initial);
    for (const id of project.stageOrder) {
      const st = project.stages[id];
      if (!st) continue;
      const next = cloneStage(st);
      for (const nid of Object.keys(next.nodes)) next.nodes[nid] = sanitizeNode(next.nodes[nid]!);
      project.stages[id] = next;
    }
    this.project = project;
    this.activeStageKey = project.entryStageId;
    this.undoByStage.clear();
    this.redoByStage.clear();
    this.gesture = null;
  }

  get version(): number {
    return this.revision;
  }

  get snapshot(): AstrolabeProjectV4 {
    return this.project;
  }

  get currentStageId(): string {
    return this.activeStageKey;
  }

  get currentStage(): StageScene {
    return this.project.stages[this.activeStageKey]!;
  }

  /** Read-only single-stage document view of the active stage, stable until the next change. */
  get activeDoc(): AstrolabeDocument {
    const key = [this.project, this.activeStageKey, this.assetMode];
    if (!this.viewCache || this.viewCache.key.some((k, i) => k !== key[i])) {
      this.viewCache = { key, doc: viewStage(this.project, this.activeStageKey, this.assetMode) };
    }
    return this.viewCache.doc;
  }

  subscribe(listener: ProjectListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(label: string, origin: HistoryOrigin, tag?: string, stageId = this.activeStageKey): void {
    this.revision++;
    for (const cb of this.listeners) cb(this.project, this.activeStageKey, label, origin, tag, stageId);
  }

  /** Allocates a node id guaranteed unique across every stage in the project. */
  allocId(prefix: string): string {
    const clean = prefix.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32) || 'node';
    const taken = (cand: string) => this.project.stageOrder.some((s) => Object.hasOwn(this.project.stages[s]?.nodes ?? {}, cand));
    let cand: string;
    do cand = `${clean}-${this.nextUid++}`; while (taken(cand));
    return cand;
  }

  /** Replaces the whole project, as on open or new, clearing every undo stack. */
  replaceProject(raw: AstrolabeProjectV4 | AstrolabeDocument | Record<string, unknown>, label = 'Load document', opts?: EditOptions & { assetMode?: AssetMode }): void {
    this.load(raw, opts?.assetMode);
    this.emit(label, opts?.origin ?? 'human', opts?.tag);
  }

  /** Switches active editing stage in session state without pushing undo history. */
  switchStage(stageId: string, opts?: { origin?: HistoryOrigin }): boolean {
    if (!Object.hasOwn(this.project.stages, stageId)) return false;
    if (this.activeStageKey === stageId) return true;
    this.commitGesture();
    this.activeStageKey = stageId;
    this.emit(`Switch stage: ${this.currentStage.name}`, opts?.origin ?? 'human');
    return true;
  }

  createStage(spec: CreateStageSpec, opts?: { origin?: HistoryOrigin }): StageScene {
    const baseId = (spec.id ?? spec.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')) || 'stage';
    let stageId = baseId.slice(0, 32);
    let suffix = 2;
    while (stageId === '__proto__' || Object.hasOwn(this.project.stages, stageId)) stageId = `${baseId.slice(0, 26)}-${suffix++}`;
    const defEnv = defaultStageEnvironment(spec.kind);
    let stage: StageScene = {
      id: stageId,
      name: spec.name,
      kind: spec.kind,
      metadata: { ...this.currentStage.metadata, name: spec.name },
      environment: {
        atmosphere: spec.environment?.atmosphere ?? defEnv.atmosphere,
        ground: spec.environment?.ground ?? defEnv.ground,
        liquids: spec.environment?.liquids ?? defEnv.liquids,
        ...(spec.environment?.roads ? { roads: structuredClone(spec.environment.roads) } : {}),
      },
      interior: spec.interior ? structuredClone(spec.interior) : undefined,
      nodes: {},
      rootOrder: [],
      children: {},
    };
    if (spec.content) reuseUnchanged(undefined, (stage = cloneStage({ ...stage, ...spec.content })));
    this.project = { ...this.project, stageOrder: [...this.project.stageOrder, stageId], stages: { ...this.project.stages, [stageId]: stage } };
    if (spec.switchTo !== false) {
      this.commitGesture();
      this.activeStageKey = stageId;
    }
    this.emit(`Create stage ${spec.name}`, opts?.origin ?? 'human', undefined, stageId);
    return stage;
  }

  renameStage(stageId: string, name: string, opts?: { origin?: HistoryOrigin }): boolean {
    const st = Object.hasOwn(this.project.stages, stageId) ? this.project.stages[stageId] : undefined;
    const trimmed = name.trim();
    if (!st || !trimmed) return false;
    if (st.name !== trimmed || st.metadata.name !== trimmed) this.commit(`Rename stage ${trimmed}`, { ...shallowStage(st), name: trimmed, metadata: { ...st.metadata, name: trimmed } }, { stageId, origin: opts?.origin });
    return true;
  }

  deleteStage(stageId: string, opts?: { origin?: HistoryOrigin }): boolean {
    if (this.project.stageOrder.length <= 1 || !Object.hasOwn(this.project.stages, stageId)) return false;
    if (this.gesture?.stageId === stageId) this.gesture = null;
    const stageOrder = this.project.stageOrder.filter((id) => id !== stageId);
    const stages = { ...this.project.stages };
    delete stages[stageId];
    this.undoByStage.delete(stageId);
    this.redoByStage.delete(stageId);
    const entryStageId = this.project.entryStageId === stageId ? stageOrder[0]! : this.project.entryStageId;
    this.project = { ...this.project, entryStageId, stageOrder, stages };
    if (this.activeStageKey === stageId) this.activeStageKey = entryStageId;
    this.emit(`Delete stage ${stageId}`, opts?.origin ?? 'human');
    return true;
  }

  /** Project metadata change recorded on the active stage's undo stack; assetMode is session-only. */
  setProjectMeta(patch: Partial<Omit<ProjectMeta, 'id'>> & { assetMode?: AssetMode }): void {
    const { assetMode, ...saved } = patch;
    if (assetMode) this.assetMode = assetMode;
    const after = { ...metaOf(this.project), ...saved };
    if (!metaDelta(this.project, after)) return this.emit('Update project', 'human');
    this.commit('Update project', shallowStage(this.currentStage), undefined, after);
  }

  setAssetMode(mode: AssetMode): void {
    if (this.assetMode === mode) return;
    this.assetMode = mode;
    this.emit(`Asset mode: ${mode}`, 'human');
  }

  setAuthoringMode(mode: AuthoringMode, opts?: EditOptions): void {
    if (this.project.authoringMode === mode) return;
    this.commit(`Authoring mode: ${mode}`, shallowStage(this.stageFor(opts)), opts, { ...metaOf(this.project), authoringMode: mode });
  }

  private stageFor(opts?: EditOptions): StageScene {
    const key = opts?.stageId ?? this.activeStageKey;
    if (!Object.hasOwn(this.project.stages, key)) throw new Error(`Stage '${key}' not found`);
    return this.project.stages[key]!;
  }

  /** Installs a finished draft as the new stage, records history unless coalescing, and notifies listeners. */
  private commit(label: string, draft: StageScene, opts?: EditOptions, metaAfter?: ProjectMeta, record = true): void {
    const stageId = opts?.stageId ?? this.activeStageKey;
    const origin = opts?.origin ?? 'human';
    let before = this.stageFor(opts);
    let after = draft;
    let under = record && this.gesture?.stageId === stageId ? this.gesture : null;
    if (under && origin !== 'agent') under = (this.commitGesture(), null);
    if (under) {
      // An agent edit lands beneath an open human drag, so undoing the drag keeps it.
      ({ base: after, next: draft } = underDrag(under.before, before, draft));
      before = under.before;
      under.before = after;
    }
    const delta = metaDelta(this.project, metaAfter);
    this.project = { ...this.project, ...delta?.metaAfter, stages: { ...this.project.stages, [stageId]: draft } };
    if (record && (!under || delta || canonicalJson(after) !== canonicalJson(before))) this.pushHistory(stageId, { label, origin, before, after, ...delta });
    this.emit(label, origin, opts?.tag, stageId);
  }

  /** Commits a draft. One that changes nothing leaves the history alone, but views refresh to reset a refused field. */
  private commitChange(label: string, draft: StageScene, opts?: EditOptions, metaAfter?: ProjectMeta): void {
    if (metaDelta(this.project, metaAfter) || !sameStage(this.stageFor(opts), draft)) this.commit(label, draft, opts, metaAfter);
    else this.emit(label, opts?.origin ?? 'human', opts?.tag, opts?.stageId);
  }

  private pushHistory(stageId: string, entry: StageHistoryEntry): void {
    this.undoByStage.set(stageId, [...(this.undoByStage.get(stageId) ?? []), entry].slice(-MAX_STAGE_HISTORY));
    this.redoByStage.set(stageId, []);
  }

  /** Runs a node-graph edit on a copy-on-write draft of one stage. */
  private graphEdit<T>(label: string, op: (g: StageScene) => T, opts?: EditOptions): T {
    const draft = shallowStage(this.stageFor(opts));
    const out = op(draft);
    this.commitChange(label, draft, opts);
    return out;
  }

  /** Free-form edit of one stage; unchanged nodes keep their identity, changed nodes are sanitized. */
  transactStage(label: string, mutator: (draft: StageScene) => void, opts?: EditOptions): void {
    const before = this.stageFor(opts);
    const draft = cloneStage(before);
    mutator(draft);
    reuseUnchanged(before, draft);
    this.commitChange(label, draft, opts);
  }

  /** Installs one whole stage from a live sync as an undo step, adding it if new; returns false when nothing changed. */
  applyStageSync(stage: StageScene, label: string, opts?: Omit<EditOptions, 'stageId'> & { meta?: Partial<Omit<ProjectMeta, 'id'>> }): boolean {
    const incoming = cloneStage(validateStageScene(stage));
    const before = Object.hasOwn(this.project.stages, incoming.id) ? this.project.stages[incoming.id] : undefined;
    const kept = reuseUnchanged(before, incoming);
    const metaAfter = { ...metaOf(this.project), ...opts?.meta };
    const shell = (s: StageScene) => canonicalJson({ ...s, nodes: Object.keys(s.nodes) });
    if (before && kept === Object.keys(before.nodes).length && shell(before) === shell(incoming) && canonicalJson(metaAfter) === canonicalJson(metaOf(this.project))) return false;
    if (!before) this.project = { ...this.project, stageOrder: [...this.project.stageOrder, incoming.id], stages: { ...this.project.stages, [incoming.id]: { ...incoming, nodes: {}, rootOrder: [], children: {} } } };
    this.commit(label, incoming, { ...opts, stageId: incoming.id }, metaAfter);
    return true;
  }

  /** Free-form edit through the active stage's document view; project fields and asset mode write back too. */
  transact(label: string, mutator: (draft: AstrolabeDocument) => void, opts?: Omit<EditOptions, 'stageId'>): void {
    const draft = cloneDocument(this.activeDoc);
    mutator(draft);
    if (draft.assetMode === 'arena2' || draft.assetMode === 'fallback') this.assetMode = draft.assetMode;
    const metaAfter = { ...metaOf(this.project), ...metaOf(draft) };
    const before = this.currentStage;
    const focus = draft.focusNodeId || undefined;
    const next: StageScene = {
      ...cloneStage(before),
      name: draft.stage.name || before.name,
      metadata: { ...draft.stage },
      nodes: draft.nodes,
      rootOrder: draft.rootOrder,
      children: draft.children,
      blockSnapshots: draft.blockSnapshots,
      focusNodeId: focus !== undefined && Object.hasOwn(draft.nodes, focus) ? focus : undefined,
    };
    if (draft.qrcOverride === undefined || draft.qrcOverride.trim() === '') delete next.qrcOverride;
    else next.qrcOverride = draft.qrcOverride;
    reuseUnchanged(before, next);
    this.commitChange(label, next, opts, metaAfter);
  }

  /** Undoable replacement of the active stage and project fields from a whole document, as from a live sync. */
  replace(doc: AstrolabeDocument, label = 'Replace document', opts?: Omit<EditOptions, 'stageId'>): void {
    this.transact(label, (draft) => void Object.assign(draft, { qrcOverride: undefined, blockSnapshots: undefined, focusNodeId: undefined }, cloneDocument(doc)), opts);
  }

  addNode(node: DocNode, opts?: EditOptions): void {
    this.graphEdit(`Add ${node.name}`, (g) => graph.addNode(g, node), opts);
  }

  updateNode(id: string, patch: Partial<DocNode>, label?: string, opts?: EditOptions): void {
    this.graphEdit(label ?? `Update ${id}`, (g) => graph.updateNode(g, id, patch), opts);
  }

  /** Deletes the node and its subtree; returns the removed ids. */
  deleteNode(id: string, opts?: EditOptions): string[] {
    return this.deleteNodes([id], `Delete ${id}`, opts);
  }

  /** Deletes several subtrees as one undo step. */
  deleteNodes(ids: readonly string[], label?: string, opts?: EditOptions): string[] {
    const live = ids.filter((id) => Object.hasOwn(this.stageFor(opts).nodes, id));
    if (live.length === 0) return [];
    return this.graphEdit(label ?? `Delete ${live.length} nodes`, (g) => {
      const removed = live.flatMap((id) => graph.deleteSubtree(g, id));
      if (g.focusNodeId && !Object.hasOwn(g.nodes, g.focusNodeId)) g.focusNodeId = undefined;
      return removed;
    }, opts);
  }

  /** Copies a subtree; `offset` is meters on X and Z (default 1.5, 0 stamps the copy in place). */
  duplicateNode(id: string, opts?: EditOptions & { offset?: number }): string | null {
    const nodes = this.stageFor(opts).nodes;
    const src = Object.hasOwn(nodes, id) ? nodes[id] : undefined;
    if (!src) return null;
    return this.graphEdit(`Duplicate ${src.name}`, (g) => graph.duplicateSubtree(g, id, (p) => this.allocId(p), opts?.offset), opts);
  }

  /** Copies several subtrees as one undo step; returns the new root ids. */
  duplicateNodes(ids: readonly string[], opts?: EditOptions & { offset?: number }): string[] {
    const count = graph.topmost(this.stageFor(opts), ids).length;
    if (count === 0) return [];
    return this.graphEdit(`Duplicate ${count} nodes`, (g) => graph.duplicateSubtrees(g, ids, (p) => this.allocId(p), opts?.offset), opts);
  }

  /** Copies nodes in place inside an open gesture, so the next gesture on the stage and the copies undo as one step. */
  duplicateIntoGesture(id: string, label: string, alsoCopy: readonly string[] = []): string | null {
    this.beginGesture(label);
    const draft = shallowStage(this.currentStage);
    const roots = graph.topmost(draft, [id, ...alsoCopy]);
    const copies = graph.duplicateSubtrees(draft, roots, (p) => this.allocId(p), 0);
    if (copies.length === 0 || !this.gesture) return (this.gesture = null);
    this.gesture.pending = true;
    this.commit(label, draft, { origin: this.gesture.origin }, undefined, false);
    return copies[Math.max(0, roots.indexOf(id))]!;
  }

  reparentNode(id: string, parentId: string | null, index?: number, opts?: EditOptions): void {
    this.graphEdit(`Move ${id}`, (g) => graph.reparentNode(g, id, parentId, index), opts);
  }

  linkNodes(ids: readonly string[], opts?: EditOptions): string {
    const nodes = this.stageFor(opts).nodes;
    const valid = [...new Set(ids)].filter((id) => Object.hasOwn(nodes, id));
    if (valid.length < 2) return '';
    const groupId = `link-${this.nextUid++}-${Date.now().toString(36).slice(-3)}`;
    this.graphEdit(`Link ${valid.length} nodes`, (g) => graph.linkNodes(g, valid, groupId), opts);
    return groupId;
  }

  unlinkNodes(ids: readonly string[], opts?: EditOptions): void {
    const nodes = this.stageFor(opts).nodes;
    const valid = ids.filter((id) => Object.hasOwn(nodes, id) && nodes[id]!.linkGroupId);
    if (valid.length > 0) this.graphEdit(`Unlink ${valid.length} nodes`, (g) => graph.unlinkNodes(g, valid), opts);
  }

  setStageMeta(patch: Partial<StageLocation>, label = 'Update stage metadata', opts?: EditOptions): void {
    this.graphEdit(label, (g) => graph.setStageMeta(g, patch), opts);
  }

  /** Starts a coalesced gesture on the active stage; node updates until commit form one undo step. */
  beginGesture(label: string, origin: HistoryOrigin = 'human'): void {
    if (this.gesture?.pending && this.gesture.stageId === this.activeStageKey) return void (this.gesture.pending = false);
    this.commitGesture();
    this.gesture = { stageId: this.activeStageKey, label, origin, before: this.currentStage };
  }

  updateNodeCoalesced(id: string, patch: Partial<DocNode>, label?: string, origin: HistoryOrigin = 'human'): void {
    this.updateNodesCoalesced(new Map([[id, patch]]), label, origin);
  }

  /** Patches several nodes at once, inside the open gesture when there is one. */
  updateNodesCoalesced(patches: ReadonlyMap<string, Partial<DocNode>>, label?: string, origin: HistoryOrigin = 'human'): void {
    const g = this.gesture?.stageId === this.activeStageKey ? this.gesture : null;
    const edit = (draft: StageScene): void => patches.forEach((patch, id) => void graph.updateNode(draft, id, patch));
    if (!g) return void this.graphEdit(label ?? `Update ${[...patches.keys()].join(', ')}`, edit, { origin });
    if ([...patches.keys()].some((id) => !Object.hasOwn(this.currentStage.nodes, id))) return;
    const draft = shallowStage(this.currentStage);
    edit(draft);
    this.commit(label ?? g.label, draft, { origin: g.origin }, undefined, false);
  }

  commitGesture(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    const after = this.project.stages[g.stageId];
    if (!after || after === g.before || canonicalJson(after) === canonicalJson(g.before)) return;
    this.pushHistory(g.stageId, { label: g.label, origin: g.origin, before: g.before, after });
  }

  /** Abandons a gesture and restores the stage as it was when the gesture began. */
  cancelGesture(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    if (this.project.stages[g.stageId] === g.before) return;
    this.project = { ...this.project, stages: { ...this.project.stages, [g.stageId]: g.before } };
    this.emit(`Cancel: ${g.label}`, g.origin);
  }

  canUndo(stageId = this.activeStageKey): boolean {
    return (this.undoByStage.get(stageId)?.length ?? 0) > 0;
  }

  canRedo(stageId = this.activeStageKey): boolean {
    return (this.redoByStage.get(stageId)?.length ?? 0) > 0;
  }

  get undoLabel(): string | null {
    return this.undoByStage.get(this.activeStageKey)?.at(-1)?.label ?? null;
  }

  get redoLabel(): string | null {
    return this.redoByStage.get(this.activeStageKey)?.at(-1)?.label ?? null;
  }

  getHistoryEntries(stageId = this.activeStageKey): ReadonlyArray<{ label: string; origin: HistoryOrigin }> {
    return (this.undoByStage.get(stageId) ?? []).map((e) => ({ label: e.label, origin: e.origin }));
  }

  /** True while a drag is collecting edits into one undo step. */
  get gestureOpen(): boolean {
    return this.gesture !== null;
  }

  /** The newest undo entry of a stage. It stays the same object until undone, so callers can recognize their edit. */
  topUndoEntry(stageId = this.activeStageKey): object | null {
    return this.undoByStage.get(stageId)?.at(-1) ?? null;
  }

  private step(stageId: string, from: Map<string, StageHistoryEntry[]>, to: Map<string, StageHistoryEntry[]>, undo: boolean): boolean {
    this.commitGesture();
    const entry = from.get(stageId)?.pop();
    if (!entry) return false;
    to.set(stageId, [...(to.get(stageId) ?? []), entry]);
    const [wrote, restore] = undo ? [entry.metaAfter, entry.metaBefore] : [entry.metaBefore, entry.metaAfter];
    // A project field that changed since, from another stage, keeps its newer value.
    const meta = Object.fromEntries(Object.entries(restore ?? {}).filter(([k]) => this.project[k as keyof ProjectMeta] === wrote![k as keyof ProjectMeta]));
    this.project = { ...this.project, ...meta, stages: { ...this.project.stages, [stageId]: undo ? entry.before : entry.after } };
    this.emit(`${undo ? 'Undo' : 'Redo'}: ${entry.label}`, 'human', undefined, stageId);
    return true;
  }

  undo(stageId = this.activeStageKey): boolean {
    return this.step(stageId, this.undoByStage, this.redoByStage, true);
  }

  redo(stageId = this.activeStageKey): boolean {
    return this.step(stageId, this.redoByStage, this.undoByStage, false);
  }

  /** Updates StageLocation metadata undoably, preserving unspecified fields. */
  updateStageMetadata(patch: Partial<StageLocation>, opts?: EditOptions): void {
    const before = this.stageFor(opts);
    const nextMeta: StageLocation = { ...before.metadata, ...patch };
    const trimmedName = typeof patch.name === 'string' ? patch.name.trim() : '';
    if (patch.name !== undefined) nextMeta.name = trimmedName || before.metadata.name;
    if (canonicalJson(nextMeta) === canonicalJson(before.metadata) && (!trimmedName || before.name === trimmedName)) return;
    const draft = shallowStage(before);
    draft.metadata = nextMeta;
    if (trimmedName) draft.name = trimmedName;
    this.commit('Update stage metadata', draft, opts);
  }

  /** Updates multiple existing nodes in one undo step, skipping unchanged nodes; returns count modified. */
  batchUpdateNodes(
    nodeIds: readonly string[],
    updater: (node: DocNode) => DocNode,
    label?: string,
    opts?: EditOptions,
  ): number {
    const before = this.stageFor(opts);
    const draft = shallowStage(before);
    const seen = new Set<string>();
    let changed = 0;

    for (const id of nodeIds) {
      if (seen.has(id) || !Object.hasOwn(before.nodes, id)) continue;
      seen.add(id);
      const prev = before.nodes[id]!;
      const rawNext = updater(structuredClone(prev));
      const sanitized = sanitizeNode({ ...rawNext, id: prev.id, parentId: prev.parentId });
      if (!nodeUnchanged(prev, sanitized)) {
        draft.nodes[id] = sanitized;
        changed++;
      }
    }

    if (changed === 0) return 0;
    this.commit(label ?? `Update ${changed} node${changed === 1 ? '' : 's'}`, draft, opts);
    return changed;
  }

  /** Sets or clears the optional QRC quest source override on a stage undoably. */
  setQrcOverride(source: string | undefined, opts?: EditOptions): void {
    const before = this.stageFor(opts);
    const normalized = source === undefined || source.trim() === '' ? undefined : source;
    if (before.qrcOverride === normalized) return;
    const draft: StageScene = { ...shallowStage(before), qrcOverride: normalized };
    if (normalized === undefined) delete draft.qrcOverride;
    this.commit(normalized === undefined ? 'Revert QRC quest override' : 'Save QRC quest override', draft, opts);
  }
}
