import type { TransformControllerHost } from './transformController.ts';

type DuplicateHost = Pick<TransformControllerHost, 'store' | 'renderer' | 'showToast'> & { selectNodes(ids: string[]): void };

/** Copies the given nodes as one undo step and selects the copies. */
export function duplicateSelection(host: DuplicateHost, ids: readonly string[]): void {
  const name = host.store.activeDoc.nodes[ids[0]!]?.name;
  const copies = ids.length > 1 ? host.store.duplicateNodes(ids) : [host.store.duplicateNode(ids[0]!)].filter((id) => id !== null);
  if (copies.length === 0) return;
  host.selectNodes(copies);
  host.renderer.invalidateScene();
  host.showToast(copies.length > 1 ? `Duplicated ${copies.length} nodes` : `Duplicated ${name}`);
}
