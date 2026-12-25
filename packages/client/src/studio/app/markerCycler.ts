import { listAllNodes, type AstrolabeDocument, type DocNode, type NodeKind, type Vec3 } from '@astrolabe/core';

export const MARKER_NODE_KINDS: ReadonlySet<NodeKind> = new Set([
  'light', 'flat', 'trigger', 'spawn', 'exit', 'encounter', 'loot', 'scenario', 'waypoint', 'script', 'portal', 'sound',
]);

export interface MarkerCycleState {
  anchorPos?: Vec3;
  clusterIds?: string[];
}

export interface MarkerCycleResult {
  next: DocNode;
  index: number;
  total: number;
  isOverlapCluster: boolean;
  clusterIds: string[];
  anchorPos: Vec3;
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Collects visible non-stage nodes within `radiusM` of `anchorPos`, prioritizing marker kinds first. */
export function findOverlappingMarkerCluster(
  doc: AstrolabeDocument,
  anchorPos: Vec3,
  radiusM = 3.0,
): DocNode[] {
  const hits: Array<{ node: DocNode; dist: number; isMarker: boolean }> = [];
  for (const n of listAllNodes(doc)) {
    if (n.visible === false || n.kind === 'stage') continue;
    const d = dist3(n.t, anchorPos);
    if (d <= radiusM) {
      hits.push({ node: n, dist: d, isMarker: MARKER_NODE_KINDS.has(n.kind) });
    }
  }
  hits.sort((a, b) => {
    if (a.isMarker !== b.isMarker) return a.isMarker ? -1 : 1;
    if (Math.abs(a.dist - b.dist) > 1e-3) return a.dist - b.dist;
    return a.node.id.localeCompare(b.node.id);
  });
  return hits.map((h) => h.node);
}

/** Cycles through overlapping nodes near the current selection, or all visible markers if none overlap. */
export function cycleOverlappingNode(
  doc: AstrolabeDocument,
  currentNodeId: string | null,
  direction: 1 | -1,
  state?: MarkerCycleState,
  radiusM = 3.0,
): MarkerCycleResult | null {
  if (
    currentNodeId &&
    state?.clusterIds &&
    state.clusterIds.length >= 2 &&
    state.clusterIds.includes(currentNodeId) &&
    state.clusterIds.every((id) => doc.nodes[id] && doc.nodes[id]!.visible !== false)
  ) {
    const idx = state.clusterIds.indexOf(currentNodeId);
    const nextIdx = (idx + direction + state.clusterIds.length) % state.clusterIds.length;
    const next = doc.nodes[state.clusterIds[nextIdx]!]!;
    return {
      next,
      index: nextIdx,
      total: state.clusterIds.length,
      isOverlapCluster: true,
      clusterIds: [...state.clusterIds],
      anchorPos: state.anchorPos ? [...state.anchorPos] as Vec3 : [...next.t] as Vec3,
    };
  }

  const current = currentNodeId ? doc.nodes[currentNodeId] : undefined;
  if (current) {
    const cluster = findOverlappingMarkerCluster(doc, current.t, radiusM);
    if (cluster.length >= 2) {
      const idx = cluster.findIndex((n) => n.id === current.id);
      const start = idx >= 0 ? idx : 0;
      const nextIdx = (start + direction + cluster.length) % cluster.length;
      const next = cluster[nextIdx]!;
      return {
        next,
        index: nextIdx,
        total: cluster.length,
        isOverlapCluster: true,
        clusterIds: cluster.map((n) => n.id),
        anchorPos: [...current.t] as Vec3,
      };
    }
  }

  const markers = listAllNodes(doc)
    .filter((n) => n.visible !== false && MARKER_NODE_KINDS.has(n.kind))
    .sort((a, b) => a.t[0] - b.t[0] || a.t[2] - b.t[2] || a.id.localeCompare(b.id));
  if (markers.length === 0) return null;
  const idx = currentNodeId ? markers.findIndex((n) => n.id === currentNodeId) : -1;
  const nextIdx = idx < 0
    ? (direction > 0 ? 0 : markers.length - 1)
    : (idx + direction + markers.length) % markers.length;
  const next = markers[nextIdx]!;
  return {
    next,
    index: nextIdx,
    total: markers.length,
    isOverlapCluster: false,
    clusterIds: [],
    anchorPos: [...next.t] as Vec3,
  };
}
