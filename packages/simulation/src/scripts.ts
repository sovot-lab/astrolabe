import type {
  AstrolabeDocument,
  DocNode,
  ScriptRuleComponent,
  Vec3,
} from '@astrolabe/core';
import { activateNode, type ActionRuntime } from './actions.ts';
import {
  consumeMatchingItems,
  countMatchingItems,
  createItemsFromSpec,
  describeItemRequirement,
  resolveItemRequirement,
  type SimInventoryItem,
} from './itemMatch.ts';
import type { PendingDelayedScript, SimulationEventRecord } from './types.ts';

export interface ScriptExecutionContext extends ActionRuntime {
  elapsedSec: number;
  collectedKeys: Set<string>;
  triggeredIds: Set<string>;
  spawnedNodeIds: Set<string>;
  onNodeSpawned?: (nodeId: string) => void;
  completeBeat: (doc: AstrolabeDocument, beatId: string) => void;
  /** onTimer rules whose missing-item hint has been shown. */
  hintedTimerRules?: Set<string>;
  scheduleDelayedRule?: (req: Omit<PendingDelayedScript, 'remainingSec'> & { delaySec: number }) => void;
  eventLog: SimulationEventRecord[];
  messages: string[];
  setMessage: (text: string, durationSec?: number) => void;
  /** The player's items; rules with an itemRequirement read it, and grantItem and takeItem change it. */
  inventory?: SimInventoryItem[];
}

function logItem(ctx: ScriptExecutionContext, event: ScriptRuleComponent['triggerEvent'], nodeId: string, value: string): void {
  ctx.eventLog.push({ timeSec: Number(ctx.elapsedSec.toFixed(3)), event, nodeId, value });
}

/**
 * Checks a rule's item requirement against the inventory. A missing item shows a hint and leaves the rule
 * ready to fire later; a match removes the items when consume is on. Returns whether the rule may fire.
 */
function settleItemRequirement(
  doc: AstrolabeDocument,
  ctx: ScriptExecutionContext,
  comp: ScriptRuleComponent,
  event: ScriptRuleComponent['triggerEvent'],
  nodeId: string,
  hintOnceKey?: string,
): boolean {
  const req = comp.itemRequirement;
  if (!req) return true;
  const inventory = ctx.inventory ?? [];
  const label = describeItemRequirement(req);
  const whoId = comp.sourceNodeId ?? nodeId;
  const whoNode = doc.nodes[whoId];
  const npc = whoNode?.components.find((c) => c.kind === 'flat' && c.npcProfile);
  const who = (npc?.kind === 'flat' ? npc.npcProfile?.name : undefined) ?? whoNode?.name ?? whoId;
  const resolved = resolveItemRequirement(req);
  const have = countMatchingItems(inventory, req);
  if (have < resolved.count) {
    // Timer rules re-check every tick, so their hint shows once per rule.
    if (hintOnceKey) {
      if (ctx.hintedTimerRules?.has(hintOnceKey)) return false;
      ctx.hintedTimerRules?.add(hintOnceKey);
    }
    const hint = `${who} wants ${label}. You have ${have} of ${resolved.count} matching item(s).`;
    ctx.setMessage(hint, 5.0);
    ctx.messages.push(hint);
    logItem(ctx, event, nodeId, `item-missing:${label}`);
    return false;
  }
  if (resolved.consume) {
    const res = consumeMatchingItems(inventory, req);
    const names = res.taken.map((t) => `${(t.count ?? 1) > 1 ? `${t.count}x ` : ''}${t.name}`).join(', ');
    const msg = `Handed ${names} to ${who}.`;
    ctx.setMessage(msg, 5.0);
    ctx.messages.push(msg);
    logItem(ctx, event, nodeId, `item-delivered:${res.taken.map((t) => t.uid).join(',')}`);
  } else {
    logItem(ctx, event, nodeId, `item-shown:${label}`);
  }
  return true;
}

