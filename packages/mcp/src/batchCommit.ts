import type { ProjectStore } from '@astrolabe/core';

/** Lands a staged batch on the host one stage at a time so each change records undo and broadcasts. */
export function commitStagedBatch(host: ProjectStore, staged: ProjectStore, label: string): void {
  const after = staged.snapshot;
  const assetMode = staged.assetMode;
  // A batch that started or loaded another project replaces it, as the same tool does on its own.
  if (after.id !== host.snapshot.id) {
    host.replaceProject(after, label, { origin: 'agent', assetMode });
    host.switchStage(staged.currentStageId, { origin: 'agent' });
    return;
  }
  host.assetMode = assetMode;
  for (const id of [...host.snapshot.stageOrder]) {
    if (!Object.hasOwn(after.stages, id)) host.deleteStage(id, { origin: 'agent' });
  }
  const meta = { title: after.title, author: after.author, description: after.description, authoringMode: after.authoringMode };
  const sync = (id: string) => host.applyStageSync(after.stages[id]!, label, { origin: 'agent', meta });
  let changed = false;
  for (const id of after.stageOrder) {
    const before = host.snapshot.stages[id];
    if (!before || JSON.stringify(before) !== JSON.stringify(after.stages[id])) changed = sync(id) || changed;
  }
  if (!changed) sync(staged.currentStageId);
  const orderKept = host.snapshot.stageOrder.join('\n') === after.stageOrder.join('\n');
  if (!orderKept || host.snapshot.entryStageId !== after.entryStageId) {
    host.replaceProject(after, label, { origin: 'agent', assetMode });
  }
  host.switchStage(staged.currentStageId, { origin: 'agent' });
}
