import type {
  AstrolabeDocument,
  FlatComponent,
  NpcDialogueChoice,
  NpcDialogueNode,
} from '@astrolabe/core';
import {
  consumeMatchingItems,
  countMatchingItems,
  createItemsFromSpec,
  describeItemRequirement,
  resolveItemRequirement,
  type SimInventoryItem,
} from './itemMatch.ts';
import type { SimulationEventRecord } from './types.ts';

export interface ActiveDialogueChoiceView {
  index: number;
  label: string;
  available: boolean;
  lockedReason?: string;
  endsConversation: boolean;
}

export interface ActiveDialogueState {
  npcNodeId: string;
  npcName: string;
  nodeId: string;
  text: string;
  choices: ActiveDialogueChoiceView[];
}

export interface DialogueEvalState {
  collectedKeys: ReadonlySet<string>;
  completedBeats: ReadonlySet<string>;
  inventory: readonly SimInventoryItem[];
  playerGold?: number;
}

export interface DialogueEffectContext {
  elapsedSec: number;
  playerGold?: number;
  addGold?: (amount: number) => void;
  spawnNode?: (nodeId: string) => void;
  openShop?: (doc: AstrolabeDocument, npcNodeId: string) => boolean;
  collectedKeys: Set<string>;
  beatsFor: (doc: AstrolabeDocument) => ReadonlySet<string>;
  completeBeat: (doc: AstrolabeDocument, beatId: string) => void;
  inventory: SimInventoryItem[];
  eventLog: SimulationEventRecord[];
  messages: string[];
  activeDialogue: ActiveDialogueState | null;
  setMessage: (text: string, durationSec?: number) => void;
}

function checkChoiceAvailability(
  choice: NpcDialogueChoice,
  state: DialogueEvalState,
): { available: boolean; lockedReason?: string } {
  if (choice.unlessBeatId && state.completedBeats.has(choice.unlessBeatId)) {
    return { available: false, lockedReason: 'Already completed' };
  }
  if (choice.whenKeyId && !state.collectedKeys.has(choice.whenKeyId)) {
    return { available: false, lockedReason: `Requires key '${choice.whenKeyId}'` };
  }
  if (choice.whenBeatId && !state.completedBeats.has(choice.whenBeatId)) {
    return { available: false, lockedReason: `Requires objective '${choice.whenBeatId}'` };
  }
  if (choice.takeGold && choice.takeGold > 0 && (state.playerGold ?? 0) < choice.takeGold) {
    return { available: false, lockedReason: `Needs ${choice.takeGold}g` };
  }
  const specs = [
    ...(choice.whenItem ? [choice.whenItem] : []),
    ...(choice.whenItems ?? []),
    ...(choice.takeItem ? [choice.takeItem] : []),
    ...(choice.takeItems ?? []),
  ];
  for (const spec of specs) {
    if (countMatchingItems(state.inventory, spec) < resolveItemRequirement(spec).count) {
      return { available: false, lockedReason: `Needs ${describeItemRequirement(spec)}` };
    }
  }
  return { available: true };
}

function findDialogueNode(
  profile: NonNullable<FlatComponent['npcProfile']>,
  dialogueNodeId?: string,
): NpcDialogueNode | null {
  const nodes = profile.dialogueNodes;
  if (!nodes || nodes.length === 0) return null;
  if (dialogueNodeId) {
    const hit = nodes.find((n) => n.id === dialogueNodeId);
    if (hit) return hit;
  }
  return nodes[0]!;
}

/** Builds a Walk Mode dialogue prompt view with locked/available choice evaluation. */
export function buildActiveDialogueState(
  npcNodeId: string,
  profile: NonNullable<FlatComponent['npcProfile']>,
  dialogueNodeId: string | undefined,
  state: DialogueEvalState,
): ActiveDialogueState | null {
  const node = findDialogueNode(profile, dialogueNodeId);
  if (!node) return null;
  const validIds = new Set((profile.dialogueNodes ?? []).map((n) => n.id));
  const choices: ActiveDialogueChoiceView[] = node.choices.map((c, index) => {
    const status = checkChoiceAvailability(c, state);
    const nextId = c.nextNodeId?.trim();
    const endsConversation = !nextId || !validIds.has(nextId);
    return {
      index,
      label: c.label || `Option ${index + 1}`,
      available: status.available,
      ...(status.lockedReason ? { lockedReason: status.lockedReason } : {}),
      endsConversation,
    };
  });
  return {
    npcNodeId,
    npcName: profile.name,
    nodeId: node.id,
    text: node.text,
    choices,
  };
}

