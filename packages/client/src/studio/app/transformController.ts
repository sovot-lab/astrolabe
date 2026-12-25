import {
  applyMat3,
  degToFileRot,
  fileRotToDeg,
  fileRotToMat3,
  mat3ToFileRot,
  mulMat3,
  nodeFileRotation,
  nodeGraph,
  rotationFields,
  type ClassicPinComponent,
  type DocNode,
  type FileRotation,
  type Mat3,
  type ProjectStore,
  type Vec3,
} from '@astrolabe/core';
import { applyClassicPinMode, promoteClassicPinToSet } from '@astrolabe/spatial';
import type { WebGL2DungeonViewport } from '../webglViewport.ts';
import { clampNum } from './dom.ts';
import type { EditorSessionStore } from './editorSessionStore.ts';

export interface TransformControllerHost {
  readonly store: ProjectStore;
  readonly renderer: WebGL2DungeonViewport;
  readonly session: EditorSessionStore;
  syncUi(): void;
  showToast(msg: string): void;
}

type Axis = 'x' | 'y' | 'z';
const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;
const MAX_COORD_M = 10000;

/**
 * `nodeIds` plus everything that moves with them: their linked sets and every descendant.
 * In Edit Linked, only `nodeIds`. Locked nodes stay where they are.
 */
export function movingWith(host: Pick<TransformControllerHost, 'store' | 'renderer'>, nodeIds: Iterable<string>): string[] {
  const doc = host.store.activeDoc;
  const free = (id: string): boolean => Object.hasOwn(doc.nodes, id) && !doc.nodes[id]!.locked;
  const listed = [...new Set(nodeIds)].filter(free);
  if (host.renderer.subSelect === 'linked') return listed;
  const out = new Set<string>();
  const queue = listed;
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (out.has(id) || !free(id)) continue;
    out.add(id);
    const group = doc.nodes[id]!.linkGroupId;
    if (group) queue.push(...Object.values(doc.nodes).filter((n) => n.linkGroupId === group).map((n) => n.id));
    queue.push(...(doc.children[id] ?? []));
  }
  return [...out];
}

/** The nodes that move when `nodeId` alone is edited. */
export function linkedTargetsOf(host: TransformControllerHost, nodeId: string): string[] {
  return movingWith(host, [nodeId]);
}

/** The nodes a gizmo drag on `nodeId` edits: the selection when the node is in it, and nothing when it is locked. */
function gizmoTargets(host: TransformControllerHost, nodeId: string): string[] {
  const node = host.store.activeDoc.nodes[nodeId];
  if (node?.locked) {
    host.showToast(`${node.name} is locked`);
    return [];
  }
  const selected = host.session.selectedNodeIds;
  return movingWith(host, selected.has(nodeId) ? selected : [nodeId]);
}

const coord = (v: number, digits: number): number => clampNum(Number(v.toFixed(digits)), -MAX_COORD_M, MAX_COORD_M);

/** The position, patrol points, and pin state of a node after `place` maps its world points. */
export function placedPatch(node: DocNode, place: (p: Vec3) => Vec3): Partial<DocNode> {
  const components = (promoteClassicPinToSet(node) ?? node.components).map((c) => (c.kind === 'waypointPath' ? { ...c, points: c.points.map(place) } : c));
  return { t: place(node.t), components };
}

/** Moves nodes along one axis as one edit. */
export function moveNodes(store: ProjectStore, ids: readonly string[], axisIndex: 0 | 1 | 2, delta: number, label: string): void {
  if (ids.length === 0) return;
  const place = (p: Vec3): Vec3 => p.map((v, i) => (i === axisIndex ? coord(v + delta, 2) : v)) as Vec3;
  store.updateNodesCoalesced(new Map(ids.map((id) => [id, placedPatch(store.activeDoc.nodes[id]!, place)])), label);
}

const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const fromPivot = (pivot: Vec3, m: Mat3) => (p: Vec3): Vec3 => {
  const moved = applyMat3(m, [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]]);
  return [coord(pivot[0] + moved[0], 3), coord(pivot[1] + moved[1], 3), coord(pivot[2] + moved[2], 3)];
};

/** Turns `leadId` by one classic angle and swings the other nodes around it by the same rotation. */
export function rotateNodes(store: ProjectStore, ids: readonly string[], leadId: string, axisIndex: 0 | 1 | 2, deltaDeg: number, label: string): void {
  const nodes = store.activeDoc.nodes;
  const lead = nodes[leadId];
  if (!lead || ids.length === 0) return;
  const before = nodeFileRotation(lead);
  const degs = fileRotToDeg(before);
  degs[axisIndex] = clampNum(Number((degs[axisIndex] + deltaDeg).toFixed(1)), -3600, 3600);
  const after = degToFileRot(degs);
  const turn = mulMat3(fileRotToMat3(after), transpose(fileRotToMat3(before)));
  const place = fromPivot(lead.t, turn);
  const turned = (n: DocNode): FileRotation => (n.id === leadId ? after : mat3ToFileRot(mulMat3(turn, fileRotToMat3(nodeFileRotation(n)))));
  store.updateNodesCoalesced(
    new Map(ids.map((id) => {
      const n = nodes[id]!;
      return [id, { ...placedPatch(n, id === leadId ? (p) => (p === n.t ? n.t : place(p)) : place), ...rotationFields(turned(n)) }];
    })),
    label,
  );
}

