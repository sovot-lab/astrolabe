import * as graph from './nodeGraph.ts';
import { pinSnapshots } from './classic/editSupport.ts';
import { settleCopiedStarts } from './playerStart.ts';
import { resolvePayloadBlobs, type PayloadBlobs } from './payloadBlobs.ts';
import type { AstrolabeDocument, ClassicObjectSnapshot, DocNode, HistoryOrigin, Vec3 } from './schema.ts';
import type { ProjectStore } from './projectStore.ts';

/** Portable subtree clipboard payload supporting cross-stage copy and paste. */
export interface ClipboardPayload {
  format: 'astrolabe-clipboard/1';
  sourceStageId: string;
  rootIds: string[];
  nodes: Record<string, DocNode>;
  children: Record<string, string[]>;
  blockSnapshots?: Record<string, ClassicObjectSnapshot>;
  blobs?: PayloadBlobs;
}

export interface PasteClipboardOptions {
  targetStageId?: string;
  parentId?: string | null;
  offset?: Vec3;
  origin?: HistoryOrigin;
}

function hasAncestorInSet(
  nodes: Record<string, DocNode>,
  id: string,
  candidates: Set<string>,
): boolean {
  const seen = new Set<string>([id]);
  let cur = nodes[id]?.parentId ?? null;
  while (cur !== null && Object.hasOwn(nodes, cur)) {
    if (candidates.has(cur)) return true;
    if (seen.has(cur)) break;
    seen.add(cur);
    cur = nodes[cur]?.parentId ?? null;
  }
  return false;
}

/**
 * Serializes the selected node subtrees from a document view.
 * Nodes whose ancestor is also in `rootIds` are pruned so only top-most roots remain,
 * preserving the caller's root order.
 */
export function serializeClipboardSubtrees(
  doc: AstrolabeDocument,
  rootIds: readonly string[],
  sourceStageId: string,
): ClipboardPayload {
  const deduped: string[] = [];
  const seenRoot = new Set<string>();
  for (const id of rootIds) {
    if (!seenRoot.has(id) && Object.hasOwn(doc.nodes, id)) {
      seenRoot.add(id);
      deduped.push(id);
    }
  }

  const candidateSet = new Set(deduped);
  const keptRoots = deduped.filter((id) => !hasAncestorInSet(doc.nodes, id, candidateSet));

  const nodes: Record<string, DocNode> = {};
  const children: Record<string, string[]> = {};
  const visited = new Set<string>();

  const capture = (id: string): void => {
    if (visited.has(id) || !Object.hasOwn(doc.nodes, id)) return;
    visited.add(id);
    nodes[id] = structuredClone(doc.nodes[id]!);
    const childList: string[] = [];
    const seenChild = new Set<string>();
    for (const cid of doc.children[id] ?? []) {
      if (!seenChild.has(cid) && Object.hasOwn(doc.nodes, cid)) {
        seenChild.add(cid);
        childList.push(cid);
      }
    }
    children[id] = childList;
    for (const cid of childList) capture(cid);
  };

  for (const rootId of keptRoots) capture(rootId);

  return {
    format: 'astrolabe-clipboard/1',
    sourceStageId,
    rootIds: keptRoots,
    nodes,
    children,
    blockSnapshots: pinSnapshots(doc.blockSnapshots, nodes),
  };
}

function collectExistingLinkGroups(store: ProjectStore): Set<string> {
  const groups = new Set<string>();
  const project = store.snapshot;
  for (const stageId of project.stageOrder) {
    const stage = project.stages[stageId];
    if (!stage) continue;
    for (const node of Object.values(stage.nodes)) {
      if (node.linkGroupId) groups.add(node.linkGroupId);
    }
  }
  return groups;
}

/**
 * Deep-clones serialized subtrees into a target stage as one undoable history entry.
 * Remaps node IDs, parent links, internal cross-node references, and link groups so pasted
 * copies remain internally wired without colliding with existing nodes or linksets.
 */
