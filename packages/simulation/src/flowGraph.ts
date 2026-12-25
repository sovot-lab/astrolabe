import type {
  AstrolabeDocument,
  DocNode,
  HistoryOrigin,
  ProjectStore,
  ScriptRuleAction,
  ScriptRuleComponent,
  TriggerComponent,
} from '@astrolabe/core';
import { listKeyUses } from './grantedKeys.ts';

export type FlowNodeKind =
  | 'trigger'
  | 'actionLink'
  | 'scriptRule'
  | 'encounter'
  | 'loot'
  | 'scenarioBeat'
  | 'npc'
  | 'waypointPath'
  | 'portalLink'
  | 'sound'
  | 'target';

export type FlowEdgeKind =
  | 'actionLink'
  | 'triggerTarget'
  | 'scriptSource'
  | 'scriptAction'
  | 'keyFlow'
  | 'patrolRoute'
  | 'portalTarget'
  | 'beatTarget';

export type FlowDiagnosticCode =
  | 'UNWIRED_TRIGGER'
  | 'BROKEN_TARGET_REF'
  | 'UNREACHABLE_KEY'
  | 'ORPHAN_SCRIPT'
  | 'DEAD_END_PORTAL'
  | 'UNUSED_WAYPOINT';

export type WireConnectionKind =
  | 'actionLink'
  | 'trigger'
  | 'scriptSource'
  | 'scriptAction'
  | 'patrol'
  | 'npcRoute'
  | 'beatTarget';

export interface FlowGraphNode {
  id: string;
  label: string;
  kind: FlowNodeKind;
  layer: number;
  x: number;
  y: number;
  detail?: string;
  hasWarning?: boolean;
}

export interface FlowGraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  kind: FlowEdgeKind;
  label?: string;
  broken?: boolean;
  delaySec?: number;
}

export interface FlowGraphDiagnostic {
  code: FlowDiagnosticCode;
  severity: 'error' | 'warn';
  nodeId: string;
  message: string;
}

export interface FlowGraphReport {
  nodes: FlowGraphNode[];
  edges: FlowGraphEdge[];
  diagnostics: FlowGraphDiagnostic[];
  summary: {
    nodeCount: number;
    edgeCount: number;
    warningCount: number;
    errorCount: number;
  };
}

/** Optional project context for buildFlowGraph. */
export interface FlowGraphOptions {
  /** Project stages. When supplied, portal `targetStageId` values are validated against these ids. */
  stages?: ReadonlyArray<{ id: string; name?: string }>;
  /** Key ids granted by other stages; consumers of these keys are not reported as unreachable. */
  externalKeyIds?: ReadonlySet<string>;
}

const LAYER_X_STEP = 300;
const LAYER_Y_STEP = 110;
const LAYOUT_PAD = 40;
const ORDER_SWEEPS = 4;

const KIND_PRIORITY: readonly FlowNodeKind[] = [
  'scriptRule',
  'trigger',
  'actionLink',
  'encounter',
  'loot',
  'npc',
  'portalLink',
  'scenarioBeat',
  'waypointPath',
  'sound',
];

function layerForKind(kind: FlowNodeKind): number {
  switch (kind) {
    case 'trigger':
    case 'actionLink':
      return 0;
    case 'scriptRule':
      return 1;
    case 'encounter':
    case 'loot':
    case 'npc':
    case 'waypointPath':
    case 'sound':
      return 2;
    case 'scenarioBeat':
    case 'portalLink':
    case 'target':
      return 3;
  }
}

function formatDelaySec(sec: number): string {
  return `${Number(sec.toFixed(2))}s`;
}