function executeScriptRuleActions(
  doc: AstrolabeDocument,
  ctx: ScriptExecutionContext,
  node: DocNode,
  ci: number,
  comp: ScriptRuleComponent,
  event: ScriptRuleComponent['triggerEvent'],
): void {
  for (let ai = 0; ai < comp.actions.length; ai++) {
    const act = comp.actions[ai]!;
    const targetId = act.targetNodeId;
    let itemValue: string | undefined;
    if (act.type === 'message' && act.value) {
      ctx.setMessage(act.value, 5.0);
      ctx.messages.push(act.value);
    } else if (act.type === 'grantKey' && act.value) {
      ctx.collectedKeys.add(act.value);
    } else if (act.type === 'unlock' && targetId) {
      ctx.unlockedNodeIds.add(targetId);
    } else if (act.type === 'spawn' && targetId) {
      ctx.spawnedNodeIds.add(targetId);
      ctx.onNodeSpawned?.(targetId);
    } else if (act.type === 'grantItem' && act.itemSpec) {
      const created = createItemsFromSpec(act.itemSpec, `grant:${node.id}:${ci}:${ai}:${ctx.eventLog.length}`);
      (ctx.inventory ??= []).push(...created);
      itemValue = `granted:${created.map((c) => `${c.count ?? 1}x ${c.name}`).join(',')}`;
    } else if (act.type === 'takeItem' && act.itemSpec) {
      const res = consumeMatchingItems((ctx.inventory ??= []), act.itemSpec);
      itemValue = res.ok ? `taken:${res.taken.map((t) => t.uid).join(',')}` : `take-failed:${res.available}/${res.required}`;
    } else if (act.type === 'completeBeat') {
      const beatRef = targetId || act.value || node.id;
      ctx.completeBeat(doc, beatRef);
    } else if (act.type === 'activate' && targetId) {
      activateNode(doc, ctx, targetId, { pull: true });
    }

    ctx.eventLog.push({
      timeSec: Number(ctx.elapsedSec.toFixed(3)),
      event,
      nodeId: node.id,
      actionType: act.type,
      targetNodeId: targetId,
      value: itemValue ?? act.value,
    });
  }
}

/** Runs a queued non-onTimer ScriptRule once its delaySec countdown finishes. */
export function executeDelayedScriptRule(
  doc: AstrolabeDocument,
  ctx: ScriptExecutionContext,
  pending: PendingDelayedScript,
): boolean {
  const node = doc.nodes[pending.ruleNodeId];
  const comp = node?.components[pending.componentIndex];
  if (!node || !comp || comp.kind !== 'scriptRule') return false;
  executeScriptRuleActions(doc, ctx, node, pending.componentIndex, comp, pending.event);
  return true;
}

/** Evaluates all matching ScriptRuleComponents for a trigger event and runs or queues all 8 action types. */
export function fireScriptRules(
  doc: AstrolabeDocument,
  ctx: ScriptExecutionContext,
  event: ScriptRuleComponent['triggerEvent'],
  sourceNodeId?: string,
  onlyRuleNodeId?: string,
  onlyComponentIndex?: number,
): number {
  let executedRules = 0;
  for (const node of Object.values(doc.nodes)) {
    if (onlyRuleNodeId && node.id !== onlyRuleNodeId) continue;
    for (let ci = 0; ci < node.components.length; ci++) {
      const comp = node.components[ci]!;
      if (comp.kind !== 'scriptRule') continue;
      if (onlyComponentIndex !== undefined && ci !== onlyComponentIndex) continue;
      if (comp.triggerEvent !== event) continue;
      // An onTimer rule fires from its own clock, so its source is not a filter.
      // An item delivery with no source belongs to the rule's own node, not to whatever the player uses.
      const source = comp.sourceNodeId ?? (event === 'onInteract' && comp.itemRequirement ? node.id : undefined);
      if (event !== 'onTimer' && source && source !== sourceNodeId) continue;
      if (comp.conditionKeyId && !ctx.collectedKeys.has(comp.conditionKeyId)) continue;

      const ruleKey = event === 'onTimer' ? `${node.id}:onTimer:${ci}` : `${node.id}:${ci}:${event}:${sourceNodeId ?? ''}`;
      if ((event === 'onEnter' || event === 'onTimer') && ctx.triggeredIds.has(ruleKey)) continue;
      // An item delivery happens once; afterwards the rule stays quiet.
      const itemKey = `${node.id}:item:${ci}`;
      if (comp.itemRequirement && ctx.triggeredIds.has(itemKey)) continue;
      if (!settleItemRequirement(doc, ctx, comp, event, node.id, event === 'onTimer' ? ruleKey : undefined)) continue;
      if (comp.itemRequirement) ctx.triggeredIds.add(itemKey);
      ctx.triggeredIds.add(ruleKey);
      executedRules++;

      if (
        event !== 'onTimer' &&
        typeof comp.delaySec === 'number' &&
        Number.isFinite(comp.delaySec) &&
        comp.delaySec > 0 &&
        ctx.scheduleDelayedRule
      ) {
        ctx.eventLog.push({
          timeSec: Number(ctx.elapsedSec.toFixed(3)),
          event,
          nodeId: node.id,
          value: `delayed:${comp.delaySec}s`,
        });
        ctx.scheduleDelayedRule({
          ruleNodeId: node.id,
          componentIndex: ci,
          event,
          sourceNodeId,
          delaySec: comp.delaySec,
        });
        continue;
      }

      executeScriptRuleActions(doc, ctx, node, ci, comp, event);
    }
  }
  return executedRules;
}
