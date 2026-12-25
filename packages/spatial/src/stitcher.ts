import {
  CLASSIC_BLOCK_METRES,
  createDocumentFromClassicBlock,
  listAllNodes,
  nodeGraph,
  type AstrolabeDocument,
  type ClassicBsa,
  type DocNode,
  type EdgeAxis,
} from '@astrolabe/core';
import { edgeOffset, extractBlockPortals, findBlockStitchCandidates, gridCellOfNode, oppositeEdge } from './portals.ts';
import type { ClassicStitchCandidate, DoorwayPortal } from './types.ts';

/** The top-level room or block that owns a node, or null when the node is missing. */
export function resolveAnchorRoom(doc: AstrolabeDocument, anchorNodeId: string): DocNode | null {
  let cur: DocNode | undefined = doc.nodes[anchorNodeId];
  while (cur && cur.parentId) {
    const parent: DocNode | undefined = doc.nodes[cur.parentId];
    if (!parent) break;
    cur = parent;
  }
  return cur ?? null;
}

/** The grid cell across an anchor's edge, and whether a root block already sits there. */
export function getNeighborCellCoords(
  doc: AstrolabeDocument,
  anchorNodeId: string,
  edge: EdgeAxis,
): { x: number; z: number; occupied: boolean } {
  const anchor = resolveAnchorRoom(doc, anchorNodeId);
  const grid = gridCellOfNode(anchor ?? undefined);
  const baseX = grid ? grid.x : anchor ? Math.floor(anchor.t[0] / CLASSIC_BLOCK_METRES) : 0;
  const baseZ = grid ? grid.z : anchor ? Math.floor(anchor.t[2] / CLASSIC_BLOCK_METRES) : 0;
  const { dx, dz } = edgeOffset(edge);
  const x = baseX + dx;
  const z = baseZ + dz;
  const occupied = doc.rootOrder.some((id) => {
    const gc = gridCellOfNode(doc.nodes[id]);
    return Boolean(gc && gc.x === x && gc.z === z);
  });
  return { x, z, occupied };
}

/** Classic blocks whose doorways match the anchor's open edge, best first. */
export function listStitchCandidatesForNode(
  doc: AstrolabeDocument,
  anchorNodeId: string,
  edge: EdgeAxis,
  availableBlockNames: readonly string[],
  inspectBlockPortals?: (blockName: string) => DoorwayPortal[],
): ClassicStitchCandidate[] {
  const anchor = resolveAnchorRoom(doc, anchorNodeId);
  if (!anchor || availableBlockNames.length === 0) return [];
  return findBlockStitchCandidates(doc, anchor.id, edge, availableBlockNames, inspectBlockPortals);
}

const portalCache = new WeakMap<ClassicBsa, Map<string, DoorwayPortal[]>>();

/** Reads the doorways of a classic block once per archive, for ranking stitch candidates. */
export function classicBlockPortalInspector(bsa: ClassicBsa): (blockName: string) => DoorwayPortal[] {
  const cache = portalCache.get(bsa) ?? new Map<string, DoorwayPortal[]>();
  portalCache.set(bsa, cache);
  return (blockName) => {
    let portals = cache.get(blockName);
    if (!portals) {
      const index = bsa.findByName(blockName);
      const block = index === undefined ? undefined : createDocumentFromClassicBlock(bsa, index);
      const rootId = block?.rootOrder[0];
      portals = block && rootId ? extractBlockPortals(block, rootId) : [];
      cache.set(blockName, portals);
    }
    return portals;
  };
}

export type ClassicStitchError = 'ANCHOR_NOT_FOUND' | 'CELL_OCCUPIED' | 'NO_CLASSIC_CANDIDATE' | 'EMPTY_BLOCK';

export interface ClassicStitchPlan {
  ok: true;
  anchorId: string;
  edge: EdgeAxis;
  blockName: string;
  gridX: number;
  gridZ: number;
  /** The block imported on its own, before ids and positions are moved into the target document. */
  block: AstrolabeDocument;
  blockRootId: string;
}

export type ClassicStitchPlanResult =
  | ClassicStitchPlan
  | { ok: false; error: ClassicStitchError; message: string; gridX?: number; gridZ?: number };

