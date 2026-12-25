import { listAllNodes, type AstrolabeDocument, type ScenarioBeatComponent } from '@astrolabe/core';

export type QuestBeatStatus = 'completed' | 'active' | 'locked' | 'upcoming';

export interface QuestJournalEntry {
  nodeId: string;
  order: number;
  beatKind: ScenarioBeatComponent['beatKind'];
  title: string;
  text: string;
  status: QuestBeatStatus;
  requiredKeyId?: string;
}

export interface QuestJournalSnapshot {
  totalCount: number;
  completedCount: number;
  activeObjective: QuestJournalEntry | null;
  entries: QuestJournalEntry[];
}

/** Projects all scenarioBeat nodes in order into a live Walk Mode Quest Journal snapshot. */
export function buildQuestJournalState(
  doc: AstrolabeDocument,
  completedBeats: ReadonlySet<string>,
  collectedKeys: ReadonlySet<string>,
): QuestJournalSnapshot {
  const raw: Array<{ nodeId: string; beat: ScenarioBeatComponent }> = [];
  for (const node of listAllNodes(doc)) {
    const beat = node.components.find((c): c is ScenarioBeatComponent => c.kind === 'scenarioBeat');
    if (beat) raw.push({ nodeId: node.id, beat });
  }
  raw.sort((a, b) => a.beat.order - b.beat.order || a.nodeId.localeCompare(b.nodeId));

  let activeIdx = -1;
  let fallbackActiveIdx = -1;
  const entries: QuestJournalEntry[] = raw.map(({ nodeId, beat }, idx) => {
    const done = completedBeats.has(nodeId);
    const locked = !done && Boolean(beat.requiredKeyId && !collectedKeys.has(beat.requiredKeyId));
    if (!done && !locked && activeIdx < 0) activeIdx = idx;
    if (!done && fallbackActiveIdx < 0) fallbackActiveIdx = idx;
    return {
      nodeId,
      order: beat.order,
      beatKind: beat.beatKind,
      title: beat.title || `Beat #${beat.order}`,
      text: beat.text || '',
      status: done ? 'completed' : locked ? 'locked' : 'upcoming',
      ...(beat.requiredKeyId ? { requiredKeyId: beat.requiredKeyId } : {}),
    };
  });

  const chosen = activeIdx >= 0 ? activeIdx : fallbackActiveIdx;
  if (chosen >= 0 && entries[chosen]!.status !== 'completed') {
    entries[chosen]!.status = 'active';
  }
  const completedCount = entries.filter((e) => e.status === 'completed').length;
  return {
    totalCount: entries.length,
    completedCount,
    activeObjective: chosen >= 0 ? entries[chosen]! : null,
    entries,
  };
}
