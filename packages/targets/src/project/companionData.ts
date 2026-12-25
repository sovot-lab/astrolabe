import { listAllNodes, type AstrolabeDocument, type DocNode, type TriggerComponent } from '@astrolabe/core';
import type { CellEditState } from '../classicLowering.ts';
import { sidecarBinding } from './binding.ts';
import type { PinnedObjects } from './pinnedObjects.ts';

/**
 * An action value DFU does not define. DFU keeps any model with a non-zero action as its own object instead of
 * merging it into the room mesh, and gives an unknown value no behavior, so the companion mod can scale the model.
 */
export const DFU_STANDALONE_ACTION = 0x7f;

/** Nodes that script rules, trigger actions, and NPC lines name, which the companion mod has to find in the dungeon. */
export function companionReferences(doc: AstrolabeDocument): Set<string> {
  const ids = new Set<string>();
  const add = (id: string | null | undefined): void => {
    if (id && doc.nodes[id]) ids.add(id);
  };
  for (const node of listAllNodes(doc)) {
    for (const c of node.components) {
      if (c.kind === 'scriptRule') {
        add(c.sourceNodeId ?? node.id);
        for (const a of c.actions) add(a.targetNodeId);
      } else if (c.kind === 'trigger') {
        add(c.action.targetNodeId);
      } else if (c.kind === 'flat') {
        for (const line of c.npcProfile?.conditionalLines ?? []) add(line.whenKilledId);
      }
    }
  }
  return ids;
}

/** One binding row for each referenced node. */
export function companionBindings(doc: AstrolabeDocument, refs: ReadonlySet<string>, blockOverrides?: ReadonlyMap<string, string>): Array<Record<string, unknown>> {
  return [...refs].sort().map((id) => ({ nodeId: id, ...sidecarBinding(doc, doc.nodes[id]!, blockOverrides) }));
}

/** The volume, action, and key gate of a trigger, as Walk Mode reads them. */
export function companionTrigger(doc: AstrolabeDocument, node: DocNode, trigger: TriggerComponent): Record<string, unknown> {
  const gate = listAllNodes(doc)
    .flatMap((n) => n.components)
    .find((c) => c.kind === 'scenarioBeat' && c.targetNodeId === node.id && c.requiredKeyId);
  return {
    shape: trigger.shape,
    halfExtents: trigger.halfExtents,
    radius: trigger.radius,
    ...(gate?.kind === 'scenarioBeat' ? { requiredKeyId: gate.requiredKeyId } : {}),
    action: trigger.action,
  };
}

/** Marks every scaled model of an imported block as a separate object, which also forks the block. */
export function separateScaledModels(nodes: readonly DocNode[], cells: ReadonlyMap<string, CellEditState>, pins: PinnedObjects, isScaled: (node: DocNode) => boolean): void {
  for (const node of nodes) {
    const ref = pins.refs.get(node.id);
    const cell = ref ? cells.get(ref.blockKey) : undefined;
    if (!ref || !cell || !isScaled(node)) continue;
    const model = cell.edited.roots[ref.rootIdx]?.objects[ref.objIdx]?.model;
    if (!model || model.action.flags !== 0 || cell.edited.modelRefs[model.modelIndex]?.description === 'DOR') continue;
    model.action.flags = DFU_STANDALONE_ACTION;
    cell.mutated = true;
  }
}
