import type { ScriptRuleAction, TriggerComponent, Vec3 } from '@astrolabe/core';
import {
  buildFlowGraph,
  grantedKeysInOtherStages,
  parseItemRequirementSpec,
  wireFlowConnection,
  type WireConnectionKind,
} from '@astrolabe/simulation';
import { parseDelaySec } from './componentPatchers.ts';
import type { AuthoringToolHost } from './authoringToolHost.ts';

const VALID_TRIGGER_SHAPES = new Set<TriggerComponent['shape']>(['box', 'sphere']);
const VALID_TRIGGER_ACTIONS = new Set<TriggerComponent['action']['kind']>([
  'door',
  'trap',
  'message',
  'script',
  'portal',
]);
const VALID_WIRE_KINDS = new Set<WireConnectionKind>([
  'actionLink',
  'trigger',
  'scriptSource',
  'scriptAction',
  'patrol',
  'npcRoute',
  'beatTarget',
]);
const VALID_SCRIPT_ACTION_TYPES = new Set<ScriptRuleAction['type']>([
  'unlock',
  'activate',
  'spawn',
  'message',
  'grantKey',
  'completeBeat',
]);

export const WIRING_TOOL_NAMES = new Set<string>([
  'add_trigger',
  'wire_action_chain',
  'add_script_rule',
  'inspect_flow_graph',
  'wire_flow_connection',
]);