/** Applies a chosen branching dialogue option, runs side effects, and advances or closes dialogue. */
export function applyDialogueChoice(
  doc: AstrolabeDocument,
  ctx: DialogueEffectContext,
  choiceIndex: number,
): boolean {
  const active = ctx.activeDialogue;
  if (!active) return false;
  const npcNode = doc.nodes[active.npcNodeId];
  const flat = npcNode?.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
  const profile = flat?.npcProfile;
  if (!profile?.dialogueNodes?.length) {
    ctx.activeDialogue = null;
    return false;
  }
  const dlgNode = profile.dialogueNodes.find((n) => n.id === active.nodeId);
  const choice = dlgNode?.choices[choiceIndex];
  if (!dlgNode || !choice) return false;

  const status = checkChoiceAvailability(choice, {
    collectedKeys: ctx.collectedKeys,
    completedBeats: ctx.beatsFor(doc),
    inventory: ctx.inventory,
    playerGold: ctx.playerGold,
  });
  if (!status.available) {
    const hint = `${profile.name}: ${status.lockedReason ?? 'Option unavailable.'}`;
    ctx.setMessage(hint, 4.0);
    return false;
  }

  const effects: string[] = [];
  if (choice.takeGold && choice.takeGold > 0) {
    ctx.addGold?.(-choice.takeGold);
    effects.push(`gold:-${choice.takeGold}g`);
  }
  const toTake = [...(choice.takeItem ? [choice.takeItem] : []), ...(choice.takeItems ?? [])];
  for (const spec of toTake) {
    const res = consumeMatchingItems(ctx.inventory, spec);
    if (!res.ok) {
      const hint = `${profile.name}: Needs ${describeItemRequirement(spec)}.`;
      ctx.setMessage(hint, 4.0);
      return false;
    }
    effects.push(`took:${res.taken.map((t) => t.name).join(',')}`);
  }
  if (choice.grantItem) {
    const created = createItemsFromSpec(choice.grantItem, `dlg:${active.npcNodeId}:${active.nodeId}:${choiceIndex}:${ctx.eventLog.length}`);
    ctx.inventory.push(...created);
    effects.push(`granted:${created.map((c) => c.name).join(',')}`);
  }
  if (choice.grantKeyId) {
    ctx.collectedKeys.add(choice.grantKeyId);
    effects.push(`key:${choice.grantKeyId}`);
  }
  if (choice.grantGold && choice.grantGold > 0) {
    ctx.addGold?.(choice.grantGold);
    effects.push(`gold:+${choice.grantGold}g`);
  }
  if (choice.completeBeatId) {
    ctx.completeBeat(doc, choice.completeBeatId);
    effects.push(`beat:${choice.completeBeatId}`);
  }
  if (choice.spawnNodeId) {
    ctx.spawnNode?.(choice.spawnNodeId);
    effects.push(`spawn:${choice.spawnNodeId}`);
  }

  const summary = effects.length > 0 ? `${choice.label} [${effects.join(', ')}]` : choice.label;
  ctx.eventLog.push({
    timeSec: Number(ctx.elapsedSec.toFixed(3)),
    event: 'npc',
    nodeId: active.npcNodeId,
    value: `choice:${summary}`,
  });

  if (choice.openShop) {
    ctx.activeDialogue = null;
    ctx.openShop?.(doc, active.npcNodeId);
    return true;
  }

  const nextId = choice.nextNodeId?.trim();
  if (nextId && profile.dialogueNodes.some((n) => n.id === nextId)) {
    const nextState = buildActiveDialogueState(active.npcNodeId, profile, nextId, {
      collectedKeys: ctx.collectedKeys,
      completedBeats: ctx.beatsFor(doc),
      inventory: ctx.inventory,
      playerGold: ctx.playerGold,
    });
    ctx.activeDialogue = nextState;
    if (nextState) {
      const msg = `${profile.name}: ${nextState.text}`;
      ctx.setMessage(msg, 6.0);
      ctx.messages.push(msg);
    }
    return true;
  }

  ctx.activeDialogue = null;
  if (effects.length > 0) {
    const msg = `${profile.name}: ${effects.join(' · ')}`;
    ctx.setMessage(msg, 4.0);
    ctx.messages.push(msg);
  }
  return true;
}
