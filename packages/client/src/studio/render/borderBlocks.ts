import type { AstrolabeDocument, DocNode } from '@astrolabe/core';

/** Classic RDB border cap blocks (`B0000004.RDB` and friends) that seal open dungeon edges. */
export const BORDER_BLOCK_NAME_RE = /^B\d+\.RDB$/i;

export function isBorderBlockName(name: string | undefined | null): boolean {
  return typeof name === 'string' && BORDER_BLOCK_NAME_RE.test(name.trim());
}

/** The RDB name a block node was placed from: `gridCell.blockName` first, then `classicPin.blockName`, then the node name. */
export function blockNameOfNode(node: DocNode): string | null {
  const grid = node.components.find((c) => c.kind === 'gridCell');
  if (grid?.kind === 'gridCell' && grid.blockName) return grid.blockName;
  const pin = node.components.find((c) => c.kind === 'classicPin');
  if (pin?.kind === 'classicPin' && pin.blockName) return pin.blockName;
  return node.name ?? null;
}

export function isBorderBlockNode(node: DocNode): boolean {
  return isBorderBlockName(blockNameOfNode(node));
}

/** Ids of root block nodes that are classic border caps. */
export function collectBorderBlockIds(doc: AstrolabeDocument): Set<string> {
  const out = new Set<string>();
  for (const id of doc.rootOrder) {
    const node = doc.nodes[id];
    if (node && isBorderBlockNode(node)) out.add(id);
  }
  return out;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

/**
 * Root block ids hidden from the orbit viewport, bounds, and overlays. Border caps stay visible when
 * `showBorders` is on, and always in Walk Mode, where they are real collision geometry.
 */
export function resolveHiddenBlockIds(doc: AstrolabeDocument, showBorders: boolean, walkMode = false): ReadonlySet<string> {
  if (showBorders || walkMode) return EMPTY_IDS;
  const ids = collectBorderBlockIds(doc);
  return ids.size > 0 ? ids : EMPTY_IDS;
}

/** Maps hidden root block ids to the scene's per-vertex block indices. */
export function hiddenBlockIndices(
  hiddenBlockIds: ReadonlySet<string>,
  blockIndexById: ReadonlyMap<string, number>,
): ReadonlySet<number> {
  const out = new Set<number>();
  for (const id of hiddenBlockIds) {
    const idx = blockIndexById.get(id);
    if (idx !== undefined) out.add(idx);
  }
  return out;
}
