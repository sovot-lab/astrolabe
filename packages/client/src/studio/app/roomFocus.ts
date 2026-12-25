import type { AstrolabeDocument } from '@astrolabe/core';

/** The room or block root holding the selection, else the first room or block root, else the first root. */
export function focusedRoomId(doc: AstrolabeDocument, selectedNodeId: string | null): string | null {
  const isRoom = (id?: string) => doc.nodes[id ?? '']?.kind === 'room' || doc.nodes[id ?? '']?.kind === 'block';
  let focused = selectedNodeId ? doc.nodes[selectedNodeId] : undefined;
  const seen = new Set<string>();
  while (focused?.parentId && doc.nodes[focused.parentId] && !seen.has(focused.id)) {
    seen.add(focused.id);
    focused = doc.nodes[focused.parentId];
  }
  if (focused && isRoom(focused.id)) return focused.id;
  return doc.rootOrder.find((id) => isRoom(id)) ?? doc.rootOrder[0] ?? null;
}