/** Switches all ClassicPin components on a node between `'adopt'`, `'set'`, `'hide'`, and `'detach'`. */
export function setClassicPinMode(host: TransformControllerHost, node: DocNode, mode: ClassicPinComponent['mode']): void {
  host.store.updateNode(node.id, applyClassicPinMode(node, mode), `ClassicPin ${mode}`);
  host.renderer.invalidateScene();
  host.syncUi();
  host.showToast(`ClassicPin -> ${mode}`);
}

/** Copies whatever a drag on the node would move, in place, and selects the copies; returns the node's own copy. */
export function duplicateForShiftDrag(host: TransformControllerHost, nodeId: string): string | null {
  const orig = host.store.activeDoc.nodes[nodeId];
  if (!orig) return null;
  const sources = gizmoTargets(host, nodeId);
  if (sources.length === 0) return null;
  const known = new Set(Object.keys(host.store.activeDoc.nodes));
  // The copies stay at the original spot and join the drag gesture, so one undo removes them.
  const dupId = host.store.duplicateIntoGesture(nodeId, `Shift+Drag clone ${orig.name}`, sources);
  if (!dupId) return null;
  const doc = host.store.activeDoc;
  const copies = Object.keys(doc.nodes).filter((id) => !known.has(id));
  // Edit Linked moves only what is selected, so it needs the copied children in the selection too.
  const roots = host.renderer.subSelect === 'linked' ? copies : nodeGraph.topmost(doc, copies);
  host.session.setSelection(roots, dupId);
  host.renderer.invalidateScene();
  host.showToast(roots.length > 1 ? `Cloned ${roots.length} nodes` : `Cloned ${orig.name}`);
  return dupId;
}

const nameOf = (host: TransformControllerHost, id: string): string => host.store.activeDoc.nodes[id]?.name ?? id;

export function applyDragDelta(host: TransformControllerHost, nodeId: string, axis: Axis, delta: number): void {
  moveNodes(host.store, gizmoTargets(host, nodeId), AXIS_INDEX[axis], delta, `Move ${nameOf(host, nodeId)} ${axis.toUpperCase()}`);
}

export function applyRotateDelta(host: TransformControllerHost, nodeId: string, axis: Axis, deltaDeg: number): void {
  rotateNodes(host.store, gizmoTargets(host, nodeId), nodeId, AXIS_INDEX[axis], deltaDeg, `Rotate ${nameOf(host, nodeId)}`);
}

/** Scales the gizmo node on one of its own axes, and stretches the rest of the group along that direction. */
export function applyScaleDelta(host: TransformControllerHost, nodeId: string, axis: Axis, deltaScale: number): void {
  const nodes = host.store.activeDoc.nodes;
  const lead = nodes[nodeId];
  if (!lead) return;
  const targets = gizmoTargets(host, nodeId);
  if (targets.length === 0) return;
  const idx = AXIS_INDEX[axis];
  const size = clampNum(Number((lead.s[idx] + deltaScale).toFixed(2)), 0.25, 100);
  const ratio = size / lead.s[idx];
  const leadMat = fileRotToMat3(nodeFileRotation(lead));
  const stretch: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  stretch[idx * 4] = ratio;
  const place = fromPivot(lead.t, mulMat3(mulMat3(leadMat, stretch), transpose(leadMat)));
  const unit: Vec3 = [0, 0, 0];
  unit[idx] = 1;
  const dir = applyMat3(leadMat, unit);
  const patches = new Map<string, Partial<DocNode>>();
  for (const id of targets) {
    const n = nodes[id]!;
    const s: Vec3 = [...n.s];
    if (id === nodeId) {
      s[idx] = size;
      patches.set(id, { ...placedPatch(n, (p) => (p === n.t ? n.t : place(p))), s });
      continue;
    }
    const along = applyMat3(transpose(fileRotToMat3(nodeFileRotation(n))), dir).map(Math.abs);
    const own = along.indexOf(Math.max(...along));
    s[own] = clampNum(Number((s[own]! * ratio).toFixed(4)), 0.25, 100);
    patches.set(id, { ...placedPatch(n, place), s });
  }
  host.store.updateNodesCoalesced(patches, `Scale ${lead.name} ${axis.toUpperCase()}`);
}
