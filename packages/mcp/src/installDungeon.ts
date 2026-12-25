import type { AstrolabeDocument, ProjectStore } from '@astrolabe/core';

/** Replaces the active stage with a generated or classic dungeon as one undo step, dropping its old quest override. */
export function installDungeon(store: ProjectStore, label: string, doc: AstrolabeDocument): void {
  const { qrcOverride: _quest, focusNodeId: _focus, ...stage } = store.currentStage;
  store.setAssetMode(doc.assetMode);
  store.applyStageSync(
    { ...stage, kind: 'dungeon', name: doc.stage.name, metadata: doc.stage, nodes: doc.nodes, rootOrder: doc.rootOrder, children: doc.children, blockSnapshots: doc.blockSnapshots, ...(doc.focusNodeId ? { focusNodeId: doc.focusNodeId } : {}) },
    label,
    { origin: 'agent', meta: { title: doc.title, author: doc.author, description: doc.description, authoringMode: doc.authoringMode } },
  );
}