/** Picks the block and cell for stitching onto an anchor's edge without touching the document. */
export function planClassicStitch(
  doc: AstrolabeDocument,
  bsa: ClassicBsa,
  anchorNodeId: string,
  edge: EdgeAxis,
  opts?: { preferredBlockName?: string; availableBlockNames?: readonly string[] },
): ClassicStitchPlanResult {
  const anchor = resolveAnchorRoom(doc, anchorNodeId);
  if (!anchor) return { ok: false, error: 'ANCHOR_NOT_FOUND', message: 'Anchor room or block was not found.' };
  const cell = getNeighborCellCoords(doc, anchor.id, edge);
  if (cell.occupied) {
    return {
      ok: false,
      error: 'CELL_OCCUPIED',
      message: `Grid cell (${cell.x}, ${cell.z}) along ${edge} is already occupied.`,
      gridX: cell.x,
      gridZ: cell.z,
    };
  }
  const available = opts?.availableBlockNames ?? bsa.entries.map((e) => e.name).filter((n) => /\.RDB$/i.test(n));
  const preferred = opts?.preferredBlockName?.trim().toUpperCase();
  const blockName =
    preferred && bsa.findByName(preferred) !== undefined
      ? preferred
      : listStitchCandidatesForNode(doc, anchor.id, edge, available, classicBlockPortalInspector(bsa))[0]?.blockName;
  const bsaIndex = blockName ? bsa.findByName(blockName) : undefined;
  if (!blockName || bsaIndex === undefined) {
    return { ok: false, error: 'NO_CLASSIC_CANDIDATE', message: 'No matching classic .RDB block found in BLOCKS.BSA.' };
  }
  const block = createDocumentFromClassicBlock(bsa, bsaIndex);
  const blockRootId = block.rootOrder[0];
  if (!blockRootId || !block.nodes[blockRootId]) {
    return { ok: false, error: 'EMPTY_BLOCK', message: `Block '${blockName}' produced no root node.` };
  }
  return { ok: true, anchorId: anchor.id, edge, blockName, gridX: cell.x, gridZ: cell.z, block, blockRootId };
}

/** Marks the doorway of a block that has none, on the edge it shares with the anchor, at the anchor's slot and height. */
function addSharedEdgeSocket(draft: AstrolabeDocument, plan: ClassicStitchPlan, rootId: string, id: string): void {
  const anchor = extractBlockPortals(draft, plan.anchorId).find((p) => p.edge === plan.edge);
  const edge = oppositeEdge(plan.edge);
  const slot = anchor?.slot ?? 0;
  const { dx, dz } = edgeOffset(edge);
  const along = CLASSIC_BLOCK_METRES * (slot === 1 ? 0.75 : 0.25);
  const across = (d: number): number => (d === 0 ? along : d > 0 ? CLASSIC_BLOCK_METRES : 0);
  nodeGraph.addNode(draft, {
    id,
    parentId: rootId,
    name: `Doorway ${edge}`,
    kind: 'pin',
    t: [plan.gridX * CLASSIC_BLOCK_METRES + across(dx), anchor?.floorY ?? draft.nodes[rootId]!.t[1], plan.gridZ * CLASSIC_BLOCK_METRES + across(dz)],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'doorSocket', edge, slot }],
  });
}

/** The first numbered `stem-N-` prefix that no node in the document uses. */
export function freeStitchPrefix(doc: Pick<AstrolabeDocument, 'nodes'>, stem: string): string {
  const ids = Object.keys(doc.nodes);
  let n = 1;
  while (ids.some((id) => id.startsWith(`${stem}-${n}-`))) n++;
  return `${stem}-${n}-`;
}

/** Copies a planned block into a draft document under fresh ids; returns the new root id and node count. */
export function applyClassicStitch(
  draft: AstrolabeDocument,
  plan: ClassicStitchPlan,
  idPrefix = freeStitchPrefix(draft, 'stitch'),
): { rootId: string; importedNodes: number } {
  const { block, blockName, gridX, gridZ } = plan;
  const root = block.nodes[plan.blockRootId]!;
  const offsetX = gridX * CLASSIC_BLOCK_METRES - root.t[0];
  const offsetZ = gridZ * CLASSIC_BLOCK_METRES - root.t[2];
  const snapKey = `${blockName}#${gridX},${gridZ}`;
  const srcSnap = block.blockSnapshots?.[blockName];
  if (srcSnap) draft.blockSnapshots = { ...(draft.blockSnapshots ?? {}), [snapKey]: structuredClone(srcSnap) };

  const hasOwnDoorways = extractBlockPortals(block, plan.blockRootId).length > 0;
  const imported = listAllNodes(block);
  const idMap = new Map(imported.map((n) => [n.id, `${idPrefix}${n.id}`]));
  for (const orig of imported) {
    const copy = structuredClone(orig);
    copy.id = idMap.get(orig.id)!;
    copy.parentId = orig.parentId ? (idMap.get(orig.parentId) ?? null) : null;
    copy.t = [Number((orig.t[0] + offsetX).toFixed(3)), orig.t[1], Number((orig.t[2] + offsetZ).toFixed(3))];
    copy.components = copy.components.map((c) => {
      if (c.kind === 'classicPin' && srcSnap) return { ...c, snapshotKey: snapKey };
      if (c.kind === 'gridCell') return { ...c, x: gridX, z: gridZ, isStartingBlock: false, blockName };
      return c;
    });
    if (orig.id === root.id) copy.name = `${blockName} [${gridX},${gridZ}]`;
    nodeGraph.addNode(draft, copy);
  }
  if (!hasOwnDoorways) addSharedEdgeSocket(draft, plan, idMap.get(root.id)!, `${idPrefix}socket`);
  return { rootId: idMap.get(root.id)!, importedNodes: imported.length };
}
