import { nodeGraph, type DocNode } from '@astrolabe/core';
import type { StudioPanelHost } from './types.ts';

const isStart = (n: DocNode): boolean => n.components.some((c) => c.kind === 'spawn' && c.isStarting);

/** Adds a placed node and its children as one undo step. A new Player Start takes over from the old one. */
export function addPlacedNode(host: Pick<StudioPanelHost, 'store' | 'promoteClassicPinToSet'>, node: DocNode, children: readonly DocNode[] = []): void {
  if (!isStart(node) && children.length === 0) {
    host.store.addNode(node);
    return;
  }
  host.store.transact(`Add ${node.name}`, (draft) => {
    for (const other of isStart(node) ? Object.values(draft.nodes) : []) {
      if (!isStart(other)) continue;
      other.components = (host.promoteClassicPinToSet(other) ?? other.components).map((c) =>
        c.kind === 'spawn' ? { ...c, isStarting: false } : c,
      );
    }
    for (const added of [node, ...children]) nodeGraph.addNode(draft, added);
  });
}