function classifyNode(node: DocNode): { kind: FlowNodeKind; detail?: string } | null {
  const found = new Map<FlowNodeKind, string | undefined>();
  for (const comp of node.components) {
    switch (comp.kind) {
      case 'trigger':
        found.set('trigger', comp.action.kind);
        break;
      case 'actionLink':
        found.set('actionLink', comp.label ?? `axis:${comp.axis}`);
        break;
      case 'scriptRule': {
        const hasDelay = typeof comp.delaySec === 'number' && Number.isFinite(comp.delaySec) && comp.delaySec > 0;
        const delayTxt = hasDelay ? (comp.triggerEvent === 'onTimer' ? ` · ${formatDelaySec(comp.delaySec!)}` : ` · +${formatDelaySec(comp.delaySec!)}`) : '';
        found.set('scriptRule', `${comp.triggerEvent}${delayTxt}`);
        break;
      }
      case 'encounter':
        found.set('encounter', comp.displayName ?? comp.enemyName);
        break;
      case 'loot':
        found.set('loot', comp.grantsKeyId ? `grants:${comp.grantsKeyId}` : comp.lootTable);
        break;
      case 'scenarioBeat':
        found.set('scenarioBeat', `#${comp.order} ${comp.beatKind}`);
        break;
      case 'flat':
        if (comp.npcProfile) found.set('npc', comp.npcProfile.name);
        break;
      case 'waypointPath':
        found.set('waypointPath', `${comp.points.length} pts`);
        break;
      case 'portalLink':
        found.set('portalLink', comp.targetStageId || comp.portalKind);
        break;
      case 'ambientSound':
        found.set('sound', comp.soundName ?? `sfx:${comp.soundIndex}`);
        break;
      default:
        break;
    }
  }
  for (const kind of KIND_PRIORITY) {
    if (found.has(kind)) {
      return { kind, detail: found.get(kind) };
    }
  }
  return null;
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Assigns causal left-to-right layers and in-layer order. Every edge points from a lower layer to a
 * higher one, except edges dropped to break cycles. Connected nodes take their longest-path depth;
 * unconnected nodes keep their kind column and sort below the connected chains so they never sit
 * between linked cards.
 */
function layoutCausalLayers(nodeMap: Map<string, FlowGraphNode>, edges: readonly FlowGraphEdge[]): FlowGraphNode[] {
  const ids = [...nodeMap.keys()].sort((a, b) => a.localeCompare(b));
  const succ = new Map<string, string[]>(ids.map((id) => [id, []]));
  const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  const connected = new Set<string>();
  for (const e of edges) {
    if (e.sourceId === e.targetId || !nodeMap.has(e.sourceId) || !nodeMap.has(e.targetId)) continue;
    const list = succ.get(e.sourceId)!;
    if (list.includes(e.targetId)) continue;
    list.push(e.targetId);
    indeg.set(e.targetId, indeg.get(e.targetId)! + 1);
    connected.add(e.sourceId);
    connected.add(e.targetId);
  }
  for (const list of succ.values()) list.sort((a, b) => a.localeCompare(b));

  // Break cycles with a DFS that starts from natural sources, keeping only tree, forward, and cross edges.
  const dagSucc = new Map<string, string[]>(ids.map((id) => [id, []]));
  const state = new Map<string, 1 | 2>();
  const visit = (id: string): void => {
    state.set(id, 1);
    for (const t of succ.get(id)!) {
      if (state.get(t) === 1) continue;
      dagSucc.get(id)!.push(t);
      if (!state.has(t)) visit(t);
    }
    state.set(id, 2);
  };
  for (const id of ids) if (indeg.get(id) === 0 && !state.has(id)) visit(id);
  for (const id of ids) if (!state.has(id)) visit(id);

  // Longest-path layering over the acyclic edge set (Kahn order keeps it deterministic).
  const dagPred = new Map<string, string[]>(ids.map((id) => [id, []]));
  const remaining = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const [src, list] of dagSucc) {
    for (const t of list) {
      dagPred.get(t)!.push(src);
      remaining.set(t, remaining.get(t)! + 1);
    }
  }
  const depth = new Map<string, number>(ids.map((id) => [id, 0]));
  const queue = ids.filter((id) => remaining.get(id) === 0);
  for (let qi = 0; qi < queue.length; qi++) {
    const id = queue[qi]!;
    for (const t of dagSucc.get(id)!) {
      depth.set(t, Math.max(depth.get(t)!, depth.get(id)! + 1));
      remaining.set(t, remaining.get(t)! - 1);
      if (remaining.get(t) === 0) queue.push(t);
    }
  }

  let maxLayer = 0;
  for (const id of connected) maxLayer = Math.max(maxLayer, depth.get(id)!);
  for (const id of ids) {
    const node = nodeMap.get(id)!;
    node.layer = connected.has(id) ? depth.get(id)! : Math.min(layerForKind(node.kind), Math.max(maxLayer, 3));
    maxLayer = Math.max(maxLayer, node.layer);
  }

  const layers: string[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const id of ids) layers[nodeMap.get(id)!.layer]!.push(id);
  const index = new Map<string, number>();
  const reindex = (): void => {
    for (const col of layers) col.forEach((id, i) => index.set(id, i));
  };
  reindex();

  // Barycenter sweeps reduce crossings among connected nodes; unconnected nodes stay at the bottom.
  const orderBy = (col: string[], neighbors: Map<string, string[]>): void => {
    const key = new Map<string, number>();
    for (const id of col) {
      const ns = neighbors.get(id)!;
      key.set(id, ns.length > 0 ? ns.reduce((sum, n) => sum + index.get(n)!, 0) / ns.length : index.get(id)!);
    }
    col.sort((a, b) => {
      const ca = connected.has(a) ? 0 : 1;
      const cb = connected.has(b) ? 0 : 1;
      return ca - cb || key.get(a)! - key.get(b)! || index.get(a)! - index.get(b)! || a.localeCompare(b);
    });
    col.forEach((id, i) => index.set(id, i));
  };
  for (const col of layers) orderBy(col, new Map(col.map((id) => [id, []])));
  for (let sweep = 0; sweep < ORDER_SWEEPS; sweep++) {
    if (sweep % 2 === 0) for (let l = 1; l < layers.length; l++) orderBy(layers[l]!, dagPred);
    else for (let l = layers.length - 2; l >= 0; l--) orderBy(layers[l]!, dagSucc);
  }

  const out: FlowGraphNode[] = [];
  layers.forEach((col, layer) => {
    col.forEach((id, i) => {
      const n = nodeMap.get(id)!;
      n.x = LAYOUT_PAD + layer * LAYER_X_STEP;
      n.y = LAYOUT_PAD + i * LAYER_Y_STEP;
      out.push(n);
    });
  });
  return out;
}

