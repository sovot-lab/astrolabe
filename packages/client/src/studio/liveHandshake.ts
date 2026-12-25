import { canonicalJson, type AstrolabeProjectV4, type ProjectStore, type StageScene } from '@astrolabe/core';
import type { LiveStageSync } from './liveClient.ts';

export type LiveChoice = 'local' | 'agent' | 'cancel';

/** What the live client needs from the editor to settle a new connection. */
export interface LiveConsent {
  hasUnsaved(): boolean;
  chooseProject(info: { localTitle: string; agentTitle: string }, signal: AbortSignal): Promise<LiveChoice>;
  cancel(): void;
  sentLocal(): void;
  /** Tells the user that the agent did not take an edit at first. */
  notify?(text: string): void;
}

/** The last state both sides agreed on, kept per editor store so a reconnect can tell who changed. */
interface LiveMemory {
  agentProjectId: string;
  local: AstrolabeProjectV4;
  agent: Map<string, StageScene>;
}

const memories = new WeakMap<ProjectStore, LiveMemory>();

/** Records the stages the agent holds after a sync in either direction. */
export function rememberSync(store: ProjectStore, sync: LiveStageSync, agentProjectId: string): void {
  const prior = memories.get(store);
  const agent = prior?.agentProjectId === agentProjectId ? prior.agent : new Map<string, StageScene>();
  agent.set(sync.stage.id, sync.stage);
  const listed = new Set(sync.stages.map((s) => s.id));
  for (const id of agent.keys()) if (!listed.has(id)) agent.delete(id);
  memories.set(store, { agentProjectId, local: store.snapshot, agent });
}

function hasContent(stages: readonly StageScene[]): boolean {
  return (
    stages.length > 1 ||
    stages.some(
      (s) =>
        Object.keys(s.nodes).length > 0 ||
        s.environment.ground.mode === 'land' ||
        s.environment.liquids.length > 0 ||
        Boolean(s.environment.atmosphere.ambientZones?.length) ||
        Boolean(s.qrcOverride),
    )
  );
}

function sameStages(a: readonly StageScene[], b: readonly StageScene[]): boolean {
  if (a.length !== b.length) return false;
  const byId = new Map(a.map((s) => [s.id, s]));
  return b.every((s) => byId.has(s.id) && canonicalJson(byId.get(s.id)) === canonicalJson(s));
}

/**
 * Decides which side a connect snapshot (one message per agent stage) should win.
 * 'ask' means both sides hold work that the other would overwrite.
 */
export function decideSnapshot(store: ProjectStore, snapshot: readonly LiveStageSync[], unsaved: boolean): 'local' | 'agent' | 'ask' {
  const project = store.snapshot;
  const local = project.stageOrder.map((id) => project.stages[id]!);
  const agent = snapshot.map((m) => m.stage);
  const { projectId, revision, projectMeta } = snapshot.at(-1)!;
  if (!hasContent(local) && !unsaved) return 'agent';
  if (project.title === projectMeta.title && sameStages(local, agent)) return 'agent';
  if (revision <= 1 && !hasContent(agent)) return 'local';
  const memory = memories.get(store);
  const paired = memory?.agentProjectId === projectId && memory.local.id === project.id;
  if (paired || projectId === project.id) {
    if (!(paired ? project !== memory.local : unsaved)) return 'agent';
    if (!(paired ? !sameStages([...memory.agent.values()], agent) : revision > 1)) return 'local';
  }
  return 'ask';
}
