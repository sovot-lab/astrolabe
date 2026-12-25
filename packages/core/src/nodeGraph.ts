import type { DocComponent, DocNode, StageLocation, Vec3 } from './schema.ts';
import { remapBeatRefs } from './classic/editSupport.ts';
import { settleCopiedStarts } from './playerStart.ts';
import { sanitizeNode } from './store.ts';

/** The editable node tree of one stage. StageScene and AstrolabeDocument drafts both satisfy it. */
export interface NodeGraph {
  nodes: Record<string, DocNode>;
  rootOrder: string[];
  children: Record<string, string[]>;
}

export type IdAllocator = (prefix: string) => string;

function has(g: NodeGraph, id: string): boolean {
  return Object.hasOwn(g.nodes, id);
}

function detach(g: NodeGraph, node: DocNode): void {
  if (node.parentId === null) g.rootOrder = g.rootOrder.filter((r) => r !== node.id);
  else if (g.children[node.parentId]) g.children[node.parentId] = g.children[node.parentId]!.filter((c) => c !== node.id);
}

function attach(g: NodeGraph, id: string, parentId: string | null, index?: number): void {
  const list = parentId === null ? g.rootOrder : (g.children[parentId] ??= []);
  const at = index === undefined ? list.length : Math.max(0, Math.min(list.length, Math.trunc(index)));
  list.splice(at, 0, id);
}

export function addNode(g: NodeGraph, node: DocNode): void {
  if (has(g, node.id)) throw new Error(`Node '${node.id}' already exists`);
  if (node.parentId !== null && !has(g, node.parentId)) throw new Error(`Parent node '${node.parentId}' not found`);
  g.nodes[node.id] = sanitizeNode(node);
  attach(g, node.id, node.parentId);
  g.children[node.id] ??= [];
}

/** Applies a patch to one node, keeping its id and parent; parent changes go through reparentNode. */
export function updateNode(g: NodeGraph, id: string, patch: Partial<DocNode>): DocNode {
  const existing = has(g, id) ? g.nodes[id]! : undefined;
  if (!existing) throw new Error(`Node '${id}' not found`);
  if (patch.parentId !== undefined && patch.parentId !== existing.parentId) throw new Error('Use reparentNode to change parentId');
  const next = sanitizeNode({ ...existing, ...structuredClone(patch), id: existing.id, parentId: existing.parentId });
  g.nodes[id] = next;
  return next;
}

/** The node and every descendant, parents before children. */
export function collectSubtree(g: NodeGraph, id: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (cur: string): void => {
    if (seen.has(cur) || !has(g, cur)) return;
    seen.add(cur);
    out.push(cur);
    for (const child of g.children[cur] ?? []) visit(child);
  };
  visit(id);
  return out;
}

/** Removes the node and its whole subtree; returns the removed ids. */
export function deleteSubtree(g: NodeGraph, id: string): string[] {
  const target = has(g, id) ? g.nodes[id]! : undefined;
  if (!target) return [];
  const removed = collectSubtree(g, id);
  detach(g, target);
  for (const rem of removed) {
    delete g.nodes[rem];
    delete g.children[rem];
  }
  return removed;
}

/** Rewrites internal cross-node references inside a node's components using remapRef. */
export function remapNodeReferences(
  components: DocComponent[],
  remapRef: (id: string | undefined) => string | undefined,
): DocComponent[] {
  return remapBeatRefs(components.map((comp): DocComponent => {
    if (comp.kind === 'actionLink' && comp.targetNodeId !== undefined) return { ...comp, targetNodeId: remapRef(comp.targetNodeId) };
    if (comp.kind === 'trigger' && comp.action.targetNodeId !== undefined) return { ...comp, action: { ...comp.action, targetNodeId: remapRef(comp.action.targetNodeId) } };
    if (comp.kind === 'scenarioBeat' && comp.targetNodeId !== undefined) return { ...comp, targetNodeId: remapRef(comp.targetNodeId) };
    if (comp.kind === 'scriptRule') {
      const nextActions = comp.actions.map((a) => (a.targetNodeId !== undefined ? { ...a, targetNodeId: remapRef(a.targetNodeId) } : a));
      return { ...comp, ...(comp.sourceNodeId !== undefined ? { sourceNodeId: remapRef(comp.sourceNodeId) } : {}), actions: nextActions };
    }
    if (comp.kind === 'encounter' && comp.patrolPathId !== undefined) return { ...comp, patrolPathId: remapRef(comp.patrolPathId) };
    if (comp.kind === 'flat' && comp.npcProfile) {
      const np = comp.npcProfile;
      const conds = np.conditionalLines?.map((cl) => (cl.whenKilledId !== undefined ? { ...cl, whenKilledId: remapRef(cl.whenKilledId) } : cl));
      if (np.routeNodeId !== undefined || conds) {
        return { ...comp, npcProfile: { ...np, ...(np.routeNodeId !== undefined ? { routeNodeId: remapRef(np.routeNodeId) } : {}), ...(conds ? { conditionalLines: conds } : {}) } };
      }
    }
    return comp;
  }), remapRef);
}

