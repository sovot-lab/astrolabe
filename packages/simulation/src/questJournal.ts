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
  questId?: string;
  questTitle?: string;
}

export interface QuestJournalGroup {
  questId: string;
  questTitle: string;
  completedCount: number;
  totalCount: number;
  status: QuestBeatStatus;
  entries: QuestJournalEntry[];
}

export interface QuestJournalSnapshot {
  totalCount: number;
  completedCount: number;
  activeObjective: QuestJournalEntry | null;
  entries: QuestJournalEntry[];
  quests: QuestJournalGroup[];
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
      ...(beat.questId ? { questId: beat.questId } : {}),
      ...(beat.questTitle ? { questTitle: beat.questTitle } : {}),
    };
  });

  const chosen = activeIdx >= 0 ? activeIdx : fallbackActiveIdx;
  if (chosen >= 0 && entries[chosen]!.status !== 'completed') {
    entries[chosen]!.status = 'active';
  }
  const groupMap = new Map<string, QuestJournalGroup>();
  for (const e of entries) {
    const qid = e.questId || 'main';
    let grp = groupMap.get(qid);
    if (!grp) {
      grp = {
        questId: qid,
        questTitle: e.questTitle || (qid === 'main' ? (doc.title || 'Main Quest') : qid),
        completedCount: 0,
        totalCount: 0,
        status: 'upcoming',
        entries: [],
      };
      groupMap.set(qid, grp);
    }
    grp.entries.push(e);
    grp.totalCount++;
    if (e.status === 'completed') grp.completedCount++;
  }
  const quests: QuestJournalGroup[] = [];
  for (const grp of groupMap.values()) {
    if (grp.completedCount === grp.totalCount) grp.status = 'completed';
    else if (grp.entries.some((e) => e.status === 'active')) grp.status = 'active';
    else if (grp.entries.every((e) => e.status === 'completed' || e.status === 'locked')) grp.status = 'locked';
    else grp.status = 'upcoming';
    quests.push(grp);
  }
  const completedCount = entries.filter((e) => e.status === 'completed').length;
  return {
    totalCount: entries.length,
    completedCount,
    activeObjective: chosen >= 0 ? entries[chosen]! : null,
    entries,
    quests,
  };
}
