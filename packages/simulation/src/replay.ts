import {
  listAllNodes,
  startingSpawn,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type LootComponent,
  type PortalLinkComponent,
  type SpawnComponent,
  type Vec3,
  viewStage,
  type DocNode,
} from '@astrolabe/core';
import { SpatialWorld, type Arch3dMeshData } from '@astrolabe/spatial';
import { SimulationEngine } from './engine.ts';
import { talkToNpc } from './replayDialogue.ts';
import type { SimInventoryItem } from './itemMatch.ts';
import type {
  MultiStagePlaythroughReport,
  PlaythroughReport,
  PlaythroughStep,
  PortalTransitionRecord,
} from './types.ts';

function buildDefaultSteps(doc: AstrolabeDocument, preferredSpawnPos?: Vec3): PlaythroughStep[] {
  const steps: PlaythroughStep[] = preferredSpawnPos
    ? [{ kind: 'moveTo', pos: preferredSpawnPos }]
    : [{ kind: 'spawn' }];
  const all = listAllNodes(doc).filter((n) => n.visible !== false);

  for (const n of all) {
    const loot = n.components.find((c) => c.kind === 'loot') as LootComponent | undefined;
    if (loot?.grantsKeyId) {
      steps.push({ kind: 'moveTo', nodeId: n.id });
      steps.push({ kind: 'interact', nodeId: n.id });
    }
  }
  for (const n of all) {
    if (n.components.some((c) => c.kind === 'actionLink')) {
      steps.push({ kind: 'moveTo', nodeId: n.id });
      steps.push({ kind: 'interact', nodeId: n.id });
    }
  }
  for (const n of all) {
    if (n.components.some((c) => c.kind === 'encounter')) {
      steps.push({ kind: 'kill', nodeId: n.id });
    }
  }
  for (const n of all) {
    const loot = n.components.find((c) => c.kind === 'loot') as LootComponent | undefined;
    if (loot && !loot.grantsKeyId) {
      steps.push({ kind: 'moveTo', nodeId: n.id });
      steps.push({ kind: 'interact', nodeId: n.id });
    }
  }
  for (const n of all) {
    if (n.components.some((c) => c.kind === 'flat' && c.npcProfile)) {
      steps.push({ kind: 'moveTo', nodeId: n.id });
      steps.push({ kind: 'talk', nodeId: n.id });
    }
  }
  for (const n of all) {
    if (n.components.some((c) => c.kind === 'trigger')) {
      steps.push({ kind: 'moveTo', nodeId: n.id });
    }
  }
  steps.push({ kind: 'wait', seconds: 2.5 });
  return steps;
}

/** The spawn a portal names, by spawn tag or node id. */
function findTaggedSpawn(nodes: readonly DocNode[], tag: string | undefined): DocNode | undefined {
  if (!tag) return undefined;
  return nodes.find((n) => n.components.some((c) => c.kind === 'spawn' && c.tag === tag) || n.id === tag);
}

/** Where a portal arrival lands: the named spawn, else the starting spawn, else the first one. */
export function findArrivalSpawn(nodes: readonly DocNode[], tag: string | undefined): DocNode | undefined {
  return findTaggedSpawn(nodes, tag) ?? startingSpawn(nodes);
}

const MAX_PASSES = 32;
const MAX_WAIT_SEC = 3600;

/** Everything a further pass of the default route can build on. */
function progressSignature(engine: SimulationEngine, doc: AstrolabeDocument, taken: ReadonlySet<string>): string {
  return JSON.stringify([
    [...engine.collectedKeys],
    [...engine.beatsFor(doc)],
    [...engine.activatedNodeIds],
    [...engine.unlockedNodeIds],
    [...engine.killedEncounterIds],
    [...engine.spawnedNodeIds],
    [...new Set(engine.inventory.map((i) => i.name))],
    taken.size,
  ]);
}

