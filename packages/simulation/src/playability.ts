import {
  listAllNodes,
  type AstrolabeDocument,
  type DocNode,
  type DoorSocketComponent,
  type EdgeAxis,
} from '@astrolabe/core';
import {
  findModularPieceAt,
  gridCellOfNode,
  listPairedArchNodes,
  pairDoorways,
  validateSpatialConnectivity,
} from '@astrolabe/spatial';
import { listKeyUses } from './grantedKeys.ts';

export interface SocketPair {
  aNodeId: string;
  bNodeId: string;
  distanceM: number;
  aligned: boolean;
}

export interface PlayabilityReport {
  ok: boolean;
  hasSpawn: boolean;
  hasExit: boolean;
  reachableExit: boolean;
  blockCount: number;
  triggerCount: number;
  actionCount: number;
  encounterCount: number;
  lootCount: number;
  beatCount: number;
  waypointCount: number;
  scriptRuleCount: number;
  socketPairs: SocketPair[];
  unalignedSockets: Array<{ nodeId: string; edge: EdgeAxis; slot: 0 | 1 }>;
  openPortals?: number;
  spatialWarnings?: string[];
  issues: string[];
}

function hasNode(doc: AstrolabeDocument, id: string): boolean {
  return Object.hasOwn(doc.nodes, id);
}

function topRegionOf(doc: AstrolabeDocument, node: DocNode): string {
  let cur: DocNode | undefined = node;
  const seen = new Set<string>([node.id]);
  while (cur && cur.parentId && !seen.has(cur.parentId)) {
    seen.add(cur.parentId);
    const p: DocNode | undefined = hasNode(doc, cur.parentId) ? doc.nodes[cur.parentId] : undefined;
    if (!p) break;
    cur = p;
  }
  return cur?.id ?? node.id;
}

export interface PlayabilityOptions {
  /** Key ids granted by other stages of the project. */
  externalKeyIds?: ReadonlySet<string>;
}

