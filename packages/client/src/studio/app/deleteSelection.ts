import { nodeGraph } from '@astrolabe/core';
import type { TransformControllerHost } from './transformController.ts';

/** Deletes the given nodes as one undo step, except the focus room and any subtree that holds a locked node. */
export function deleteSelection(host: Pick<TransformControllerHost, 'store' | 'session' | 'renderer' | 'showToast'>, ids: readonly string[]): number {
  const doc = host.store.activeDoc;
  const live = ids.filter((id) => id !== doc.focusNodeId && Object.hasOwn(doc.nodes, id));
  const victims = live.filter((id) => !nodeGraph.collectSubtree(doc, id).some((n) => doc.nodes[n]!.locked));
  const kept = live.length - victims.length;
  const note = kept > 0 ? `Kept ${kept} locked` : '';
  if (victims.length === 0) {
    if (note) host.showToast(note);
    return 0;
  }
  const name = victims.length > 1 ? `${victims.length} selected nodes` : doc.nodes[victims[0]!]!.name;
  host.session.clearSelection();
  host.store.deleteNodes(victims, victims.length > 1 ? `Delete ${victims.length} nodes` : undefined);
  host.renderer.invalidateScene();
  host.showToast(note ? `Deleted ${name}. ${note}` : `Deleted ${name}`);
  return victims.length;
}