/** Shifts world-space waypointPath control points by a translation offset. */
export function shiftWaypointComponents(components: DocComponent[], offset: Vec3): DocComponent[] {
  if (offset[0] === 0 && offset[1] === 0 && offset[2] === 0) return components;
  return components.map((comp): DocComponent =>
    comp.kind === 'waypointPath'
      ? { ...comp, points: comp.points.map((pt): Vec3 => [pt[0] + offset[0], pt[1] + offset[1], pt[2] + offset[2]]) }
      : comp,
  );
}

/** The given nodes without repeats, missing ids, and nodes that a listed ancestor already includes. */
export function topmost(g: NodeGraph, ids: readonly string[]): string[] {
  const valid = [...new Set(ids)].filter((id) => has(g, id));
  const listed = new Set(valid);
  return valid.filter((id) => {
    const seen = new Set([id]);
    for (let up = g.nodes[id]!.parentId; up !== null && has(g, up) && !seen.has(up); up = g.nodes[up]!.parentId) {
      if (listed.has(up)) return false;
      seen.add(up);
    }
    return true;
  });
}

/** Copies a subtree next to the original, offset 1.5 m on X and Z by default; returns the new root id. */
export function duplicateSubtree(g: NodeGraph, id: string, alloc: IdAllocator, offset = 1.5): string | null {
  return duplicateSubtrees(g, [id], alloc, offset)[0] ?? null;
}

/** Copies several subtrees as one set, so links and link groups stay inside the copies. Returns the new root ids. */
export function duplicateSubtrees(g: NodeGraph, ids: readonly string[], alloc: IdAllocator, offset = 1.5): string[] {
  const roots = topmost(g, ids);
  const sets = roots.map((id) => ({ id, members: collectSubtree(g, id) }));
  const idMap = new Map<string, string>();
  const groups = new Map<string, number>();
  for (const { id, members } of sets) {
    for (const srcId of members) {
      idMap.set(srcId, alloc(srcId === id ? `${srcId}-copy` : `${srcId}-c`));
      const group = g.nodes[srcId]!.linkGroupId;
      if (group) groups.set(group, (groups.get(group) ?? 0) + 1);
    }
  }
  const groupMap = new Map([...groups].filter(([, count]) => count > 1).map(([group]) => [group, alloc('link')]));
  const remapRef = (ref: string | undefined): string | undefined => (ref !== undefined && idMap.has(ref) ? idMap.get(ref)! : ref);
  for (const { id, members } of sets) {
    const src = g.nodes[id]!;
    const rootT: Vec3 = offset === 0 ? [...src.t] : [Number((src.t[0] + offset).toFixed(2)), src.t[1], Number((src.t[2] + offset).toFixed(2))];
    const delta: Vec3 = [rootT[0] - src.t[0], 0, rootT[2] - src.t[2]];
    for (const srcId of members) {
      const orig = g.nodes[srcId]!;
      const isRoot = srcId === id;
      const copy = sanitizeNode(orig);
      copy.id = idMap.get(srcId)!;
      copy.parentId = isRoot ? src.parentId : (orig.parentId !== null ? (idMap.get(orig.parentId) ?? src.parentId) : null);
      const group = orig.linkGroupId && groupMap.get(orig.linkGroupId);
      if (group) copy.linkGroupId = group;
      else delete copy.linkGroupId;
      copy.name = isRoot ? `${orig.name} (Copy)` : copy.name;
      copy.t = isRoot ? rootT : [copy.t[0] + delta[0], copy.t[1], copy.t[2] + delta[2]];
      copy.components = remapNodeReferences(shiftWaypointComponents(copy.components, delta), remapRef);
      g.nodes[copy.id] = copy;
      attach(g, copy.id, copy.parentId);
      g.children[copy.id] = [];
    }
  }
  settleCopiedStarts(g.nodes, [...idMap.values()]);
  return roots.map((id) => idMap.get(id)!);
}

/** Moves a node under a new parent (null for root) at an optional sibling index, refusing cycles. */
export function reparentNode(g: NodeGraph, id: string, parentId: string | null, index?: number): void {
  const node = has(g, id) ? g.nodes[id]! : undefined;
  if (!node) throw new Error(`Node '${id}' not found`);
  if (parentId !== null && !has(g, parentId)) throw new Error(`Parent node '${parentId}' not found`);
  if (parentId !== null && collectSubtree(g, id).includes(parentId)) throw new Error(`Cannot move '${id}' under its own subtree`);
  detach(g, node);
  g.nodes[id] = { ...node, parentId };
  attach(g, id, parentId, index);
}

/** Tags the existing nodes with one link group; returns the ids that were tagged. */
export function linkNodes(g: NodeGraph, ids: readonly string[], groupId: string): string[] {
  const valid = [...new Set(ids)].filter((id) => has(g, id));
  if (valid.length < 2) return [];
  for (const id of valid) g.nodes[id] = { ...g.nodes[id]!, linkGroupId: groupId };
  return valid;
}

export function unlinkNodes(g: NodeGraph, ids: readonly string[]): string[] {
  const valid = [...new Set(ids)].filter((id) => has(g, id) && g.nodes[id]!.linkGroupId);
  for (const id of valid) {
    const next = { ...g.nodes[id]! };
    delete next.linkGroupId;
    g.nodes[id] = next;
  }
  return valid;
}

export function setStageMeta(draft: { metadata: StageLocation }, patch: Partial<StageLocation>): void {
  draft.metadata = { ...draft.metadata, ...patch };
}