/** Seconds until the last queued rule delay runs out, and on the first pass the longest onTimer delay. */
function pendingWaitSec(engine: SimulationEngine, doc: AstrolabeDocument, includeTimers: boolean): number {
  let longest = Math.max(0, ...engine.pendingDelayedScripts.map((p) => p.remainingSec));
  if (includeTimers) {
    for (const node of Object.values(doc.nodes)) {
      for (const comp of node.components) {
        if (comp.kind !== 'scriptRule' || comp.triggerEvent !== 'onTimer') continue;
        const delay = comp.delaySec ?? 0;
        if (Number.isFinite(delay)) longest = Math.max(longest, delay);
      }
    }
  }
  return Math.min(MAX_WAIT_SEC, longest);
}

function runStagePlaythroughWithEngine(
  engine: SimulationEngine,
  doc: AstrolabeDocument,
  spatial: SpatialWorld,
  customSteps?: readonly PlaythroughStep[],
  preferredSpawnTag?: string,
): PlaythroughReport {
  const all = listAllNodes(doc).filter((n) => n.visible !== false);
  const taggedSpawn = findTaggedSpawn(all, preferredSpawnTag);
  const isDefaultRoute = !customSteps || customSteps.length === 0;
  const steps = isDefaultRoute ? buildDefaultSteps(doc, taggedSpawn?.t) : customSteps;
  const hasSpawn = all.some((n) => n.kind === 'spawn' || n.components.some((c) => c.kind === 'spawn'));
  const hasExit = all.some(
    (n) =>
      n.kind === 'exit' ||
      n.components.some((c) => c.kind === 'exit' || c.kind === 'portalLink'),
  );

  let eyePos: Vec3 = [15.5, 1.65, 12.8];
  let stepsExecuted = 0;
  const relocateOnTeleport = (): void => {
    const req = engine.consumePendingTeleport();
    if (req) eyePos = spatial.teleportEyePos(req.targetPos);
  };

  const taken = new Set<string>();
  const interacted = new Set<string>();
  const runStep = (step: PlaythroughStep): void => {
    stepsExecuted++;
    if (step.kind === 'spawn') {
      const spawn = spatial.findWalkSpawn(doc, eyePos, eyePos, { eyeHeight: 1.65, preferStartingSpawn: true });
      eyePos = spawn.pos;
      engine.step(0.05, doc, eyePos, false);
      relocateOnTeleport();
    } else if (step.kind === 'moveTo') {
      const target = step.pos ?? (step.nodeId ? doc.nodes[step.nodeId]?.t : undefined);
      if (target) {
        eyePos = [target[0], target[1] + 1.65, target[2]];
      }
      engine.step(0.05, doc, eyePos, false);
      relocateOnTeleport();
    } else if (step.kind === 'wait') {
      const total = Math.max(0.05, step.seconds ?? 1.0);
      const ticks = Math.max(1, Math.ceil(total / 0.1));
      const dt = total / ticks;
      for (let i = 0; i < ticks; i++) {
        engine.step(dt, doc, eyePos, false);
        relocateOnTeleport();
      }
    } else if (step.kind === 'interact') {
      if (step.nodeId && doc.nodes[step.nodeId]) {
        const t = doc.nodes[step.nodeId]!.t;
        eyePos = [t[0], t[1] + 1.65, t[2]];
        engine.step(0.05, doc, eyePos, false);
        relocateOnTeleport();
      }
      // The default route revisits a node only until it has worked once.
      const id = step.nodeId;
      if (!isDefaultRoute || !id || !(interacted.has(id) || engine.activatedNodeIds.has(id))) {
        if (engine.interact(doc, id) && id) interacted.add(id);
        relocateOnTeleport();
      }
    } else if (step.kind === 'talk' && step.nodeId) {
      talkToNpc(engine, doc, step.nodeId, taken);
      relocateOnTeleport();
    } else if (step.kind === 'talkChoice' && step.nodeId) {
      const t = doc.nodes[step.nodeId]?.t;
      if (t) {
        eyePos = [t[0], t[1] + 1.65, t[2]];
        engine.step(0.05, doc, eyePos, false);
      }
      if (!engine.activeDialogue || engine.activeDialogue.npcNodeId !== step.nodeId) {
        engine.interact(doc, step.nodeId);
      }
      engine.selectDialogueChoice(doc, step.choiceIndex ?? 0);
      relocateOnTeleport();
    } else if (step.kind === 'buy' && step.nodeId && step.itemId) {
      const t = doc.nodes[step.nodeId]?.t;
      if (t) {
        eyePos = [t[0], t[1] + 1.65, t[2]];
        engine.step(0.05, doc, eyePos, false);
      }
      if (!engine.activeShop || engine.activeShop.npcNodeId !== step.nodeId) {
        engine.openShop(doc, step.nodeId);
      }
      engine.buyShopItem(doc, step.itemId);
      engine.closeShop();
    } else if (step.kind === 'kill') {
      engine.simulateKill(doc, step.nodeId, eyePos);
    } else if (step.kind === 'trigger') {
      engine.simulateTrigger(doc, step.nodeId, eyePos);
      relocateOnTeleport();
    }
  };

  if (!isDefaultRoute) {
    steps.forEach(runStep);
  } else {
    // One pass can open what an earlier step needed, so the route repeats while anything changes.
    let before = '';
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      steps.forEach(runStep);
      for (let left = pendingWaitSec(engine, doc, pass === 0); left > 0; left -= 0.25) {
        engine.step(0.25, doc);
        relocateOnTeleport();
      }
      const now = progressSignature(engine, doc, taken);
      if (now === before) break;
      before = now;
    }
  }

  for (let i = 0; i < 10; i++) {
    engine.step(0.15, doc, eyePos, false);
  }

  const kinematicsFinalOffsets: Record<string, Vec3> = {};
  for (const [id, off] of engine.nodeAnimOffsets) {
    kinematicsFinalOffsets[id] = [Number(off[0].toFixed(3)), Number(off[1].toFixed(3)), Number(off[2].toFixed(3))];
  }

  return {
    ok: hasSpawn && hasExit,
    stepsExecuted,
    keysCollected: [...engine.collectedKeys],
    completedBeats: [...engine.completedBeats],
    activatedNodeIds: [...engine.activatedNodeIds],
    unlockedNodeIds: [...engine.unlockedNodeIds],
    killedEncounterIds: [...engine.killedEncounterIds],
    triggeredIds: [...engine.triggeredIds],
    spawnedNodeIds: [...engine.spawnedNodeIds],
    inventory: engine.inventory.map((item) => ({ ...item })),
    playerGold: engine.playerGold,
    messages: [...engine.messages],
    eventLog: [...engine.eventLog],
    kinematicsFinalOffsets,
    hasSpawn,
    hasExit,
  };
}

