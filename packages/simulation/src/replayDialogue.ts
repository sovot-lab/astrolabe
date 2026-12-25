import type { AstrolabeDocument, FlatComponent, NpcDialogueChoice } from '@astrolabe/core';
import type { SimulationEngine } from './engine.ts';

const MAX_TURNS = 200;

function npcProfileOf(doc: AstrolabeDocument, nodeId: string): FlatComponent['npcProfile'] {
  const flat = doc.nodes[nodeId]?.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
  return flat?.npcProfile;
}

function hasSideEffect(c: NpcDialogueChoice): boolean {
  return Boolean(c.takeItem || c.grantItem || c.grantKeyId || c.completeBeatId);
}

/**
 * Talks to an NPC and takes every available choice that `taken` does not hold yet, going back through choices
 * without side effects to reach them. An NPC already met is revisited only for an item delivery or a new choice.
 */
export function talkToNpc(engine: SimulationEngine, doc: AstrolabeDocument, nodeId: string, taken: Set<string>): void {
  const profile = npcProfileOf(doc, nodeId);
  if (!profile) return;
  const tree = profile.dialogueNodes ?? [];
  const key = (dialogueId: string, index: number) => `${nodeId}:${dialogueId}:${index}`;
  const leadsToNew = (startId: string): boolean => {
    const queue = [startId];
    const seen = new Set<string>();
    while (queue.length > 0) {
      const id = queue.pop()!;
      const entry = tree.find((n) => n.id === id);
      if (!entry || seen.has(id)) continue;
      seen.add(id);
      for (const [index, choice] of entry.choices.entries()) {
        if (!taken.has(key(id, index))) return true;
        if (choice.nextNodeId) queue.push(choice.nextNodeId.trim());
      }
    }
    return false;
  };
  const delivery = engine.itemDeliveryPrompt(doc, nodeId, profile.name) !== null;
  const first = tree[0];
  if (taken.has(nodeId) && !delivery && !(first && leadsToNew(first.id))) return;
  taken.add(nodeId);
  engine.interact(doc, nodeId);

  const retraced = new Set<string>();
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const active = engine.activeDialogue;
    if (!active) return;
    const choices = tree.find((n) => n.id === active.nodeId)?.choices ?? [];
    const open = active.choices.filter((c) => c.available).map((c) => c.index);
    let pick = open.find((i) => !taken.has(key(active.nodeId, i)));
    if (pick === undefined) {
      pick = open.find((i) => {
        const choice = choices[i]!;
        const next = choice.nextNodeId?.trim();
        return Boolean(next) && !hasSideEffect(choice) && !retraced.has(key(active.nodeId, i)) && leadsToNew(next!);
      });
      if (pick !== undefined) retraced.add(key(active.nodeId, pick));
    }
    if (pick === undefined) break;
    taken.add(key(active.nodeId, pick));
    engine.selectDialogueChoice(doc, pick);
  }
  engine.closeDialogue();
}
