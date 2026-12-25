import type { ActionLinkComponent, AstrolabeDocument, DocNode, Vec3 } from '@astrolabe/core';
import {
  computeActionDurationSec,
  isMoveActionFlag,
  startActionLinkMotion,
  startKinematicsTrack,
} from './kinematics.ts';
import type { KinematicsTrack } from './types.ts';

/** The lock level a door gets from a 0x10 Lock Door action. */
export const ACTION_DOOR_LOCK_LEVEL = 16;

const LEVER_DEPRESSION: Vec3 = [0, -0.35, 0];

export interface ActionRuntime {
  activatedNodeIds: Set<string>;
  /** Nodes an action has moved or turned, as opposed to searched containers and dipping levers. */
  movedNodeIds?: Set<string>;
  unlockedNodeIds: Set<string>;
  lockedNodeIds?: Set<string>;
  kinematics: Map<string, KinematicsTrack>;
  nodeAnimOffsets: Map<string, Vec3>;
  rotationKinematics?: Map<string, KinematicsTrack>;
  nodeAnimRotations?: Map<string, Vec3>;
  teleportTo?: (node: DocNode, target: DocNode) => void;
}

function actionLinkOf(node: DocNode | undefined): ActionLinkComponent | undefined {
  return node?.components.find((c) => c.kind === 'actionLink') as ActionLinkComponent | undefined;
}

/** True while this node or any node further down its chain is still moving. */
export function isActionChainPlaying(doc: AstrolabeDocument, ctx: ActionRuntime, nodeId: string): boolean {
  const visited = new Set<string>();
  let id: string | undefined = nodeId;
  while (id && !visited.has(id)) {
    if (ctx.kinematics.has(id) || ctx.rotationKinematics?.has(id)) return true;
    visited.add(id);
    id = actionLinkOf(doc.nodes[id])?.targetNodeId;
  }
  return false;
}

function move(ctx: ActionRuntime, nodeId: string, al: ActionLinkComponent | undefined): void {
  ctx.movedNodeIds?.add(nodeId);
  startActionLinkMotion(nodeId, al, ctx.kinematics, ctx.nodeAnimOffsets, ctx.rotationKinematics, ctx.nodeAnimRotations);
}

/** Door flags act on the door's state; only translation, rotation, and open flags move anything. */
function applyEffect(ctx: ActionRuntime, node: DocNode, al: ActionLinkComponent | undefined): void {
  const id = node.id;
  const flag = al?.actionFlag;
  const open = ctx.activatedNodeIds.has(id);
  if (flag === 0x10) {
    const lockLevel = actionLinkOf(node)?.lockLevel ?? 0;
    if (lockLevel > 0 && !ctx.unlockedNodeIds.has(id)) return;
    ctx.unlockedNodeIds.delete(id);
    ctx.lockedNodeIds?.add(id);
  } else if (flag === 0x11) {
    ctx.lockedNodeIds?.delete(id);
    ctx.unlockedNodeIds.add(id);
  } else if (flag === 0x14) {
    if (!open) return;
    ctx.activatedNodeIds.delete(id);
    ctx.lockedNodeIds?.delete(id);
    ctx.unlockedNodeIds.delete(id);
    const duration = computeActionDurationSec(al!);
    if (ctx.nodeAnimOffsets.has(id) || ctx.kinematics.has(id)) {
      startKinematicsTrack(ctx.kinematics, id, [0, 0, 0], duration, ctx.nodeAnimOffsets);
    }
    if (ctx.rotationKinematics && (ctx.nodeAnimRotations?.has(id) || ctx.rotationKinematics.has(id))) {
      startKinematicsTrack(ctx.rotationKinematics, id, [0, 0, 0], duration, ctx.nodeAnimRotations);
    }
  } else if (flag === 0x12) {
    if (open) return;
    ctx.lockedNodeIds?.delete(id);
    ctx.unlockedNodeIds.add(id);
    ctx.activatedNodeIds.add(id);
    move(ctx, id, al);
  } else if (flag === undefined || isMoveActionFlag(flag)) {
    ctx.activatedNodeIds.add(id);
    move(ctx, id, al);
  }
}

/**
 * Runs a node's action and then its chain. A node without its own actionLink takes the settings of the node
 * that drives it. `pull` marks the node a player or script operates, which dips as a lever when it drives another.
 */
export function activateNode(
  doc: AstrolabeDocument,
  ctx: ActionRuntime,
  nodeId: string,
  options: { pull?: boolean; driver?: ActionLinkComponent; visited?: Set<string> } = {},
): void {
  const visited = options.visited ?? new Set<string>();
  const node = doc.nodes[nodeId];
  if (!node || visited.has(nodeId) || isActionChainPlaying(doc, ctx, nodeId)) return;
  visited.add(nodeId);
  const own = actionLinkOf(node);
  const al = own ?? options.driver;
  const next = own?.targetNodeId && own.targetNodeId !== nodeId ? doc.nodes[own.targetNodeId] : undefined;
  if (own?.actionFlag === 0x0e && next) {
    ctx.teleportTo?.(node, next);
    return;
  }
  // The rest of the chain starts first, so a loop back to this node does not see it moving.
  if (next) activateNode(doc, ctx, next.id, { driver: al, visited });
  if (next && options.pull) {
    ctx.activatedNodeIds.add(nodeId);
    startKinematicsTrack(ctx.kinematics, nodeId, LEVER_DEPRESSION, computeActionDurationSec(al!), ctx.nodeAnimOffsets);
  } else {
    applyEffect(ctx, node, al);
  }
}