/** Options shared by the playthrough runners. */
export interface PlaythroughOptions {
  /** Items the player carries at the start (for item-delivery rules). */
  initialInventory?: readonly SimInventoryItem[];
}

/** Runs a deterministic headless playthrough through spawns, loot, doors, encounters, triggers, kinematics, and timers. */
export function simulatePlaythrough(
  doc: AstrolabeDocument,
  spatialArg?: SpatialWorld,
  customSteps?: readonly PlaythroughStep[],
  options?: PlaythroughOptions,
): PlaythroughReport {
  const spatial = spatialArg ?? SpatialWorld.fromDocument(doc);
  const engine = new SimulationEngine();
  if (options?.initialInventory) engine.setInventory(options.initialInventory);
  return runStagePlaythroughWithEngine(engine, doc, spatial, customSteps);
}

/** Simulates linked playthrough progression across all reachable stages in a multi-stage AstrolabeProjectV4. */
export function simulateMultiStagePlaythrough(
  project: AstrolabeProjectV4,
  opts?: PlaythroughOptions & { getArch3dMesh?: (modelId: number) => Arch3dMeshData | null; maxStageHops?: number; getBlob?: (hash: string) => Uint8Array | undefined },
): MultiStagePlaythroughReport {
  const maxHops = Math.max(1, opts?.maxStageHops ?? 16);
  const engine = new SimulationEngine();
  if (opts?.initialInventory) engine.setInventory(opts.initialInventory);
  const perStage: Record<string, PlaythroughReport> = {};
  const transitions: PortalTransitionRecord[] = [];
  const visitedOrder: string[] = [];
  const visitedSet = new Set<string>();
  const usedPortals = new Set<string>();
  const blockedMap = new Map<string, { stageId: string; nodeId: string; missingKeyId: string }>();
  const lastRunKeyCount = new Map<string, number>();

  const queue: Array<{ stageId: string; spawnTag?: string }> = [{ stageId: project.entryStageId }];
  let hops = 0;

  while (queue.length > 0 && hops < maxHops) {
    const next = queue.shift()!;
    const stage = project.stages[next.stageId];
    if (!stage) continue;

    const prevKeys = lastRunKeyCount.get(stage.id);
    if (prevKeys === engine.collectedKeys.size && perStage[stage.id]) {
      continue;
    }

    hops++;
    if (!visitedSet.has(stage.id)) {
      visitedSet.add(stage.id);
      visitedOrder.push(stage.id);
    }

    engine.enterStage(stage.id);
    const keysBefore = engine.collectedKeys.size;
    const doc = viewStage(project, stage.id);
    const spatial = SpatialWorld.fromDocument(doc, opts?.getArch3dMesh, { ground: stage.environment.ground, getBlob: opts?.getBlob });
    perStage[stage.id] = runStagePlaythroughWithEngine(engine, doc, spatial, undefined, next.spawnTag);
    lastRunKeyCount.set(stage.id, engine.collectedKeys.size);

    if (engine.collectedKeys.size > keysBefore) {
      for (const blocked of blockedMap.values()) {
        if (engine.collectedKeys.has(blocked.missingKeyId)) {
          queue.push({ stageId: blocked.stageId });
        }
      }
    }

    for (const node of listAllNodes(doc)) {
      if (node.visible === false) continue;
      const portal = node.components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
      if (!portal || !project.stages[portal.targetStageId]) continue;
      const portalKey = `${stage.id}:${node.id}`;
      if (usedPortals.has(portalKey)) continue;

      engine.consumePendingPortal();
      engine.interact(doc, node.id);
      const pending = engine.consumePendingPortal();
      const req = pending?.sourceNodeId === node.id ? pending : null;
      if (req) {
        blockedMap.delete(portalKey);
        usedPortals.add(portalKey);
        transitions.push({
          fromStageId: stage.id,
          toStageId: req.targetStageId,
          portalNodeId: node.id,
          portalKind: req.portalKind,
          targetSpawnTag: req.targetSpawnTag,
        });
        engine.resetForStageSwitch();
        queue.push({ stageId: req.targetStageId, spawnTag: req.targetSpawnTag });
      } else if (portal.lockKeyId && !engine.collectedKeys.has(portal.lockKeyId)) {
        blockedMap.set(portalKey, {
          stageId: stage.id,
          nodeId: node.id,
          missingKeyId: portal.lockKeyId,
        });
      }
    }
  }

  const entryReport = perStage[project.entryStageId];
  const anyExit = Object.values(perStage).some((r) => r.hasExit);
  const blockedPortals = [...blockedMap.values()];
  return {
    ok: Boolean(entryReport?.hasSpawn) && anyExit && blockedPortals.length === 0,
    entryStageId: project.entryStageId,
    visitedStageIds: visitedOrder,
    transitions,
    perStage,
    keysCollected: [...engine.collectedKeys],
    completedBeats: [...engine.completedBeats],
    inventory: engine.inventory.map((item) => ({ ...item })),
    playerGold: engine.playerGold,
    blockedPortals,
  };
}