export function cloneClipboardIntoStage(
  store: ProjectStore,
  payload: ClipboardPayload,
  opts?: PasteClipboardOptions,
): string[] {
  if (!payload || payload.format !== 'astrolabe-clipboard/1' || payload.rootIds.length === 0) return [];

  const targetStageId = opts?.targetStageId ?? store.currentStageId;
  const targetStage = store.snapshot.stages[targetStageId];
  if (!targetStage) {
    throw new Error(`Stage '${targetStageId}' not found`);
  }

  const targetParentId = opts?.parentId ?? null;
  if (targetParentId !== null && !Object.hasOwn(targetStage.nodes, targetParentId)) {
    throw new Error(`Parent node '${targetParentId}' not found`);
  }

  const orderedSourceIds: string[] = [];
  const validRoots: string[] = [];
  const visited = new Set<string>();

  const collect = (id: string): void => {
    if (visited.has(id) || !Object.hasOwn(payload.nodes, id)) return;
    visited.add(id);
    orderedSourceIds.push(id);
    for (const cid of payload.children[id] ?? []) collect(cid);
  };

  for (const rootId of payload.rootIds) {
    if (!visited.has(rootId) && Object.hasOwn(payload.nodes, rootId)) {
      validRoots.push(rootId);
      collect(rootId);
    }
  }

  if (validRoots.length === 0) return [];
  const newBlobs = resolvePayloadBlobs(Object.fromEntries(orderedSourceIds.map((id) => [id, payload.nodes[id]!])), payload.blobs, store.blobs);

  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();
  for (const srcId of orderedSourceIds) {
    let nextId = store.allocId(srcId);
    while (usedIds.has(nextId)) {
      nextId = store.allocId(srcId);
    }
    usedIds.add(nextId);
    idMap.set(srcId, nextId);
  }

  const existingLinkGroups = collectExistingLinkGroups(store);
  const linkGroupMap = new Map<string, string>();
  const allocLinkGroup = (): string => {
    let candidate = store.allocId('link');
    while (existingLinkGroups.has(candidate)) {
      candidate = store.allocId('link');
    }
    existingLinkGroups.add(candidate);
    return candidate;
  };

  const remapRef = (id: string | undefined): string | undefined =>
    id !== undefined && idMap.has(id) ? idMap.get(id)! : id;

  const offset = opts?.offset;

  const clonesToAdd: DocNode[] = [];
  const addVisited = new Set<string>();

  const buildClone = (srcId: string, parentId: string | null): void => {
    if (addVisited.has(srcId)) return;
    addVisited.add(srcId);

    const orig = payload.nodes[srcId]!;
    const clone = structuredClone(orig);
    clone.id = idMap.get(srcId)!;
    clone.parentId = parentId;

    if (offset) {
      clone.t = [clone.t[0] + offset[0], clone.t[1] + offset[1], clone.t[2] + offset[2]];
      clone.components = graph.shiftWaypointComponents(clone.components, offset);
    }

    if (clone.linkGroupId) {
      let remappedGroup = linkGroupMap.get(clone.linkGroupId);
      if (!remappedGroup) {
        remappedGroup = allocLinkGroup();
        linkGroupMap.set(clone.linkGroupId, remappedGroup);
      }
      clone.linkGroupId = remappedGroup;
    }

    clone.components = graph.remapNodeReferences(clone.components, remapRef);
    clonesToAdd.push(clone);

    for (const cid of payload.children[srcId] ?? []) {
      if (Object.hasOwn(payload.nodes, cid)) {
        buildClone(cid, clone.id);
      }
    }
  };

  for (const rootId of validRoots) {
    buildClone(rootId, targetParentId);
  }

  const label =
    validRoots.length === 1
      ? `Paste ${payload.nodes[validRoots[0]!]!.name}`
      : `Paste ${validRoots.length} items`;

  for (const [hash, bytes] of newBlobs) store.blobs.putSyncHash(hash, bytes);
  store.transactStage(
    label,
    (draft) => {
      for (const node of clonesToAdd) {
        graph.addNode(draft, node);
      }
      settleCopiedStarts(draft.nodes, clonesToAdd.map((n) => n.id));
      if (payload.blockSnapshots) draft.blockSnapshots = { ...payload.blockSnapshots, ...draft.blockSnapshots };
    },
    { stageId: targetStageId, origin: opts?.origin ?? 'human' },
  );

  return validRoots.map((rootId) => idMap.get(rootId)!);
}