/** Executes trigger, action chain, script rule, and flow graph MCP tools. */
export async function runWiringTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'add_trigger': {
        const t = args.t !== undefined
          ? host.requireVec3(args.t, 't')
          : ([32, 0.1, 12] as Vec3);
        const halfExtents = args.halfExtents !== undefined
          ? host.requireVec3(args.halfExtents, 'halfExtents', true)
          : ([1.5, 1.2, 1.5] as Vec3);
        const shapeRaw = args.shape === undefined ? 'box' : String(args.shape);
        if (!VALID_TRIGGER_SHAPES.has(shapeRaw as TriggerComponent['shape'])) {
          throw new Error(`Invalid trigger shape '${shapeRaw}'; expected 'box' or 'sphere'`);
        }
        const shape = shapeRaw as TriggerComponent['shape'];
        let radius = halfExtents[0];
        if (args.radius !== undefined) {
          if (typeof args.radius !== 'number' || !Number.isFinite(args.radius) || args.radius <= 0) {
            throw new Error(`Invalid trigger radius '${String(args.radius)}'; expected a positive finite number`);
          }
          radius = args.radius;
        }
        const actionKindRaw = args.actionKind === undefined ? 'message' : String(args.actionKind);
        if (!VALID_TRIGGER_ACTIONS.has(actionKindRaw as TriggerComponent['action']['kind'])) {
          throw new Error(`Invalid trigger actionKind '${actionKindRaw}'`);
        }
        const actionKind = actionKindRaw as TriggerComponent['action']['kind'];
        let targetNodeId: string | undefined;
        if (args.targetNodeId !== undefined) {
          if (typeof args.targetNodeId !== 'string') {
            throw new Error('trigger targetNodeId must be a string');
          }
          const trimmed = args.targetNodeId.trim();
          if (trimmed) targetNodeId = trimmed;
        }
        const message = args.message === undefined
          ? 'Triggered by player'
          : typeof args.message === 'string'
            ? args.message
            : (() => { throw new Error('trigger message must be a string'); })();
        const id = `agent-trigger-${Date.now().toString(36)}-${Object.keys(host.projectStore.activeDoc.nodes).length}`;
        host.projectStore.addNode({
          id,
          parentId: typeof args.parentId === 'string' ? args.parentId : null,
          name: typeof args.name === 'string' ? args.name : 'Agent Trigger',
          kind: 'trigger',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [
            {
              kind: 'trigger',
              shape,
              halfExtents,
              radius,
              action: {
                kind: actionKind,
                ...(targetNodeId ? { targetNodeId } : {}),
                message,
              },
            },
          ],
        }, { origin: 'agent' });
        return {
          ok: true,
          nodeId: id,
          shape,
          radius,
          halfExtents,
          actionKind,
          ...(targetNodeId ? { targetNodeId } : {}),
        };
      }
      case 'wire_action_chain': {
        const sourceNodeId = String(args.sourceNodeId ?? '');
        const src = host.getNode(sourceNodeId);
        const targetNodeId = typeof args.targetNodeId === 'string' ? args.targetNodeId : undefined;
        if (targetNodeId && !Object.hasOwn(host.projectStore.activeDoc.nodes, targetNodeId)) {
          throw new Error(`Target node '${targetNodeId}' not found`);
        }
        const duration = typeof args.duration === 'number' ? args.duration : 20;
        if (!Number.isFinite(duration) || duration < 0 || duration > 32767) {
          throw new Error(`Invalid action duration '${String(args.duration)}': expected 0 to 32767`);
        }
        const axis = typeof args.axis === 'number' ? args.axis : 3;
        if (!Number.isInteger(axis) || axis < 0 || axis > 255) {
          throw new Error(`Invalid action axis '${String(args.axis)}': expected integer 0 to 255`);
        }
        const magnitude = typeof args.magnitude === 'number' ? args.magnitude : 90;
        if (!Number.isFinite(magnitude) || Math.abs(magnitude) > 65535) {
          throw new Error(`Invalid action magnitude '${String(args.magnitude)}': expected |value| <= 65535`);
        }
        const lockLevel = typeof args.lockLevel === 'number' && Number.isFinite(args.lockLevel) ? Math.round(args.lockLevel) : 0;
        if (lockLevel < 0 || lockLevel > 15) throw new Error(`Invalid lock level '${String(args.lockLevel)}': expected 0 to 15`);
        const comp = {
          kind: 'actionLink' as const,
          triggerFlag: typeof args.triggerFlag === 'number' && Number.isFinite(args.triggerFlag) ? args.triggerFlag : 0x02,
          actionFlag: typeof args.actionFlag === 'number' && Number.isFinite(args.actionFlag) ? args.actionFlag : 0x12,
          axis,
          duration: Math.round(duration),
          magnitude,
          lockLevel,
          targetNodeId,
          label: typeof args.label === 'string' ? args.label : `Trigger ${src.name}`,
        };
        const rest = src.components.filter((c) => c.kind !== 'actionLink');
        host.projectStore.updateNode(sourceNodeId, { components: [...rest, comp] }, `Wire action on ${src.name}`, { origin: 'agent' });
        return { ok: true, sourceNodeId, targetNodeId };
      }
      case 'add_script_rule': {
        const triggerEvent = String(args.triggerEvent ?? '');
        if (
          triggerEvent !== 'onEnter' &&
          triggerEvent !== 'onInteract' &&
          triggerEvent !== 'onKill' &&
          triggerEvent !== 'onKeyUsed' &&
          triggerEvent !== 'onTimer'
        ) {
          throw new Error(`Invalid triggerEvent '${triggerEvent}'`);
        }
        const sourceNodeId =
          typeof args.sourceNodeId === 'string' && args.sourceNodeId.trim()
            ? host.getNode(args.sourceNodeId.trim()).id
            : undefined;
        if (!Array.isArray(args.actions) || args.actions.length === 0) {
          throw new Error('add_script_rule requires at least 1 action');
        }
        const validTypes = new Set(['unlock', 'activate', 'spawn', 'message', 'grantKey', 'completeBeat', 'grantItem', 'takeItem']);
        const actions: ScriptRuleAction[] = args.actions.map((raw, i) => {
          if (!raw || typeof raw !== 'object') throw new Error(`actions[${i}] must be an object`);
          const rec = raw as Record<string, unknown>;
          const type = String(rec.type ?? '');
          if (!validTypes.has(type)) throw new Error(`Invalid script action type '${type}'`);
          const targetNodeId =
            typeof rec.targetNodeId === 'string' && rec.targetNodeId.trim()
              ? host.getNode(rec.targetNodeId.trim()).id
              : undefined;
          const value = typeof rec.value === 'string' ? rec.value : undefined;
          const isItemAction = type === 'grantItem' || type === 'takeItem';
          if (isItemAction && rec.itemSpec === undefined) throw new Error(`actions[${i}] (${type}) requires itemSpec`);
          const itemSpec = isItemAction ? parseItemRequirementSpec(rec.itemSpec, `actions[${i}].itemSpec`) : undefined;
          return { type: type as ScriptRuleAction['type'], targetNodeId, value, ...(itemSpec ? { itemSpec } : {}) };
        });
        const itemRequirement = args.itemRequirement === undefined || args.itemRequirement === null
          ? undefined
          : parseItemRequirementSpec(args.itemRequirement);
        let targetScripts: Record<string, string> | undefined;
        if (args.targetScripts && typeof args.targetScripts === 'object' && !Array.isArray(args.targetScripts)) {
          targetScripts = {};
          for (const [k, v] of Object.entries(args.targetScripts as Record<string, unknown>)) {
            if (typeof v === 'string') targetScripts[k] = v;
          }
        }
        const delaySec = args.delaySec === undefined ? undefined : parseDelaySec(args.delaySec);
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Script Rule';
        const anchorT = sourceNodeId ? host.getNode(sourceNodeId).t : ([18, 0.2, 12.8] as [number, number, number]);
        const id = host.nextId('agent-script');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'script',
          t: [anchorT[0], Number((anchorT[1] + 0.3).toFixed(2)), anchorT[2]],
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{
            kind: 'scriptRule',
            triggerEvent,
            sourceNodeId,
            conditionKeyId: typeof args.conditionKeyId === 'string' && args.conditionKeyId.trim() ? args.conditionKeyId.trim() : undefined,
            actions,
            ...(delaySec !== undefined ? { delaySec } : {}),
            targetScripts,
            ...(itemRequirement ? { itemRequirement } : {}),
          }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, ...(itemRequirement ? { itemRequirement } : {}) };
      }
      case 'inspect_flow_graph': {
        const project = host.projectStore.snapshot;
        const stages = Object.keys(project.stages).map((id) => ({ id, name: project.stages[id]?.name }));
        return buildFlowGraph(host.projectStore.activeDoc, {
          stages,
          externalKeyIds: grantedKeysInOtherStages(project, host.projectStore.currentStageId),
        });
      }
      case 'wire_flow_connection': {
        if (typeof args.sourceNodeId !== 'string' || !args.sourceNodeId.trim()) {
          throw new Error('wire_flow_connection requires a non-empty sourceNodeId string');
        }
        if (typeof args.targetNodeId !== 'string' || !args.targetNodeId.trim()) {
          throw new Error('wire_flow_connection requires a non-empty targetNodeId string');
        }
        const wireKindRaw = typeof args.wireKind === 'string' ? args.wireKind : '';
        if (!VALID_WIRE_KINDS.has(wireKindRaw as WireConnectionKind)) {
          throw new Error(
            `Invalid wireKind '${String(args.wireKind)}'; expected one of ${[...VALID_WIRE_KINDS].join(', ')}`,
          );
        }
        let actionType: ScriptRuleAction['type'] | undefined;
        if (args.actionType !== undefined) {
          if (typeof args.actionType !== 'string' || !VALID_SCRIPT_ACTION_TYPES.has(args.actionType as ScriptRuleAction['type'])) {
            throw new Error(
              `Invalid actionType '${String(args.actionType)}'; expected one of ${[...VALID_SCRIPT_ACTION_TYPES].join(', ')}`,
            );
          }
          actionType = args.actionType as ScriptRuleAction['type'];
        }
        let value: string | undefined;
        if (args.value !== undefined) {
          if (typeof args.value !== 'string') {
            throw new Error('wire_flow_connection value must be a string');
          }
          value = args.value;
        }
        const result = wireFlowConnection(host.projectStore, {
          sourceNodeId: args.sourceNodeId.trim(),
          targetNodeId: args.targetNodeId.trim(),
          wireKind: wireKindRaw as WireConnectionKind,
          ...(actionType !== undefined ? { actionType } : {}),
          ...(value !== undefined ? { value } : {}),
          origin: 'agent',
        });
        return {
          ok: result.ok,
          ...(result.error !== undefined ? { error: result.error } : {}),
          revision: host.projectStore.version,
        };
      }
    default:
      throw new Error(`Unknown wiring tool '${name}'`);
  }
}
