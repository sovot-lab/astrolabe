import { isRecord } from './schemaV4.ts';

/** Wire format of the loopback live bridge between astrolabe-mcp and the desktop editor. */
export const LIVE_FORMAT = 'astrolabe-live/2';

export type LiveSyncType = 'doc_replace' | 'doc_transact' | 'human_sync';
export type LiveOrigin = 'human' | 'agent';
export type LiveAuthoringMode = 'dungeonOnly' | 'dungeonAndScenario';

export interface LiveStageSummary<K extends string = string> {
  id: string;
  name: string;
  kind: K;
}

export interface LiveProjectMeta {
  title: string;
  author: string;
  description: string;
  authoringMode?: LiveAuthoringMode;
}

/** One stage of a project, sent whole, with the stage list and project fields needed to place it. */
export interface LiveSyncMessage<S = unknown, K extends string = string> {
  format: typeof LIVE_FORMAT;
  type: LiveSyncType;
  projectId: string;
  activeStageId: string;
  stageId: string;
  revision: number;
  origin: LiveOrigin;
  label: string;
  stage: S;
  stages: LiveStageSummary<K>[];
  entryStageId: string;
  projectMeta: LiveProjectMeta;
  timestamp: string;
  /** Optional transfer fields; older peers omit them. blobs maps SHA-256 to base64 bytes, removedStageIds lists stages the sender deleted. */
  blobRefs?: string[];
  blobs?: Record<string, string>;
  removedStageIds?: string[];
  /** Agent to editor only: the highest `seq` of the editor's own syncs that the agent had handled. */
  ackSeq?: number;
}

/** Structural view of an astrolabe-doc/4 project, so the wire format stays independent of the store types. */
export interface LiveProjectSource<S extends LiveStageSummary> {
  id: string;
  title: string;
  author: string;
  description: string;
  authoringMode?: LiveAuthoringMode;
  entryStageId: string;
  stageOrder: readonly string[];
  stages: Record<string, S | undefined>;
}

export function buildLiveSync<S extends LiveStageSummary>(
  project: LiveProjectSource<S>,
  sync: { type: LiveSyncType; label: string; origin: LiveOrigin; revision: number; activeStageId: string; stageId: string },
): LiveSyncMessage<S, S['kind']> {
  const stage = project.stages[sync.stageId];
  if (!stage) throw new Error(`Live sync stage '${sync.stageId}' is not in project '${project.id}'`);
  const stages = project.stageOrder.flatMap((id) => {
    const s = project.stages[id];
    return s ? [{ id: s.id, name: s.name, kind: s.kind as S['kind'] }] : [];
  });
  return {
    format: LIVE_FORMAT,
    ...sync,
    projectId: project.id,
    stage,
    stages,
    entryStageId: project.entryStageId,
    projectMeta: { title: project.title, author: project.author, description: project.description, ...(project.authoringMode ? { authoringMode: project.authoringMode } : {}) },
    timestamp: new Date().toISOString(),
  };
}

export type LiveParseResult<S, K extends string> = { ok: true; msg: LiveSyncMessage<S, K> } | { ok: false; error: string };

const SYNC_TYPES: ReadonlySet<string> = new Set<LiveSyncType>(['doc_replace', 'doc_transact', 'human_sync']);

/** Validates a raw sync message without mutating it; validateStage throws on a bad stage, such as an unknown kind. */
export function parseLiveSync<S, K extends string>(
  raw: unknown,
  validateStage: (stage: unknown) => S,
  isKind: (kind: unknown) => kind is K,
): LiveParseResult<S, K> {
  const bad = (error: string): LiveParseResult<S, K> => ({ ok: false, error });
  if (!isRecord(raw) || raw.format !== LIVE_FORMAT) return bad(`format must be '${LIVE_FORMAT}'`);
  if (typeof raw.type !== 'string' || !SYNC_TYPES.has(raw.type)) return bad(`unknown sync type '${String(raw.type)}'`);
  for (const key of ['projectId', 'activeStageId', 'stageId', 'label', 'entryStageId', 'timestamp'] as const) {
    if (typeof raw[key] !== 'string' || (key !== 'label' && raw[key] === '')) return bad(`'${key}' must be a non-empty string`);
  }
  if (typeof raw.revision !== 'number' || !Number.isFinite(raw.revision)) return bad('revision must be a finite number');
  if (raw.origin !== 'human' && raw.origin !== 'agent') return bad(`unknown origin '${String(raw.origin)}'`);
  const meta = raw.projectMeta;
  if (!isRecord(meta) || typeof meta.title !== 'string' || typeof meta.author !== 'string' || typeof meta.description !== 'string') {
    return bad('projectMeta needs string title, author, and description');
  }
  if (meta.authoringMode !== undefined && meta.authoringMode !== 'dungeonOnly' && meta.authoringMode !== 'dungeonAndScenario') {
    return bad(`unknown authoringMode '${String(meta.authoringMode)}'`);
  }
  if (!Array.isArray(raw.stages) || raw.stages.length === 0) return bad('stages must be a non-empty array');
  for (const s of raw.stages as unknown[]) {
    if (!isRecord(s) || typeof s.id !== 'string' || typeof s.name !== 'string') return bad('every stage summary needs a string id and name');
    if (!isKind(s.kind)) return bad(`stage '${s.id}' has unknown kind '${String(s.kind)}'`);
  }
  const ids = new Set((raw.stages as Array<{ id: string }>).map((s) => s.id));
  if (!ids.has(raw.stageId as string) || !ids.has(raw.activeStageId as string)) return bad('stageId and activeStageId must be listed in stages');
  let stage: S;
  try {
    stage = validateStage(raw.stage);
  } catch (err) {
    return bad(err instanceof Error ? err.message : String(err));
  }
  if ((stage as { id?: unknown }).id !== raw.stageId) return bad('stage.id must equal stageId');
  return { ok: true, msg: { ...(raw as unknown as LiveSyncMessage<S, K>), stage } };
}