export function validatePlayability(doc: AstrolabeDocument, opts: PlayabilityOptions = {}): PlayabilityReport {
  const all = listAllNodes(doc);
  const spawns = all.filter((n) => n.kind === 'spawn' || n.components.some((c) => c.kind === 'spawn'));
  const exits = all.filter((n) => n.kind === 'exit' || n.components.some((c) => c.kind === 'exit'));
  const triggers = all.filter((n) => n.components.some((c) => c.kind === 'trigger'));
  const gridRoots = doc.rootOrder.filter((id) => {
    const n = hasNode(doc, id) ? doc.nodes[id] : undefined;
    return n && (n.kind === 'block' || n.kind === 'room' || n.components.some((c) => c.kind === 'gridCell' || c.kind === 'prim'));
  });

  const adjacency = new Map<string, Set<string>>();
  for (const id of doc.rootOrder) adjacency.set(id, new Set());

  const cells = doc.rootOrder
    .map((id) => ({ id, gc: doc.nodes[id]?.components.find((c) => c.kind === 'gridCell') }))
    .filter((x) => x.gc?.kind === 'gridCell');

  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i]!.gc!;
      const b = cells[j]!.gc!;
      if (a.kind === 'gridCell' && b.kind === 'gridCell') {
        const manhattan = Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
        if (manhattan <= 1) {
          adjacency.get(cells[i]!.id)?.add(cells[j]!.id);
          adjacency.get(cells[j]!.id)?.add(cells[i]!.id);
        }
      }
    }
  }

  const linkRegions = (a: string, b: string): void => {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  };
  for (const [aId, bId] of listPairedArchNodes(doc)) {
    linkRegions(topRegionOf(doc, doc.nodes[aId]!), topRegionOf(doc, doc.nodes[bId]!));
  }
  // A marker placed inside a modular piece belongs to that piece's region as well as its own root.
  const markerRegions = (markers: readonly DocNode[]): Set<string> => {
    const out = new Set<string>();
    for (const m of markers) {
      out.add(topRegionOf(doc, m));
      const pieceId = findModularPieceAt(doc, m.t);
      if (pieceId) out.add(topRegionOf(doc, doc.nodes[pieceId]!));
    }
    return out;
  };

  const socketNodes: Array<{ node: DocNode; socket: DoorSocketComponent }> = [];
  for (const n of all) {
    for (const c of n.components) {
      if (c.kind === 'doorSocket') socketNodes.push({ node: n, socket: c });
    }
  }

  const socketEnds = socketNodes.map(({ node, socket }) => {
    const roomNodeId = topRegionOf(doc, node);
    return { edge: socket.edge, slot: socket.slot, pos: node.t, cell: gridCellOfNode(doc.nodes[roomNodeId]), roomNodeId };
  });
  const socketPairs: SocketPair[] = [];
  const alignedSet = new Set<number>();
  for (const { i, j, distanceM, aligned } of pairDoorways(socketEnds)) {
    socketPairs.push({ aNodeId: socketNodes[i]!.node.id, bNodeId: socketNodes[j]!.node.id, distanceM, aligned });
    if (aligned) {
      alignedSet.add(i);
      alignedSet.add(j);
      linkRegions(socketEnds[i]!.roomNodeId, socketEnds[j]!.roomNodeId);
    }
  }
  const unalignedSockets: Array<{ nodeId: string; edge: EdgeAxis; slot: 0 | 1 }> = [];
  for (let i = 0; i < socketNodes.length; i++) {
    if (!alignedSet.has(i)) {
      const a = socketNodes[i]!;
      unalignedSockets.push({ nodeId: a.node.id, edge: a.socket.edge, slot: a.socket.slot });
    }
  }

  let reachableExit = false;
  if (spawns.length > 0 && exits.length > 0) {
    const startRegions = markerRegions(spawns);
    const exitRegions = markerRegions(exits);
    const visited = new Set<string>(startRegions);
    const queue = [...startRegions];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (exitRegions.has(cur)) {
        reachableExit = true;
        break;
      }
      for (const next of adjacency.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  }

  const issues: string[] = [];
  if (spawns.length === 0) issues.push('Missing player start marker (199.10 spawn).');
  if (exits.length === 0) issues.push('Missing dungeon exit marker (199.8 exit).');
  if (spawns.length > 0 && exits.length > 0 && !reachableExit) {
    issues.push('No connected block or doorway path links spawn to exit.');
  }
  if (unalignedSockets.length > 0) {
    issues.push(`${unalignedSockets.length} doorway socket(s) are unpaired or out of alignment.`);
  }

  let actionCount = 0;
  let encounterCount = 0;
  let lootCount = 0;
  let beatCount = 0;
  let waypointCount = 0;
  let scriptRuleCount = 0;
  const actionEdges = new Map<string, string[]>();
  const seenBeatOrders = new Set<number>();
  const dungeonOnly = doc.authoringMode === 'dungeonOnly';

  for (const n of all) {
    const prim = n.components.find((c) => c.kind === 'prim');
    if (prim && prim.kind === 'prim' && prim.shape === 'archway' && prim.size[1] < 2.2) {
      issues.push(`Doorway '${n.name}' height (${prim.size[1]}m) is below 2.2m player clearance.`);
    }
    for (const c of n.components) {
      if (c.kind === 'trigger' && c.action.targetNodeId && !hasNode(doc, c.action.targetNodeId)) {
        issues.push(`Trigger '${n.name}' targets missing node '${c.action.targetNodeId}'.`);
      } else if (c.kind === 'actionLink') {
        actionCount++;
        if (c.duration < 0 || ((c.actionFlag === 0x01 || c.actionFlag === 0x08) && c.duration <= 0)) {
          issues.push(`Action '${c.label ?? n.name}' has non-positive duration ${c.duration}.`);
        }
        if ((c.lockLevel ?? 0) < 0 || !Number.isFinite(c.magnitude)) {
          issues.push(`Action '${c.label ?? n.name}' has negative lockLevel or non-finite magnitude.`);
        }
        if (c.targetNodeId) {
          if (!hasNode(doc, c.targetNodeId)) {
            issues.push(`Action '${c.label ?? n.name}' targets missing node '${c.targetNodeId}'.`);
          } else if (c.targetNodeId === n.id) {
            issues.push(`Action '${c.label ?? n.name}' is self-targeting (${n.id}).`);
          } else {
            const list = actionEdges.get(n.id) ?? [];
            list.push(c.targetNodeId);
            actionEdges.set(n.id, list);
          }
        }
      } else if (c.kind === 'encounter') {
        encounterCount++;
        if (!Number.isFinite(c.count) || c.count < 1 || !Number.isFinite(c.levelTier) || c.levelTier < 1) {
          issues.push(`Encounter '${c.enemyName}' has invalid count (${c.count}) or levelTier (${c.levelTier}).`);
        }
        if (c.hp !== undefined && (!Number.isFinite(c.hp) || c.hp < 1)) {
          issues.push(`Encounter '${c.displayName ?? c.enemyName}' has invalid HP (${c.hp}).`);
        }
        if (
          c.damageMin !== undefined &&
          c.damageMax !== undefined &&
          c.damageMax < c.damageMin
        ) {
          issues.push(`Encounter '${c.displayName ?? c.enemyName}' has damageMax < damageMin.`);
        }
        if (c.patrolPathId) {
          const pathNode = hasNode(doc, c.patrolPathId) ? doc.nodes[c.patrolPathId] : undefined;
          if (!pathNode || !pathNode.components.some((pc) => pc.kind === 'waypointPath')) {
            issues.push(`Encounter '${c.displayName ?? c.enemyName}' references missing waypointPath '${c.patrolPathId}'.`);
          }
        }
      } else if (c.kind === 'loot') {
        lootCount++;
        if (c.keyId && c.grantsKeyId && c.keyId === c.grantsKeyId) {
          issues.push(`Loot '${c.containerName}' requires its own key '${c.keyId}' (self-softlock).`);
        }
      } else if (c.kind === 'scenarioBeat') {
        if (!dungeonOnly) {
          beatCount++;
          if (seenBeatOrders.has(c.order)) {
            issues.push(`Duplicate scenario beat order ${c.order} on '${c.title}'.`);
          }
          seenBeatOrders.add(c.order);
          if (c.targetNodeId && !hasNode(doc, c.targetNodeId)) {
            issues.push(`Scenario beat '${c.title}' targets missing node '${c.targetNodeId}'.`);
          }
        }
      } else if (c.kind === 'waypointPath') {
        waypointCount++;
        if (!Array.isArray(c.points) || c.points.length < 2) {
          issues.push(`Waypoint path '${n.name}' requires at least 2 points.`);
        } else if (c.points.some((pt) => !Array.isArray(pt) || pt.length !== 3 || pt.some((v) => !Number.isFinite(v)))) {
          issues.push(`Waypoint path '${n.name}' contains non-finite coordinates.`);
        }
        if (!Number.isFinite(c.speed) || c.speed <= 0) {
          issues.push(`Waypoint path '${n.name}' has non-positive speed.`);
        }
      } else if (c.kind === 'scriptRule') {
        scriptRuleCount++;
        if (c.sourceNodeId && !hasNode(doc, c.sourceNodeId)) {
          issues.push(`Script rule '${n.name}' references missing source node '${c.sourceNodeId}'.`);
        }
        if (!Array.isArray(c.actions) || c.actions.length === 0) {
          issues.push(`Script rule '${n.name}' has no actions.`);
        } else {
          for (const act of c.actions) {
            if (act.targetNodeId && !hasNode(doc, act.targetNodeId)) {
              issues.push(`Script rule '${n.name}' targets missing node '${act.targetNodeId}'.`);
            }
          }
        }
      }
    }
  }

  // Detect cyclic actionLink graphs via 3-color DFS
  const color = new Map<string, 1 | 2>();
  const dfsCycle = (u: string): boolean => {
    color.set(u, 1);
    for (const v of actionEdges.get(u) ?? []) {
      const c = color.get(v);
      if (c === 1) return true;
      if (!c && dfsCycle(v)) return true;
    }
    color.set(u, 2);
    return false;
  };
  for (const startId of actionEdges.keys()) {
    if (!color.get(startId) && dfsCycle(startId)) {
      issues.push('Cyclic actionLink chain detected.');
      break;
    }
  }

  // Compute legally obtainable keys via fixpoint propagation
  const keyUses = listKeyUses(doc);
  const obtainable = new Set<string>(opts.externalKeyIds);
  let changed = true;
  while (changed) {
    changed = false;
    for (const source of keyUses.producers) {
      if ((!source.gateKeyId || obtainable.has(source.gateKeyId)) && !obtainable.has(source.keyId)) {
        obtainable.add(source.keyId);
        changed = true;
      }
    }
  }
  const missing = keyUses.consumers
    .filter((use) => !obtainable.has(use.keyId) && !(dungeonOnly && use.fromBeat))
    .map((use) => `Required key '${use.keyId}' on '${use.who}' cannot be legally obtained.`);
  issues.push(...new Set(missing));

  const spatialConn = validateSpatialConnectivity(doc);

  return {
    ok: issues.length === 0,
    hasSpawn: spawns.length > 0,
    hasExit: exits.length > 0,
    reachableExit,
    blockCount: gridRoots.length,
    triggerCount: triggers.length,
    actionCount,
    encounterCount,
    lootCount,
    beatCount,
    waypointCount,
    scriptRuleCount,
    socketPairs,
    unalignedSockets,
    openPortals: spatialConn.openPortals.length,
    spatialWarnings: spatialConn.warnings,
    issues,
  };
}