/** Builds a deterministic causal flow graph of triggers, scripts, encounters, loot, keys, patrols, beats, and portals. */
export function buildFlowGraph(doc: AstrolabeDocument, opts: FlowGraphOptions = {}): FlowGraphReport {
  const stageNames = opts.stages ? new Map(opts.stages.map((s) => [s.id, s.name])) : null;
  const nodeMap = new Map<string, FlowGraphNode>();
  const edges: FlowGraphEdge[] = [];
  const diagnostics: FlowGraphDiagnostic[] = [];
  const warningNodeIds = new Set<string>();

  const keyProducers = new Map<string, Set<string>>();
  const keyConsumers = new Map<string, Set<string>>();
  const referencedWaypoints = new Set<string>();
  const waypointNodes: DocNode[] = [];
  const edgeKeys = new Set<string>();

  const addDiag = (diag: FlowGraphDiagnostic): void => {
    diagnostics.push(diag);
    warningNodeIds.add(diag.nodeId);
  };

  const ensureTargetNode = (targetId: string, syntheticLabel?: string, syntheticDetail?: string): void => {
    if (nodeMap.has(targetId)) return;
    const existing = doc.nodes[targetId];
    if (existing) {
      nodeMap.set(targetId, {
        id: targetId,
        label: existing.name || targetId,
        kind: 'target',
        layer: 3,
        x: 0,
        y: 0,
        detail: existing.kind,
      });
    } else {
      nodeMap.set(targetId, {
        id: targetId,
        label: syntheticLabel ?? targetId,
        kind: 'target',
        layer: 3,
        x: 0,
        y: 0,
        detail: syntheticDetail ?? 'Missing node',
        hasWarning: syntheticLabel === undefined ? true : undefined,
      });
    }
  };

  const addEdge = (
    sourceId: string,
    targetId: string,
    kind: FlowEdgeKind,
    label?: string,
    broken?: boolean,
    delaySec?: number,
  ): void => {
    const key = `${kind}|${sourceId}|${targetId}|${label ?? ''}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      id: `edge-${edges.length + 1}`,
      sourceId,
      targetId,
      kind,
      ...(label ? { label } : {}),
      ...(broken ? { broken: true } : {}),
      ...(typeof delaySec === 'number' && delaySec > 0 ? { delaySec } : {}),
    });
  };

  const recordKeyUse = (uses: Map<string, Set<string>>, keyId: string, nodeId: string): void => {
    let set = uses.get(keyId);
    if (!set) {
      set = new Set();
      uses.set(keyId, set);
    }
    set.add(nodeId);
  };
  const keyUses = listKeyUses(doc);
  for (const use of keyUses.producers) recordKeyUse(keyProducers, use.keyId, use.nodeId);
  for (const use of keyUses.consumers) recordKeyUse(keyConsumers, use.keyId, use.nodeId);

  const docNodes = Object.values(doc.nodes).sort((a, b) => a.id.localeCompare(b.id));

  // First pass: register all interactive/scenario nodes.
  for (const node of docNodes) {
    const cls = classifyNode(node);
    if (!cls) continue;
    nodeMap.set(node.id, {
      id: node.id,
      label: node.name || node.id,
      kind: cls.kind,
      layer: layerForKind(cls.kind),
      x: 0,
      y: 0,
      ...(cls.detail ? { detail: cls.detail } : {}),
    });
    if (node.components.some((c) => c.kind === 'waypointPath')) {
      waypointNodes.push(node);
    }
  }

  // Second pass: emit edges, collect key producers/consumers, and detect node-local diagnostics.
  for (const node of docNodes) {
    for (const comp of node.components) {
      switch (comp.kind) {
        case 'actionLink': {
          const tgt = nonEmpty(comp.targetNodeId);
          if (tgt) {
            const missing = !Object.hasOwn(doc.nodes, tgt);
            ensureTargetNode(tgt);
            addEdge(node.id, tgt, 'actionLink', comp.label, missing);
            if (missing) {
              addDiag({
                code: 'BROKEN_TARGET_REF',
                severity: 'error',
                nodeId: node.id,
                message: `ActionLink on '${node.name}' targets missing node '${tgt}'.`,
              });
            }
          }
          break;
        }
        case 'trigger': {
          const kind = comp.action.kind;
          const tgt = nonEmpty(comp.action.targetNodeId);
          const msg = nonEmpty(comp.action.message);
          if ((kind === 'door' || kind === 'portal') && !tgt) {
            addDiag({
              code: 'UNWIRED_TRIGGER',
              severity: 'warn',
              nodeId: node.id,
              message: `Trigger '${node.name}' (${kind}) has no targetNodeId.`,
            });
          } else if (kind === 'message' && !msg) {
            addDiag({
              code: 'UNWIRED_TRIGGER',
              severity: 'warn',
              nodeId: node.id,
              message: `Message trigger '${node.name}' has an empty message.`,
            });
          }
          if (tgt) {
            const missing = !Object.hasOwn(doc.nodes, tgt);
            ensureTargetNode(tgt);
            addEdge(node.id, tgt, 'triggerTarget', kind, missing);
            if (missing) {
              addDiag({
                code: 'BROKEN_TARGET_REF',
                severity: 'error',
                nodeId: node.id,
                message: `Trigger '${node.name}' targets missing node '${tgt}'.`,
              });
            }
          }
          break;
        }
        case 'scriptRule': {
          const src = nonEmpty(comp.sourceNodeId);
          // A rule without a source matches any source, so only a rule that does nothing is an orphan.
          if (comp.actions.length === 0) {
            addDiag({
              code: 'ORPHAN_SCRIPT',
              severity: 'warn',
              nodeId: node.id,
              message: `Script rule '${node.name}' has ${src ? '' : 'no sourceNodeId and '}no actions.`,
            });
          }
          if (src) {
            const missing = !Object.hasOwn(doc.nodes, src);
            ensureTargetNode(src);
            addEdge(src, node.id, 'scriptSource', comp.triggerEvent, missing);
            if (missing) {
              addDiag({
                code: 'BROKEN_TARGET_REF',
                severity: 'error',
                nodeId: node.id,
                message: `Script rule '${node.name}' references missing source node '${src}'.`,
              });
            }
          }
          for (const action of comp.actions) {
            const tgt = nonEmpty(action.targetNodeId);
            if (tgt) {
              const missing = !Object.hasOwn(doc.nodes, tgt);
              ensureTargetNode(tgt);
              const baseLabel = action.value ? `${action.type}:${action.value}` : action.type;
              const ruleDelay = typeof comp.delaySec === 'number' && Number.isFinite(comp.delaySec) && comp.delaySec > 0
                ? comp.delaySec
                : undefined;
              const label = ruleDelay !== undefined ? `${baseLabel} (+${formatDelaySec(ruleDelay)})` : baseLabel;
              addEdge(node.id, tgt, 'scriptAction', label, missing, ruleDelay);
              if (missing) {
                addDiag({
                  code: 'BROKEN_TARGET_REF',
                  severity: 'error',
                  nodeId: node.id,
                  message: `Script rule '${node.name}' action '${action.type}' targets missing node '${tgt}'.`,
                });
              }
            }
          }
          break;
        }
        case 'encounter': {
          const pathId = nonEmpty(comp.patrolPathId);
          if (pathId) {
            referencedWaypoints.add(pathId);
            const missing = !Object.hasOwn(doc.nodes, pathId);
            ensureTargetNode(pathId);
            addEdge(node.id, pathId, 'patrolRoute', 'patrol', missing);
            if (missing) {
              addDiag({
                code: 'BROKEN_TARGET_REF',
                severity: 'error',
                nodeId: node.id,
                message: `Encounter '${node.name}' references missing patrol path '${pathId}'.`,
              });
            }
          }
          break;
        }
        case 'scenarioBeat': {
          const tgt = nonEmpty(comp.targetNodeId);
          if (tgt) {
            const missing = !Object.hasOwn(doc.nodes, tgt);
            ensureTargetNode(tgt);
            addEdge(node.id, tgt, 'beatTarget', comp.beatKind, missing);
            if (missing) {
              addDiag({
                code: 'BROKEN_TARGET_REF',
                severity: 'error',
                nodeId: node.id,
                message: `Scenario beat '${node.name}' targets missing node '${tgt}'.`,
              });
            }
          }
          break;
        }
        case 'flat': {
          const routeId = nonEmpty(comp.npcProfile?.routeNodeId);
          if (routeId) {
            referencedWaypoints.add(routeId);
            const missing = !Object.hasOwn(doc.nodes, routeId);
            ensureTargetNode(routeId);
            addEdge(node.id, routeId, 'patrolRoute', 'route', missing);
            if (missing) {
              addDiag({
                code: 'BROKEN_TARGET_REF',
                severity: 'error',
                nodeId: node.id,
                message: `NPC '${comp.npcProfile!.name}' references missing route node '${routeId}'.`,
              });
            }
          }
          break;
        }
        case 'portalLink': {
          const targetStage = nonEmpty(comp.targetStageId);
          if (!targetStage) {
            addDiag({
              code: 'DEAD_END_PORTAL',
              severity: 'warn',
              nodeId: node.id,
              message: `Portal '${node.name}' is missing targetStageId.`,
            });
          } else {
            const stageTargetNodeId = `stage:${targetStage}`;
            const missingStage = stageNames !== null && !stageNames.has(targetStage);
            ensureTargetNode(
              stageTargetNodeId,
              nonEmpty(stageNames?.get(targetStage)) ?? targetStage,
              missingStage
                ? 'Missing stage'
                : comp.targetSpawnTag ? `Stage spawn: ${comp.targetSpawnTag}` : `Stage (${comp.portalKind})`,
            );
            addEdge(node.id, stageTargetNodeId, 'portalTarget', comp.targetSpawnTag ?? comp.portalKind, missingStage);
            if (missingStage) {
              warningNodeIds.add(stageTargetNodeId);
              addDiag({
                code: 'DEAD_END_PORTAL',
                severity: 'error',
                nodeId: node.id,
                message: `Portal '${node.name}' targets missing stage '${targetStage}'.`,
              });
            }
          }
          break;
        }
        default:
          break;
      }
    }
  }

  // Emit keyFlow edges and detect UNREACHABLE_KEY diagnostics.
  const sortedConsumedKeys = [...keyConsumers.keys()].sort((a, b) => a.localeCompare(b));
  for (const keyId of sortedConsumedKeys) {
    const consumers = [...keyConsumers.get(keyId)!].sort((a, b) => a.localeCompare(b));
    const producers = keyProducers.get(keyId);
    if (!producers || producers.size === 0) {
      if (opts.externalKeyIds?.has(keyId)) continue;
      for (const consumerId of consumers) {
        addDiag({
          code: 'UNREACHABLE_KEY',
          severity: 'error',
          nodeId: consumerId,
          message: `Key '${keyId}' is required by '${doc.nodes[consumerId]?.name ?? consumerId}' but has no producer.`,
        });
      }
      continue;
    }
    const sortedProducers = [...producers].sort((a, b) => a.localeCompare(b));
    for (const producerId of sortedProducers) {
      for (const consumerId of consumers) {
        addEdge(producerId, consumerId, 'keyFlow', keyId, false);
      }
    }
  }

  // Detect UNUSED_WAYPOINT diagnostics.
  for (const wpNode of waypointNodes) {
    if (!referencedWaypoints.has(wpNode.id)) {
      addDiag({
        code: 'UNUSED_WAYPOINT',
        severity: 'warn',
        nodeId: wpNode.id,
        message: `Waypoint path '${wpNode.name}' is not referenced by any encounter or NPC.`,
      });
    }
  }

  // Mark warnings and compute deterministic causal column coordinates.
  for (const gNode of nodeMap.values()) {
    if (warningNodeIds.has(gNode.id)) gNode.hasWarning = true;
  }
  const nodes = layoutCausalLayers(nodeMap, edges);

  let warningCount = 0;
  let errorCount = 0;
  for (const d of diagnostics) {
    if (d.severity === 'error') errorCount++;
    else warningCount++;
  }

  return {
    nodes,
    edges,
    diagnostics,
    summary: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      warningCount,
      errorCount,
    },
  };
}

/** Undoably wires a flow connection between two nodes on the active stage. */
export function wireFlowConnection(
  store: ProjectStore,
  opts: {
    sourceNodeId: string;
    targetNodeId: string;
    wireKind: WireConnectionKind;
    actionType?: ScriptRuleAction['type'];
    value?: string;
    origin?: HistoryOrigin;
  },
): { ok: boolean; error?: string } {
  const doc = store.activeDoc;
  const sourceNode = doc.nodes[opts.sourceNodeId];
  const targetNode = doc.nodes[opts.targetNodeId];
  if (!sourceNode) return { ok: false, error: `Source node '${opts.sourceNodeId}' not found.` };
  if (!targetNode) return { ok: false, error: `Target node '${opts.targetNodeId}' not found.` };
  if (sourceNode === targetNode) return { ok: false, error: `'${sourceNode.name}' cannot be wired to itself.` };

  const editOpts = opts.origin ? { origin: opts.origin } : undefined;

  switch (opts.wireKind) {
    case 'actionLink': {
      const next = structuredClone(sourceNode.components);
      const idx = next.findIndex((c) => c.kind === 'actionLink');
      if (idx >= 0) {
        const cur = next[idx]!;
        if (cur.kind === 'actionLink') next[idx] = { ...cur, targetNodeId: opts.targetNodeId };
      } else {
        next.push({
          kind: 'actionLink',
          triggerFlag: 1,
          actionFlag: 1,
          axis: 1,
          duration: 10,
          magnitude: 40,
          targetNodeId: opts.targetNodeId,
        });
      }
      store.updateNode(sourceNode.id, { components: next }, `Wire actionLink ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
    case 'trigger': {
      const next = structuredClone(sourceNode.components);
      const idx = next.findIndex((c) => c.kind === 'trigger');
      const toPortal = targetNode.components.some((c) => c.kind === 'portalLink');
      if (idx >= 0) {
        const cur = next[idx] as TriggerComponent;
        if (cur.action.kind === 'trap') {
          return { ok: false, error: `Trap trigger '${sourceNode.name}' has no target. Change its action to door or portal first.` };
        }
        const usesTarget = cur.action.kind === 'door' || cur.action.kind === 'portal';
        const kind = usesTarget ? cur.action.kind : toPortal ? 'portal' : 'door';
        next[idx] = { ...cur, action: { ...cur.action, kind, targetNodeId: opts.targetNodeId } };
      } else {
        next.push({
          kind: 'trigger',
          shape: 'box',
          halfExtents: [1, 1, 1],
          radius: 1.5,
          action: { kind: toPortal ? 'portal' : 'door', targetNodeId: opts.targetNodeId },
        });
      }
      store.updateNode(sourceNode.id, { components: next }, `Wire trigger ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
    case 'scriptSource': {
      const next = structuredClone(targetNode.components);
      const idx = next.findIndex((c) => c.kind === 'scriptRule');
      if (idx >= 0) {
        const cur = next[idx] as ScriptRuleComponent;
        next[idx] = { ...cur, sourceNodeId: opts.sourceNodeId };
      } else {
        next.push({
          kind: 'scriptRule',
          triggerEvent: 'onInteract',
          sourceNodeId: opts.sourceNodeId,
          actions: [],
        });
      }
      store.updateNode(targetNode.id, { components: next }, `Wire scriptSource ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
    case 'scriptAction': {
      const next = structuredClone(sourceNode.components);
      const action: ScriptRuleAction = {
        type: opts.actionType ?? 'activate',
        targetNodeId: opts.targetNodeId,
        ...(opts.value !== undefined ? { value: opts.value } : {}),
      };
      const idx = next.findIndex((c) => c.kind === 'scriptRule');
      if (idx >= 0) {
        const cur = next[idx] as ScriptRuleComponent;
        const exists = cur.actions.some(
          (a) => a.type === action.type && a.targetNodeId === action.targetNodeId && a.value === action.value,
        );
        if (!exists) {
          next[idx] = { ...cur, actions: [...cur.actions, action] };
        }
      } else {
        next.push({
          kind: 'scriptRule',
          triggerEvent: 'onInteract',
          actions: [action],
        });
      }
      store.updateNode(sourceNode.id, { components: next }, `Wire scriptAction ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
    case 'patrol': {
      const next = structuredClone(sourceNode.components);
      const idx = next.findIndex((c) => c.kind === 'encounter');
      if (idx < 0) return { ok: false, error: `Source node '${sourceNode.name}' has no encounter component.` };
      const cur = next[idx]!;
      if (cur.kind === 'encounter') next[idx] = { ...cur, patrolPathId: opts.targetNodeId };
      store.updateNode(sourceNode.id, { components: next }, `Wire patrol ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
    case 'npcRoute': {
      const next = structuredClone(sourceNode.components);
      const idx = next.findIndex((c) => c.kind === 'flat');
      if (idx < 0) return { ok: false, error: `Source node '${sourceNode.name}' has no flat NPC component.` };
      const cur = next[idx]!;
      if (cur.kind !== 'flat' || !cur.npcProfile) {
        return { ok: false, error: `Source node '${sourceNode.name}' has no npcProfile.` };
      }
      next[idx] = { ...cur, npcProfile: { ...cur.npcProfile, routeNodeId: opts.targetNodeId } };
      store.updateNode(sourceNode.id, { components: next }, `Wire npcRoute ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
    case 'beatTarget': {
      const next = structuredClone(sourceNode.components);
      const idx = next.findIndex((c) => c.kind === 'scenarioBeat');
      if (idx >= 0) {
        const cur = next[idx]!;
        if (cur.kind === 'scenarioBeat') next[idx] = { ...cur, targetNodeId: opts.targetNodeId };
      } else {
        next.push({
          kind: 'scenarioBeat',
          beatKind: 'objective',
          order: 1,
          title: sourceNode.name,
          text: '',
          targetNodeId: opts.targetNodeId,
        });
      }
      store.updateNode(sourceNode.id, { components: next }, `Wire beatTarget ${sourceNode.name} -> ${targetNode.name}`, editOpts);
      return { ok: true };
    }
  }
}
