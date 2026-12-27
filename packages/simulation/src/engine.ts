import type {
  ActionLinkComponent,
  AstrolabeDocument,
  DocNode,
  EncounterComponent,
  FlatComponent,
  LootComponent,
  PortalLinkComponent,
  ScenarioBeatComponent,
  StageAmbientZone,
  StageLiquidPlane,
  TriggerComponent,
  Vec3,
  WaypointPathComponent,
} from '@astrolabe/core';
import {
  computeCombatHudState,
  DEFAULT_ENEMY_HP,
  DEFAULT_PLAYER_MAX_HP,
  findAttackTarget,
  getNodeWorldPos,
  inactiveEncounterIds,
  NPC_INTERACT_RANGE_M,
  revealSpawnedEncounters,
  selectNpcDialogueLines,
  stepEncounterCombat,
} from './combat.ts';
import {
  sampleWaypointPatrol,
  stepKinematicsTracks,
} from './kinematics.ts';
import { nodeMotion, type NodeMotion, type NodeMotions } from './nodeMotion.ts';
import { ACTION_DOOR_LOCK_LEVEL, activateNode, isActionChainPlaying } from './actions.ts';
import { applyDialogueChoice, buildActiveDialogueState, type ActiveDialogueState } from './dialogue.ts';
import { buildActiveShopState, purchaseShopItem, type ActiveShopState, type ShopPurchaseResult } from './shop.ts';
import { evaluatePlayerLiquidState, type LiquidState } from './liquids.ts';
import { evaluateAmbientZones, type ActiveAmbientZoneState } from './ambientZones.ts';
import { buildQuestJournalState } from './questJournal.ts';
import { executeDelayedScriptRule, fireScriptRules } from './scripts.ts';
import { countMatchingItems, createItemsFromSpec, describeItemRequirement, resolveItemRequirement, type SimInventoryItem } from './itemMatch.ts';
import type { KinematicsTrack, PendingDelayedScript, PortalTransitionRequest, SimulationEventRecord, SimulationHudState, TeleportRequest } from './types.ts';

function pickClosestOrFirst<T extends { id: string; t: Vec3 }>(items: readonly T[], nearPos?: Vec3): T | undefined {
  if (items.length === 0) return undefined;
  if (!nearPos) return items[0];
  let best = items[0]!;
  let bestD = Infinity;
  for (const item of items) {
    const d = Math.hypot(item.t[0] - nearPos[0], item.t[1] - nearPos[1], item.t[2] - nearPos[2]);
    if (d < bestD) {
      bestD = d;
      best = item;
    }
  }
  return best;
}

/** The stage a legacy single-stage document runs on. */
export const DEFAULT_SIMULATION_STAGE_ID = 'stage-main';

/** Runtime state that belongs to one stage, so equal node ids on two stages never collide. */
interface StageRuntimeState {
  triggeredIds: Set<string>;
  activatedNodeIds: Set<string>;
  movedNodeIds: Set<string>;
  unlockedNodeIds: Set<string>;
  /** Doors locked by a Lock Door action. */
  lockedNodeIds: Set<string>;
  killedEncounterIds: Set<string>;
  spawnedNodeIds: Set<string>;
  spawnedAtSec: Map<string, number>;
  firedTimers: Set<string>;
  hintedTimerRules: Set<string>;
  completedBeats: Set<string>;
  nodeAnimOffsets: Map<string, Vec3>;
  kinematics: Map<string, KinematicsTrack>;
  nodeAnimRotations: Map<string, Vec3>;
  rotationKinematics: Map<string, KinematicsTrack>;
  pendingDelayedScripts: PendingDelayedScript[];
  encounterHp: Map<string, number>;
  encounterPositions: Map<string, Vec3>;
  attackCooldowns: Map<string, number>;
  trapCooldowns: Map<string, number>;
  /** Seconds spent on this stage; onTimer delays count from stage entry. */
  stageElapsedSec: number;
  entryBeatsDone: boolean;
}

function emptyStageState(): StageRuntimeState {
  return {
    triggeredIds: new Set(),
    activatedNodeIds: new Set(),
    movedNodeIds: new Set(),
    unlockedNodeIds: new Set(),
    lockedNodeIds: new Set(),
    killedEncounterIds: new Set(),
    spawnedNodeIds: new Set(),
    spawnedAtSec: new Map(),
    firedTimers: new Set(),
    hintedTimerRules: new Set(),
    completedBeats: new Set(),
    nodeAnimOffsets: new Map(),
    kinematics: new Map(),
    nodeAnimRotations: new Map(),
    rotationKinematics: new Map(),
    pendingDelayedScripts: [],
    encounterHp: new Map(),
    encounterPositions: new Map(),
    attackCooldowns: new Map(),
    trapCooldowns: new Map(),
    stageElapsedSec: 0,
    entryBeatsDone: false,
  };
}

/** What guards a node: a specific key, a numeric lock level, or both. */
export interface NodeLockSpec {
  keyId?: string;
  lockLevel?: number;
}

export type NodeLockResult = { ok: true; usedKey: boolean } | { ok: false; message: string; missingKeyId?: string };

/** Deterministic headless dungeon runtime shared by Walk Mode preview and MCP playthrough verification. */
export class SimulationEngine {
  /** Keys travel with the player across stage portals. */
  readonly collectedKeys = new Set<string>();
  /** Beats completed for a node id the completing stage does not have. */
  private readonly looseBeats = new Set<string>();
  /** Items travel with the player across stage portals, like keys. */
  readonly inventory: SimInventoryItem[] = [];
  /** Gold travels with the player across stage portals. */
  playerGold = 0;
  /** Per-merchant purchased item counts (`npcNodeId:itemId`). */
  readonly purchasedShopCounts = new Map<string, number>();
  private readonly stageStates = new Map<string, StageRuntimeState>();
  private stageIdValue = DEFAULT_SIMULATION_STAGE_ID;
  readonly eventLog: SimulationEventRecord[] = [];
  readonly messages: string[] = [];

  activeMessage: string | null = null;
  activeDialogue: ActiveDialogueState | null = null;
  activeShop: ActiveShopState | null = null;
  messageTimerSec = 0;
  nearestInteractable: { nodeId: string; prompt: string; locked?: boolean; unlockable?: boolean } | null = null;
  private damageFlashSec = 0;
  private lastDamageSource: string | null = null;
  pendingPortal: PortalTransitionRequest | null = null;
  private pendingTeleport: TeleportRequest | null = null;
  private teleportCooldownSec = 0;
  patrolTimeSec = 0;
  elapsedSec = 0;
  playerMaxHp = DEFAULT_PLAYER_MAX_HP;
  playerHp = DEFAULT_PLAYER_MAX_HP;
  currentLiquid: LiquidState | null = null;
  private activeLiquidKey: string | null = null;
  currentZone: ActiveAmbientZoneState | null = null;
  private activeZoneKey: string | null = null;
  private liquidDamageAccum = 0;
  private lastEyePos: Vec3 | null = null;

  /** The stage whose runtime state the per-stage views below read and write. */
  get stageId(): string {
    return this.stageIdValue;
  }

  private get current(): StageRuntimeState {
    let state = this.stageStates.get(this.stageIdValue);
    if (!state) {
      state = emptyStageState();
      this.stageStates.set(this.stageIdValue, state);
    }
    return state;
  }

  /** Every beat completed on any stage. */
  get completedBeats(): ReadonlySet<string> {
    const out = new Set(this.looseBeats);
    for (const state of this.stageStates.values()) for (const id of state.completedBeats) out.add(id);
    return out;
  }

  /** Beats as the stage in doc sees them: another stage's beat does not count for a node id doc also has. */
  beatsFor(doc: AstrolabeDocument): Set<string> {
    const out = new Set([...this.looseBeats, ...this.current.completedBeats]);
    for (const id of this.completedBeats) if (!Object.hasOwn(doc.nodes, id)) out.add(id);
    return out;
  }

  completeBeat = (doc: AstrolabeDocument, beatId: string): void => {
    (Object.hasOwn(doc.nodes, beatId) ? this.current.completedBeats : this.looseBeats).add(beatId);
  };

  get triggeredIds(): Set<string> {
    return this.current.triggeredIds;
  }

  get activatedNodeIds(): Set<string> {
    return this.current.activatedNodeIds;
  }

  get movedNodeIds(): Set<string> {
    return this.current.movedNodeIds;
  }

  /** Nodes that currently stand open: the walk sweep lets the player through these. */
  openNodeIds(): Set<string> {
    const moved = (id: string) =>
      [this.nodeAnimOffsets.get(id), this.nodeAnimRotations.get(id)].some((v) => v?.some((c) => c !== 0));
    return new Set([...this.movedNodeIds].filter((id) => this.activatedNodeIds.has(id) && moved(id)));
  }

  /** The current motion of every node an action has displaced, for floor sampling. */
  nodeMotions(doc: AstrolabeDocument): NodeMotions {
    const out = new Map<string, NodeMotion>();
    for (const id of [...this.movedNodeIds, ...this.activatedNodeIds]) {
      const node = doc.nodes[id];
      const offset = this.nodeAnimOffsets.get(id) ?? [0, 0, 0];
      const rotation = this.nodeAnimRotations.get(id) ?? [0, 0, 0];
      if (node && [...offset, ...rotation].some((c) => c !== 0)) out.set(id, nodeMotion(node.t, offset, rotation));
    }
    return out;
  }

  get unlockedNodeIds(): Set<string> {
    return this.current.unlockedNodeIds;
  }

  get lockedNodeIds(): Set<string> {
    return this.current.lockedNodeIds;
  }

  get hintedTimerRules(): Set<string> {
    return this.current.hintedTimerRules;
  }

  get killedEncounterIds(): Set<string> {
    return this.current.killedEncounterIds;
  }

  get spawnedNodeIds(): Set<string> {
    return this.current.spawnedNodeIds;
  }

  onNodeSpawned = (nodeId: string): void => {
    if (!this.current.spawnedAtSec.has(nodeId)) {
      this.current.spawnedAtSec.set(nodeId, this.current.stageElapsedSec);
    }
  };

  addGold = (amount: number): void => {
    const whole = Math.round(amount);
    if (Number.isFinite(whole) && whole !== 0) {
      this.playerGold = Math.max(0, this.playerGold + whole);
    }
  };

  spawnNode = (nodeId: string): void => {
    this.spawnedNodeIds.add(nodeId);
    this.onNodeSpawned(nodeId);
  };

  get firedTimers(): Set<string> {
    return this.current.firedTimers;
  }

  get nodeAnimOffsets(): Map<string, Vec3> {
    return this.current.nodeAnimOffsets;
  }

  get kinematics(): Map<string, KinematicsTrack> {
    return this.current.kinematics;
  }

  get nodeAnimRotations(): Map<string, Vec3> {
    return this.current.nodeAnimRotations;
  }

  get rotationKinematics(): Map<string, KinematicsTrack> {
    return this.current.rotationKinematics;
  }

  get pendingDelayedScripts(): readonly PendingDelayedScript[] {
    return this.current.pendingDelayedScripts;
  }

  scheduleDelayedRule = (req: Omit<PendingDelayedScript, 'remainingSec'> & { delaySec: number }): void => {
    const remainingSec = Math.min(3600, Math.max(0.01, req.delaySec));
    this.current.pendingDelayedScripts.push({
      ruleNodeId: req.ruleNodeId,
      componentIndex: req.componentIndex,
      event: req.event,
      sourceNodeId: req.sourceNodeId,
      remainingSec,
    });
  };

  get encounterHp(): Map<string, number> {
    return this.current.encounterHp;
  }

  get encounterPositions(): Map<string, Vec3> {
    return this.current.encounterPositions;
  }

  get attackCooldowns(): Map<string, number> {
    return this.current.attackCooldowns;
  }

  get trapCooldowns(): Map<string, number> {
    return this.current.trapCooldowns;
  }

  /** Makes stageId current; returning to a stage restores its triggered, unlocked, and moved nodes. */
  enterStage(stageId: string = DEFAULT_SIMULATION_STAGE_ID): void {
    this.stageIdValue = stageId || DEFAULT_SIMULATION_STAGE_ID;
  }

  reset(): void {
    this.collectedKeys.clear();
    this.looseBeats.clear();
    this.inventory.length = 0;
    this.playerGold = 0;
    this.purchasedShopCounts.clear();
    this.stageStates.clear();
    this.stageIdValue = DEFAULT_SIMULATION_STAGE_ID;
    this.eventLog.length = 0;
    this.messages.length = 0;
    this.activeMessage = null;
    this.activeDialogue = null;
    this.activeShop = null;
    this.messageTimerSec = 0;
    this.nearestInteractable = null;
    this.pendingPortal = null;
    this.pendingTeleport = null;
    this.teleportCooldownSec = 0;
    this.patrolTimeSec = 0;
    this.elapsedSec = 0;
    this.playerMaxHp = DEFAULT_PLAYER_MAX_HP;
    this.playerHp = DEFAULT_PLAYER_MAX_HP;
    this.currentLiquid = null;
    this.activeLiquidKey = null;
    this.currentZone = null;
    this.activeZoneKey = null;
    this.liquidDamageAccum = 0;
    this.damageFlashSec = 0;
    this.lastDamageSource = null;
    this.lastEyePos = null;
  }

  /** Finishes the current stage's moving nodes, clears prompts, and enters nextStageId when given. */
  resetForStageSwitch(nextStageId?: string): void {
    const state = this.current;
    for (const [id, track] of state.kinematics) state.nodeAnimOffsets.set(id, [...track.to]);
    state.kinematics.clear();
    for (const [id, track] of state.rotationKinematics) state.nodeAnimRotations.set(id, [...track.to]);
    state.rotationKinematics.clear();
    state.pendingDelayedScripts.length = 0;
    state.trapCooldowns.clear();
    this.nearestInteractable = null;
    this.activeDialogue = null;
    this.activeShop = null;
    this.pendingPortal = null;
    this.pendingTeleport = null;
    this.teleportCooldownSec = 0;
    this.currentLiquid = null;
    this.activeLiquidKey = null;
    this.currentZone = null;
    this.activeZoneKey = null;
    this.liquidDamageAccum = 0;
    this.damageFlashSec = 0;
    this.lastDamageSource = null;
    this.lastEyePos = null;
    if (nextStageId) this.enterStage(nextStageId);
  }

  private lockLevelOf(nodeId: string, lock: NodeLockSpec): number {
    return this.lockedNodeIds.has(nodeId) ? ACTION_DOOR_LOCK_LEVEL : (lock.lockLevel ?? 0);
  }

  /** Whether a lock would stop the player now, without unlocking anything. */
  lockBlockReason(nodeId: string, lock: NodeLockSpec): string | null {
    if (this.unlockedNodeIds.has(nodeId)) return null;
    if (lock.keyId) return this.collectedKeys.has(lock.keyId) ? null : lock.keyId;
    const level = this.lockLevelOf(nodeId, lock);
    if (level > 0 && this.collectedKeys.size === 0) return `lock level ${level}`;
    return null;
  }

  /**
   * The one lock rule for loot, actionLinks, and portalLinks. A specific key must be held. A lock level
   * with no specific key needs any held key. Opening records the node as unlocked on the current stage.
   */
  checkNodeLock(nodeId: string, lock: NodeLockSpec): NodeLockResult {
    if (this.unlockedNodeIds.has(nodeId)) return { ok: true, usedKey: false };
    if (lock.keyId) {
      if (!this.collectedKeys.has(lock.keyId)) {
        return { ok: false, message: `Required key: '${lock.keyId}'.`, missingKeyId: lock.keyId };
      }
    } else if (this.lockLevelOf(nodeId, lock) > 0) {
      if (this.collectedKeys.size === 0) return { ok: false, message: `Required key: any key (lock level ${this.lockLevelOf(nodeId, lock)}).` };
    } else {
      return { ok: true, usedKey: false };
    }
    this.unlockedNodeIds.add(nodeId);
    return { ok: true, usedKey: true };
  }

  private formatLockPrompt(
    nodeId: string,
    verb: string,
    label: string,
    lock: NodeLockSpec,
  ): { prompt: string; locked: boolean; unlockable: boolean } {
    const hasLock = Boolean(lock.keyId || this.lockLevelOf(nodeId, lock) > 0);
    if (!hasLock || this.unlockedNodeIds.has(nodeId)) {
      return { prompt: verb ? `${verb} ${label}` : label, locked: false, unlockable: false };
    }
    const reason = this.lockBlockReason(nodeId, lock);
    if (reason) {
      const needText = lock.keyId ? `Needs '${lock.keyId}'` : `Needs Key · Lock Lv ${this.lockLevelOf(nodeId, lock)}`;
      return { prompt: `Locked: ${label} (${needText})`, locked: true, unlockable: false };
    }
    const keyName = lock.keyId ?? [...this.collectedKeys][0] ?? 'key';
    return { prompt: `Unlock ${label} with '${keyName}'`, locked: false, unlockable: true };
  }

  private recordDamageFeedback(sourceLabel: string): void {
    this.damageFlashSec = 0.55;
    this.lastDamageSource = sourceLabel;
  }

  /** Replaces the inventory with copies of the given items. */
  setInventory(items: readonly SimInventoryItem[]): void {
    this.inventory.length = 0;
    for (const item of items) this.inventory.push({ ...item });
  }

  /**
   * Walk Mode prompt for an NPC that waits on an item delivery: offers the hand-over when the player holds a
   * matching item and names the wanted item otherwise. Null when no pending item rule targets the NPC.
   */
  itemDeliveryPrompt(doc: AstrolabeDocument, npcNodeId: string, npcName: string): string | null {
    for (const node of Object.values(doc.nodes)) {
      for (let ci = 0; ci < node.components.length; ci++) {
        const comp = node.components[ci]!;
        if (comp.kind !== 'scriptRule' || comp.triggerEvent !== 'onInteract' || !comp.itemRequirement) continue;
        if ((comp.sourceNodeId ?? node.id) !== npcNodeId || this.triggeredIds.has(`${node.id}:item:${ci}`)) continue;
        const label = describeItemRequirement(comp.itemRequirement);
        const enough = countMatchingItems(this.inventory, comp.itemRequirement) >= resolveItemRequirement(comp.itemRequirement).count;
        return enough ? `Give ${label} to ${npcName}` : `Talk to ${npcName} (wants ${label})`;
      }
    }
    return null;
  }

  consumePendingPortal(): PortalTransitionRequest | null {
    const req = this.pendingPortal;
    this.pendingPortal = null;
    return req;
  }

  consumePendingTeleport(): TeleportRequest | null {
    const req = this.pendingTeleport;
    this.pendingTeleport = null;
    return req;
  }

  /** Queues a player move to target; the walk loop or playthrough consumes it. */
  teleportTo = (node: DocNode, target: DocNode): void => {
    this.pendingTeleport = {
      sourceNodeId: node.id,
      targetNodeId: target.id,
      targetPos: [...target.t] as Vec3,
      label: target.name,
    };
    this.teleportCooldownSec = 0.8;
    const msg = `Teleported to ${target.name}.`;
    this.setMessage(msg, 3.5);
    this.messages.push(msg);
    this.eventLog.push({
      timeSec: Number(this.elapsedSec.toFixed(3)),
      event: 'teleport',
      nodeId: node.id,
      targetNodeId: target.id,
      value: msg,
    });
  };

  private triggerTeleportAction(
    doc: AstrolabeDocument,
    node: DocNode,
    target: DocNode,
    usedKey: boolean,
  ): void {
    this.teleportTo(node, target);
    if (usedKey) fireScriptRules(doc, this, 'onKeyUsed', node.id);
    fireScriptRules(doc, this, 'onInteract', node.id);
  }

  setMessage(text: string, durationSec = 4.5): void {
    this.activeMessage = text;
    this.messageTimerSec = durationSec;
  }

  private completeMatchingBeats(
    doc: AstrolabeDocument,
    beatKind: ScenarioBeatComponent['beatKind'],
    targetNodeId?: string,
  ): void {
    for (const node of Object.values(doc.nodes)) {
      for (const comp of node.components) {
        if (comp.kind !== 'scenarioBeat' || comp.beatKind !== beatKind) continue;
        if (comp.targetNodeId && targetNodeId && comp.targetNodeId !== targetNodeId) continue;
        if (comp.requiredKeyId && !this.collectedKeys.has(comp.requiredKeyId)) continue;
        this.completeBeat(doc, node.id);
      }
    }
  }

  step(dtSec: number, doc: AstrolabeDocument, eyePos?: Vec3, flyMode = false): void {
    const dt = Math.min(0.25, Math.max(0.001, dtSec));
    this.elapsedSec += dt;
    this.current.stageElapsedSec += dt;
    this.patrolTimeSec += dt;
    if (this.teleportCooldownSec > 0) {
      this.teleportCooldownSec = Math.max(0, this.teleportCooldownSec - dt);
    }
    if (this.damageFlashSec > 0) {
      this.damageFlashSec = Math.max(0, this.damageFlashSec - dt);
      if (this.damageFlashSec === 0) this.lastDamageSource = null;
    }
    for (const [id, cd] of this.current.trapCooldowns) {
      const next = cd - dt;
      if (next <= 0) this.current.trapCooldowns.delete(id);
      else this.current.trapCooldowns.set(id, next);
    }

    if (this.messageTimerSec > 0) {
      this.messageTimerSec = Math.max(0, this.messageTimerSec - dt);
      if (this.messageTimerSec === 0) this.activeMessage = null;
    }

    if (!this.current.entryBeatsDone) {
      this.current.entryBeatsDone = true;
      this.completeMatchingBeats(doc, 'entryMessage');
    }
    this.stepDueTimers(doc);
    this.stepPendingDelayedScripts(dt, doc);
    stepKinematicsTracks(this.kinematics, dt, this.nodeAnimOffsets);
    stepKinematicsTracks(this.rotationKinematics, dt, this.nodeAnimRotations);
    this.updatePatrols(doc);

    if (eyePos) {
      this.lastEyePos = [eyePos[0], eyePos[1], eyePos[2]];
      this.evaluateProximity(doc, eyePos, flyMode);
      if (!flyMode) {
        const hpBefore = this.playerHp;
        stepEncounterCombat(this.revealSpawned(doc), this, eyePos, dt);
        if (this.playerHp < hpBefore) this.recordDamageFeedback('enemy');
      }
    }
  }

  private stepPendingDelayedScripts(dtSec: number, doc: AstrolabeDocument): void {
    const queue = this.current.pendingDelayedScripts;
    if (queue.length === 0) return;
    const due: PendingDelayedScript[] = [];
    for (let i = queue.length - 1; i >= 0; i--) {
      const entry = queue[i]!;
      entry.remainingSec -= dtSec;
      if (entry.remainingSec <= 0) {
        due.push(entry);
        queue.splice(i, 1);
      }
    }
    due.reverse();
    for (const entry of due) {
      executeDelayedScriptRule(doc, this, entry);
    }
  }

  private stepDueTimers(doc: AstrolabeDocument): void {
    for (const node of Object.values(doc.nodes)) {
      for (let ci = 0; ci < node.components.length; ci++) {
        const comp = node.components[ci]!;
        if (comp.kind !== 'scriptRule' || comp.triggerEvent !== 'onTimer') continue;
        const timerKey = `${node.id}:${ci}`;
        if (this.firedTimers.has(timerKey)) continue;
        const delaySec = comp.delaySec ?? 0;
        // A rule with an unmet condition stays armed and is checked again on the next tick.
        if (this.current.stageElapsedSec >= delaySec && fireScriptRules(doc, this, 'onTimer', node.id, node.id, ci) > 0) {
          this.firedTimers.add(timerKey);
        }
      }
    }
  }

  private updatePatrols(doc: AstrolabeDocument): void {
    const inactive = this.inactiveEncounters(doc);
    for (const node of Object.values(doc.nodes)) {
      if (inactive.has(node.id)) {
        this.nodeAnimOffsets.delete(node.id);
        continue;
      }
      const enc = node.components.find((c) => c.kind === 'encounter') as EncounterComponent | undefined;
      if (enc?.patrolPathId) {
        if (this.encounterPositions.has(node.id)) continue;
        const pathNode = doc.nodes[enc.patrolPathId];
        const wp = pathNode?.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent | undefined;
        if (!wp || wp.points.length < 2) continue;
        const spawnedAt = this.current.spawnedAtSec.get(node.id);
        const routeTime = spawnedAt !== undefined ? Math.max(0, this.current.stageElapsedSec - spawnedAt) : this.patrolTimeSec;
        const sampled = sampleWaypointPatrol(wp, routeTime);
        this.nodeAnimOffsets.set(node.id, [
          sampled[0] - node.t[0],
          sampled[1] - node.t[1],
          sampled[2] - node.t[2],
        ]);
        continue;
      }
      const flat = node.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
      if (!flat?.npcProfile?.routeNodeId) continue;
      const pathNode = doc.nodes[flat.npcProfile.routeNodeId];
      const wp = pathNode?.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent | undefined;
      if (!wp || wp.points.length < 2) continue;
      const sampled = sampleWaypointPatrol(wp, this.patrolTimeSec);
      this.nodeAnimOffsets.set(node.id, [
        sampled[0] - node.t[0],
        sampled[1] - node.t[1],
        sampled[2] - node.t[2],
      ]);
    }
  }

  /** Evaluates Y-aware 3D triggers and nearby interactable loot, actionLinks, portals, or NPC flats without crossing floors. */
  evaluateProximity(doc: AstrolabeDocument, eyePos: Vec3, flyMode = false): void {
    this.lastEyePos = [eyePos[0], eyePos[1], eyePos[2]];
    const footY = eyePos[1] - 1.65;
    let bestInteract: { nodeId: string; prompt: string; dist: number; locked?: boolean; unlockable?: boolean } | null = null;

    for (const node of Object.values(doc.nodes)) {
      if (node.visible === false) continue;
      const dx = eyePos[0] - node.t[0];
      const dz = eyePos[2] - node.t[2];
      const dyFoot = Math.abs(footY - node.t[1]);
      const dist2D = Math.hypot(dx, dz);

      if (!flyMode && dist2D <= 2.5 && dyFoot <= 2.4 && (node.kind === 'exit' || node.components.some((c) => c.kind === 'exit'))) {
        const shut = node.components.some((c) => c.kind === 'portalLink' && c.lockKeyId) && !this.unlockedNodeIds.has(node.id);
        if (!shut) this.completeMatchingBeats(doc, 'exitUnlock', node.id);
      }

      for (const comp of node.components) {
        if (comp.kind === 'trigger') {
          const trig = comp as TriggerComponent;
          const isRepeatingTrap = trig.action.kind === 'trap' && (trig.action.duration ?? 0) > 0;
          if (trig.action.kind === 'trap') {
            if (this.playerHp <= 0) continue;
            const disarmId = trig.action.targetNodeId;
            if (disarmId && (this.activatedNodeIds.has(disarmId) || this.killedEncounterIds.has(disarmId))) continue;
          }
          if (isRepeatingTrap) {
            if (flyMode || this.current.trapCooldowns.has(node.id)) continue;
          } else if (this.triggeredIds.has(node.id)) {
            continue;
          } else if (trig.action.kind === 'trap' && flyMode) {
            continue;
          }
          const inside = trig.shape === 'sphere'
            ? Math.hypot(dx, dyFoot, dz) <= trig.radius + 0.4
            : dyFoot <= Math.max(1.8, trig.halfExtents[1] + 0.6) &&
              Math.abs(dx) <= trig.halfExtents[0] + 0.4 &&
              Math.abs(dz) <= trig.halfExtents[2] + 0.4;
          if (inside) {
            this.activateTriggerNode(doc, node.id, trig);
          }
        } else if (!flyMode && comp.kind === 'loot' && dyFoot <= 2.4 && dist2D <= 3.5 && !this.activatedNodeIds.has(node.id)) {
          const loot = comp as LootComponent;
          if (!bestInteract || dist2D < bestInteract.dist) {
            const lp = this.formatLockPrompt(node.id, 'Open', loot.containerName, { keyId: loot.keyId, lockLevel: loot.lockLevel });
            bestInteract = { nodeId: node.id, prompt: lp.prompt, dist: dist2D, locked: lp.locked, unlockable: lp.unlockable };
          }
        } else if (!flyMode && comp.kind === 'actionLink') {
          const al = comp as ActionLinkComponent;
          const teleportTarget =
            al.actionFlag === 0x0e && al.targetNodeId && al.targetNodeId !== node.id
              ? doc.nodes[al.targetNodeId]
              : undefined;
          if (teleportTarget) {
            const isWalkTrigger = al.triggerFlag === 0x01 || al.triggerFlag === 0x03;
            const alKey = typeof node.meta?.keyId === 'string' ? node.meta.keyId : undefined;
            if (isWalkTrigger && this.teleportCooldownSec <= 0 && dyFoot <= 1.8 && dist2D <= 1.35) {
              const lock = this.checkNodeLock(node.id, { keyId: alKey, lockLevel: al.lockLevel });
              if (lock.ok) {
                this.triggerTeleportAction(doc, node, teleportTarget, lock.usedKey);
                continue;
              }
            }
            if (dyFoot <= 2.4 && dist2D <= 3.5 && (!bestInteract || dist2D < bestInteract.dist)) {
              const lp = this.formatLockPrompt(node.id, 'Teleport ->', teleportTarget.name, { keyId: alKey, lockLevel: al.lockLevel });
              bestInteract = { nodeId: node.id, prompt: lp.prompt, dist: dist2D, locked: lp.locked, unlockable: lp.unlockable };
            }
          } else if (dyFoot <= 2.4 && dist2D <= 3.5 && !this.activatedNodeIds.has(node.id) && node.meta?.switchOnly !== true) {
            if (!bestInteract || dist2D < bestInteract.dist) {
              const alKey = typeof node.meta?.keyId === 'string' ? node.meta.keyId : undefined;
              const lp = this.formatLockPrompt(node.id, 'Activate', al.label ?? node.name, { keyId: alKey, lockLevel: al.lockLevel });
              bestInteract = { nodeId: node.id, prompt: lp.prompt, dist: dist2D, locked: lp.locked, unlockable: lp.unlockable };
            }
          }
        } else if (!flyMode && comp.kind === 'portalLink' && dyFoot <= 2.4 && dist2D <= 3.5) {
          const portal = comp as PortalLinkComponent;
          const verb = /^enter\b/i.test(node.name) ? '' : 'Enter';
          const lp = this.formatLockPrompt(node.id, verb, node.name, { keyId: portal.lockKeyId });
          if (!bestInteract || dist2D < bestInteract.dist) {
            bestInteract = { nodeId: node.id, prompt: lp.prompt, dist: dist2D, locked: lp.locked, unlockable: lp.unlockable };
          }
        } else if (!flyMode && comp.kind === 'flat') {
          const flat = comp as FlatComponent;
          if (!flat.npcProfile) continue;
          const npcPos = getNodeWorldPos(node, this.nodeAnimOffsets);
          const npcDist2D = Math.hypot(eyePos[0] - npcPos[0], eyePos[2] - npcPos[2]);
          const npcDyFoot = Math.abs(footY - npcPos[1]);
          if (npcDyFoot <= 2.4 && npcDist2D <= NPC_INTERACT_RANGE_M && (!bestInteract || npcDist2D < bestInteract.dist)) {
            const prompt = this.itemDeliveryPrompt(doc, node.id, flat.npcProfile.name) ?? `Talk to ${flat.npcProfile.name}`;
            bestInteract = { nodeId: node.id, prompt, dist: npcDist2D };
          }
        }
      }
      if (!flyMode && dyFoot <= 2.4 && dist2D <= 3.5 && !this.activatedNodeIds.has(node.id)) {
        const hasClaimed = node.components.some((c) => c.kind === 'loot' || c.kind === 'actionLink' || c.kind === 'portalLink' || (c.kind === 'flat' && c.npcProfile));
        if (!hasClaimed) {
          const isSwitch = Object.values(doc.nodes).some((r) => r.components.some((rc) => rc.kind === 'scriptRule' && rc.triggerEvent === 'onInteract' && rc.sourceNodeId === node.id));
          if (isSwitch && (!bestInteract || dist2D < bestInteract.dist)) {
            const swLabel = typeof node.meta?.switchLabel === 'string' ? node.meta.switchLabel : `Use ${node.name}`;
            bestInteract = { nodeId: node.id, prompt: swLabel, dist: dist2D };
          }
        }
      }
    }

    this.nearestInteractable = bestInteract
      ? {
          nodeId: bestInteract.nodeId,
          prompt: bestInteract.prompt,
          ...(bestInteract.locked ? { locked: true } : {}),
          ...(bestInteract.unlockable ? { unlockable: true } : {}),
        }
      : null;
  }

  private activateTriggerNode(doc: AstrolabeDocument, nodeId: string, trig: TriggerComponent): string {
    const node = doc.nodes[nodeId];
    for (const n of Object.values(doc.nodes)) {
      for (const comp of n.components) {
        if (comp.kind !== 'scenarioBeat' || comp.targetNodeId !== nodeId) continue;
        if (comp.requiredKeyId && !this.collectedKeys.has(comp.requiredKeyId)) {
          const hint = `Requires key '${comp.requiredKeyId}' to activate ${node?.name ?? nodeId}.`;
          this.setMessage(hint, 4.0);
          return hint;
        }
      }
    }
    const targetId = trig.action.targetNodeId;
    if (trig.action.kind === 'portal' && targetId) {
      const targetPortal = doc.nodes[targetId]?.components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
      const lock = this.checkNodeLock(targetId, { keyId: targetPortal?.lockKeyId });
      if (!lock.ok) {
        const hint = `Requires key '${targetPortal?.lockKeyId}' to enter ${doc.nodes[targetId]?.name ?? targetId}.`;
        this.setMessage(hint, 4.0);
        return hint;
      }
      if (lock.usedKey) {
        this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'unlock', nodeId: targetId, value: targetPortal?.lockKeyId });
        fireScriptRules(doc, this, 'onKeyUsed', targetId);
      }
    }
    if (trig.action.kind === 'trap') {
      if (this.playerHp <= 0) return 'Player is already at 0 HP.';
      const disarmId = trig.action.targetNodeId;
      if (disarmId && (this.activatedNodeIds.has(disarmId) || this.killedEncounterIds.has(disarmId))) {
        return `Trap ${node?.name ?? nodeId} is disarmed.`;
      }
    }
    const isRepeatingTrap = trig.action.kind === 'trap' && (trig.action.duration ?? 0) > 0;
    if (isRepeatingTrap) {
      this.current.trapCooldowns.set(nodeId, Math.max(1.0, trig.action.duration!));
    } else {
      this.triggeredIds.add(nodeId);
    }
    let msg = trig.action.message ?? `Triggered ${node?.name ?? nodeId}`;
    if (trig.action.kind === 'door' && targetId && doc.nodes[targetId]) {
      activateNode(doc, this, targetId);
    } else if (trig.action.kind === 'trap') {
      const dmg = Math.max(1, Math.round(Math.abs(trig.action.magnitude ?? 15)));
      this.playerHp = Math.max(0, this.playerHp - dmg);
      this.recordDamageFeedback(node?.name ?? 'trap');
      msg = trig.action.message ?? `Trap dealt ${dmg} damage (${this.playerHp}/${this.playerMaxHp} HP).`;
      this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'damage', nodeId, value: `trap:${dmg}` });
    } else if (trig.action.kind === 'portal' && targetId) {
      const targetPortal = doc.nodes[targetId]?.components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
      this.pendingPortal = {
        sourceNodeId: nodeId,
        targetStageId: targetPortal?.targetStageId ?? targetId,
        targetSpawnTag: targetPortal?.targetSpawnTag,
        portalKind: targetPortal?.portalKind ?? 'teleporter',
      };
    }
    this.setMessage(msg, 5.0);
    this.messages.push(msg);
    this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'trigger', nodeId, value: msg });
    fireScriptRules(doc, this, 'onEnter', nodeId);
    this.completeMatchingBeats(doc, 'objective', nodeId);
    return msg;
  }

  interact(doc: AstrolabeDocument, explicitNodeId?: string): boolean {
    const targetId = explicitNodeId ?? this.nearestInteractable?.nodeId;
    if (!targetId) return false;
    const node = doc.nodes[targetId];
    if (!node) return false;

    const loot = node.components.find((c) => c.kind === 'loot') as LootComponent | undefined;
    if (loot) {
      const lock = this.checkNodeLock(node.id, { keyId: loot.keyId, lockLevel: loot.lockLevel });
      if (!lock.ok) {
        this.setMessage(`Locked container (${loot.containerName}). ${lock.message}`);
        return false;
      }
      const usedKey = lock.usedKey;
      this.activatedNodeIds.add(node.id);
      const rewards: string[] = [];
      if (loot.grantsKeyId) {
        this.collectedKeys.add(loot.grantsKeyId);
        rewards.push(`key '${loot.grantsKeyId}'`);
      }
      if (loot.grantsItem) {
        const created = createItemsFromSpec(loot.grantsItem, `loot:${node.id}:${this.eventLog.length}`);
        this.inventory.push(...created);
        rewards.push(...created.map((c) => c.name));
      }
      if (typeof loot.grantsGold === 'number' && loot.grantsGold > 0) {
        this.addGold(loot.grantsGold);
        rewards.push(`${Math.round(loot.grantsGold)}g`);
      }
      const msg = rewards.length > 0
        ? `Collected ${rewards.join(', ')} from ${loot.containerName}.`
        : `Searched ${loot.containerName} (${loot.lootTable}).`;
      this.setMessage(msg);
      this.messages.push(msg);
      this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'loot', nodeId: node.id, value: msg });
      if (usedKey) {
        this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'unlock', nodeId: node.id, value: loot.keyId ?? `lock:${loot.lockLevel ?? 0}` });
        fireScriptRules(doc, this, 'onKeyUsed', node.id);
      }
      fireScriptRules(doc, this, 'onInteract', node.id);
      this.completeMatchingBeats(doc, 'objective', node.id);
      return true;
    }

    const al = node.components.find((c) => c.kind === 'actionLink') as ActionLinkComponent | undefined;
    if (al) {
      const alKey = typeof node.meta?.keyId === 'string' ? node.meta.keyId : undefined;
      const lock = this.checkNodeLock(node.id, { keyId: alKey, lockLevel: al.lockLevel });
      if (!lock.ok) {
        this.setMessage(`Locked mechanism (${node.name}). ${lock.message}`);
        return false;
      }
      const usedKey = lock.usedKey;
      const teleportTarget =
        al.actionFlag === 0x0e && al.targetNodeId && al.targetNodeId !== node.id
          ? doc.nodes[al.targetNodeId]
          : undefined;
      if (teleportTarget) {
        this.triggerTeleportAction(doc, node, teleportTarget, usedKey);
        return true;
      }

      if (node.meta?.switchOnly === true) return false;
      if (isActionChainPlaying(doc, this, node.id)) return false;
      activateNode(doc, this, node.id, { pull: true });

      const msg = `Activated ${al.label ?? node.name}.`;
      this.setMessage(msg);
      this.messages.push(msg);
      this.eventLog.push({
        timeSec: Number(this.elapsedSec.toFixed(3)),
        event: 'interact',
        nodeId: node.id,
        targetNodeId: al.targetNodeId,
        value: msg,
      });
      if (usedKey) {
        this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'unlock', nodeId: node.id, value: `lock:${al.lockLevel ?? 0}` });
        fireScriptRules(doc, this, 'onKeyUsed', node.id);
      }
      fireScriptRules(doc, this, 'onInteract', node.id);
      this.completeMatchingBeats(doc, 'unlockGate', al.targetNodeId ?? node.id);
      return true;
    }

    const portal = node.components.find((c) => c.kind === 'portalLink') as PortalLinkComponent | undefined;
    if (portal) {
      const lock = this.checkNodeLock(node.id, { keyId: portal.lockKeyId });
      if (!lock.ok) {
        this.setMessage(`Locked portal (${node.name}). ${lock.message}`);
        return false;
      }
      if (lock.usedKey) {
        this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'unlock', nodeId: node.id, value: portal.lockKeyId ?? 'key' });
        fireScriptRules(doc, this, 'onKeyUsed', node.id);
      }
      this.pendingPortal = {
        sourceNodeId: node.id,
        targetStageId: portal.targetStageId,
        targetSpawnTag: portal.targetSpawnTag,
        portalKind: portal.portalKind,
      };
      const msg = `Entering ${node.name}...`;
      this.setMessage(msg);
      this.messages.push(msg);
      this.eventLog.push({
        timeSec: Number(this.elapsedSec.toFixed(3)),
        event: 'portal',
        nodeId: node.id,
        value: portal.targetStageId,
      });
      fireScriptRules(doc, this, 'onInteract', node.id);
      this.completeMatchingBeats(doc, 'exitUnlock', node.id);
      return true;
    }

    const flat = node.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
    if (flat?.npcProfile) {
      if (flat.npcProfile.dialogueNodes && flat.npcProfile.dialogueNodes.length > 0) {
        const evalState = { collectedKeys: this.collectedKeys, completedBeats: this.beatsFor(doc), inventory: this.inventory, playerGold: this.playerGold };
        let dlg = buildActiveDialogueState(node.id, flat.npcProfile, undefined, evalState);
        this.activeDialogue = dlg;
        const text = dlg ? `${flat.npcProfile.name}: ${dlg.text}` : `${flat.npcProfile.name} nods silently.`;
        this.setMessage(text, 6.0);
        this.messages.push(text);
        this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'npc', nodeId: node.id, value: text });
        fireScriptRules(doc, this, 'onInteract', node.id);
        // Rules may grant keys or beats that open choices, so the overlay is built again.
        evalState.completedBeats = this.beatsFor(doc);
        dlg = buildActiveDialogueState(node.id, flat.npcProfile, undefined, evalState);
        this.activeDialogue = dlg;
        return true;
      }
      if (flat.npcProfile.shopProfile) {
        fireScriptRules(doc, this, 'onInteract', node.id);
        this.openShop(doc, node.id);
        return true;
      }
      const lines = selectNpcDialogueLines(flat.npcProfile, {
        collectedKeys: this.collectedKeys,
        completedBeats: this.beatsFor(doc),
        killedEncounterIds: this.killedEncounterIds,
      });
      const text =
        lines.length > 0
          ? `${flat.npcProfile.name}: ${lines.join(' ')}`
          : `${flat.npcProfile.name} nods silently.`;
      this.setMessage(text, 6.0);
      this.messages.push(text);
      this.eventLog.push({
        timeSec: Number(this.elapsedSec.toFixed(3)),
        event: 'npc',
        nodeId: node.id,
        value: text,
      });
      fireScriptRules(doc, this, 'onInteract', node.id);
      return true;
    }

    const switchFired = Object.values(doc.nodes).some((r) => r.components.some((rc) => rc.kind === 'scriptRule' && rc.triggerEvent === 'onInteract' && rc.sourceNodeId === node.id));
    if (switchFired) {
      this.activatedNodeIds.add(node.id);
      const swLabel = typeof node.meta?.switchLabel === 'string' ? node.meta.switchLabel : `Used ${node.name}.`;
      this.setMessage(swLabel);
      this.messages.push(swLabel);
      this.eventLog.push({ timeSec: Number(this.elapsedSec.toFixed(3)), event: 'interact', nodeId: node.id, value: swLabel });
      fireScriptRules(doc, this, 'onInteract', node.id);
      return true;
    }

    return false;
  }

  /** Selects an option in the active branching NPC dialogue tree. */
  selectDialogueChoice(doc: AstrolabeDocument, choiceIndex: number): boolean {
    return applyDialogueChoice(doc, this, choiceIndex);
  }

  /** Closes any active branching NPC dialogue overlay. */
  closeDialogue(): void {
    this.activeDialogue = null;
  }

  /** Opens a merchant NPC's shop overlay (showing locked state if its key or beat is unmet). */
  openShop = (doc: AstrolabeDocument, npcNodeId: string): boolean => {
    const npcNode = doc.nodes[npcNodeId];
    const flat = npcNode?.components.find((c) => c.kind === 'flat') as FlatComponent | undefined;
    if (!flat?.npcProfile?.shopProfile) return false;
    const state = buildActiveShopState(npcNodeId, flat.npcProfile, {
      collectedKeys: this.collectedKeys,
      completedBeats: this.beatsFor(doc),
      playerGold: this.playerGold,
      purchasedShopCounts: this.purchasedShopCounts,
    });
    this.activeShop = state;
    if (state && !state.unlocked && state.lockedReason) {
      this.setMessage(state.lockedReason, 4.0);
      this.messages.push(state.lockedReason);
    }
    return Boolean(state);
  };

  /** Purchases one item from the currently open merchant shop. */
  buyShopItem(doc: AstrolabeDocument, itemId: string): ShopPurchaseResult {
    return purchaseShopItem(doc, this, itemId);
  }

  /** Closes any open merchant shop overlay. */
  closeShop(): void {
    this.activeShop = null;
  }

  /** The document as this run shows it, with spawned hidden encounters visible. */
  revealSpawned(doc: AstrolabeDocument): AstrolabeDocument {
    return revealSpawnedEncounters(doc, this.spawnedNodeIds);
  }

  /** Encounters that are killed or still waiting for a spawn action. */
  inactiveEncounters(doc: AstrolabeDocument): Set<string> {
    return inactiveEncounterIds(doc, this.killedEncounterIds, this.spawnedNodeIds);
  }

  /** Authoring-preview debug action: marks an encounter defeated, drops its key, and fires onKill rules. */
  simulateKill(
    doc: AstrolabeDocument,
    encounterNodeId?: string,
    nearPos?: Vec3,
  ): { ok: boolean; nodeId?: string; enemyName?: string; droppedKey?: string } {
    const inactive = this.inactiveEncounters(doc);
    const alive = Object.values(doc.nodes).filter(
      (n) => !inactive.has(n.id) && n.components.some((c) => c.kind === 'encounter'),
    );
    const chosen = encounterNodeId
      ? alive.find((n) => n.id === encounterNodeId)
      : pickClosestOrFirst(alive, nearPos);
    if (!chosen) {
      this.setMessage('No active encounters left to defeat.');
      return { ok: false };
    }

    const enc = chosen.components.find((c) => c.kind === 'encounter') as EncounterComponent;
    this.killedEncounterIds.add(chosen.id);
    this.nodeAnimOffsets.delete(chosen.id);
    this.encounterHp.delete(chosen.id);
    this.encounterPositions.delete(chosen.id);
    this.attackCooldowns.delete(chosen.id);

    let droppedKey: string | undefined;
    if (enc.dropsKeyId) {
      droppedKey = enc.dropsKeyId;
      this.collectedKeys.add(droppedKey);
    }
    const droppedGold = typeof enc.dropsGold === 'number' && enc.dropsGold > 0 ? Math.round(enc.dropsGold) : 0;
    if (droppedGold > 0) this.addGold(droppedGold);

    const extras: string[] = [];
    if (droppedKey) extras.push(`dropped key '${droppedKey}'`);
    if (droppedGold > 0) extras.push(`+${droppedGold}g`);
    const msg = extras.length > 0
      ? `Defeated ${enc.displayName ?? enc.enemyName} (${extras.join(', ')}).`
      : `Defeated ${enc.displayName ?? enc.enemyName}.`;
    this.setMessage(msg, 5.0);
    this.messages.push(msg);
    this.eventLog.push({
      timeSec: Number(this.elapsedSec.toFixed(3)),
      event: 'kill',
      nodeId: chosen.id,
      value: droppedKey,
    });
    fireScriptRules(doc, this, 'onKill', chosen.id);
    this.completeMatchingBeats(doc, 'bossDefeat', chosen.id);
    return { ok: true, nodeId: chosen.id, enemyName: enc.displayName ?? enc.enemyName, droppedKey };
  }

  /** Attacks the closest living encounter within 4.0m (or closest overall when nearPos is omitted). */
  attackNearestEncounter(
    doc: AstrolabeDocument,
    nearPos?: Vec3,
    damage = 25,
  ): {
    ok: boolean;
    nodeId?: string;
    enemyName?: string;
    remainingHp?: number;
    killed?: boolean;
    droppedKey?: string;
  } {
    const chosen = findAttackTarget(
      this.revealSpawned(doc),
      this.inactiveEncounters(doc),
      this.encounterPositions,
      this.nodeAnimOffsets,
      nearPos,
      this.lastEyePos,
    );
    if (!chosen) {
      this.setMessage('No enemy in range.');
      return { ok: false };
    }

    const enc = chosen.components.find((c) => c.kind === 'encounter') as EncounterComponent;
    const maxHp = enc.hp ?? DEFAULT_ENEMY_HP;
    const currentHp = this.encounterHp.get(chosen.id) ?? maxHp;
    const remainingHp = Math.max(0, currentHp - damage);
    const enemyName = enc.displayName ?? enc.enemyName;
    this.encounterHp.set(chosen.id, remainingHp);

    this.eventLog.push({
      timeSec: Number(this.elapsedSec.toFixed(3)),
      event: 'attack',
      nodeId: chosen.id,
      value: `${damage} dmg (${remainingHp}/${maxHp} HP)`,
    });

    if (remainingHp <= 0) {
      const killRes = this.simulateKill(doc, chosen.id, nearPos);
      return {
        ok: true,
        nodeId: chosen.id,
        enemyName,
        remainingHp: 0,
        killed: killRes.ok,
        droppedKey: killRes.droppedKey,
      };
    }

    const msg = `Hit ${enemyName} for ${damage} (${remainingHp}/${maxHp} HP).`;
    this.setMessage(msg, 3.0);
    this.messages.push(msg);
    return { ok: true, nodeId: chosen.id, enemyName, remainingHp, killed: false };
  }

  /** Authoring-preview debug action: fires the nearest unfired trigger or next unfired onTimer script. */
  simulateTrigger(
    doc: AstrolabeDocument,
    triggerNodeId?: string,
    nearPos?: Vec3,
  ): { ok: boolean; nodeId?: string; kind?: 'trigger' | 'onTimer'; message?: string } {
    const unfiredTriggers = Object.values(doc.nodes).filter(
      (n) => !this.triggeredIds.has(n.id) && !this.current.trapCooldowns.has(n.id) && n.components.some((c) => c.kind === 'trigger'),
    );
    const chosenTrig = triggerNodeId
      ? unfiredTriggers.find((n) => n.id === triggerNodeId)
      : pickClosestOrFirst(unfiredTriggers, nearPos);
    if (chosenTrig) {
      const trig = chosenTrig.components.find((c) => c.kind === 'trigger') as TriggerComponent;
      const message = this.activateTriggerNode(doc, chosenTrig.id, trig);
      return { ok: true, nodeId: chosenTrig.id, kind: 'trigger', message };
    }

    const unfiredTimers = Object.values(doc.nodes).filter(
      (n) => n.components.some((c, ci) => c.kind === 'scriptRule' && c.triggerEvent === 'onTimer' && !this.firedTimers.has(`${n.id}:${ci}`)),
    );
    const chosenTimer = triggerNodeId
      ? unfiredTimers.find((n) => n.id === triggerNodeId)
      : pickClosestOrFirst(unfiredTimers, nearPos);
    if (chosenTimer) {
      chosenTimer.components.forEach((c, ci) => {
        if (c.kind !== 'scriptRule' || c.triggerEvent !== 'onTimer' || this.firedTimers.has(`${chosenTimer.id}:${ci}`)) return;
        this.firedTimers.add(`${chosenTimer.id}:${ci}`);
        fireScriptRules(doc, this, 'onTimer', chosenTimer.id, chosenTimer.id, ci);
      });
      return { ok: true, nodeId: chosenTimer.id, kind: 'onTimer', message: this.activeMessage ?? `Triggered timer ${chosenTimer.name}` };
    }

    this.setMessage('No unfired triggers or timers remaining.');
    return { ok: false };
  }

  /** Evaluates active liquid overlap, logs entry events, and applies accumulated hazard DPS ticks. */
  stepLiquids(
    liquids: readonly StageLiquidPlane[],
    footPos: Vec3,
    dtSec: number,
  ): { inLiquid: LiquidState | null; damageApplied: number } {
    const dt = Math.max(0, Number.isFinite(dtSec) ? dtSec : 0);
    const nextLiquid = evaluatePlayerLiquidState(liquids, footPos);
    this.currentLiquid = nextLiquid;

    if (!nextLiquid) {
      this.activeLiquidKey = null;
      this.liquidDamageAccum = 0;
      return { inLiquid: null, damageApplied: 0 };
    }

    if (nextLiquid.key !== this.activeLiquidKey) {
      this.activeLiquidKey = nextLiquid.key;
      this.liquidDamageAccum = 0;
      this.eventLog.push({
        timeSec: Number(this.elapsedSec.toFixed(3)),
        event: 'liquid',
        nodeId: nextLiquid.key,
        value:
          nextLiquid.damagePerSec > 0
            ? `enter:${nextLiquid.kind}:${nextLiquid.damagePerSec}`
            : `enter:${nextLiquid.kind}`,
      });
    }

    let damageApplied = 0;
    if (nextLiquid.damagePerSec > 0 && this.playerHp > 0 && dt > 0) {
      this.liquidDamageAccum += nextLiquid.damagePerSec * dt;
      const wholeDamage = Math.floor(this.liquidDamageAccum + 1e-9);
      if (wholeDamage > 0) {
        this.liquidDamageAccum = Math.max(0, this.liquidDamageAccum - wholeDamage);
        const prevHp = this.playerHp;
        const nextHp = Math.max(0, prevHp - wholeDamage);
        damageApplied = prevHp - nextHp;
        this.playerHp = nextHp;
        if (damageApplied > 0) this.recordDamageFeedback(nextLiquid.kind);
        if (nextHp === 0) this.liquidDamageAccum = 0;

        const kindLabel = `${nextLiquid.kind[0]!.toUpperCase()}${nextLiquid.kind.slice(1)}`;
        const msg =
          nextHp <= 0
            ? `Defeated by ${nextLiquid.kind}. Reset to try again.`
            : `${kindLabel} damaged you for ${damageApplied} (${nextHp}/${this.playerMaxHp} HP).`;
        this.setMessage(msg, nextHp <= 0 ? 6.0 : 3.0);
        this.messages.push(msg);
        this.eventLog.push({
          timeSec: Number(this.elapsedSec.toFixed(3)),
          event: 'damage',
          nodeId: nextLiquid.key,
          value: `${nextLiquid.kind}:${damageApplied}`,
        });
      }
    } else if (this.playerHp <= 0) {
      this.liquidDamageAccum = 0;
    }

    return { inLiquid: this.currentLiquid, damageApplied };
  }

  /** Evaluates active ambient zones, logs a zone event on entering a new primary zone, and returns the blended state. */
  stepAmbientZones(zones: readonly StageAmbientZone[], playerPos: Vec3): ActiveAmbientZoneState {
    const nextZone = evaluateAmbientZones(zones, playerPos);
    this.currentZone = nextZone.primaryKey ? nextZone : null;

    if (!nextZone.primaryKey) {
      this.activeZoneKey = null;
      return nextZone;
    }

    if (nextZone.primaryKey !== this.activeZoneKey) {
      this.activeZoneKey = nextZone.primaryKey;
      this.eventLog.push({
        timeSec: Number(this.elapsedSec.toFixed(3)),
        event: 'zone',
        nodeId: nextZone.primaryKey,
        value: nextZone.musicTrack ?? nextZone.ambientSound ?? `enter:${nextZone.primaryKey}`,
      });
    }

    return nextZone;
  }

  snapshotHud(doc: AstrolabeDocument, flyMode: boolean, pointerLocked: boolean): SimulationHudState {
    const inactive = this.inactiveEncounters(doc);
    const hasAliveEncounter = Object.values(doc.nodes).some(
      (n) => !inactive.has(n.id) && n.components.some((c) => c.kind === 'encounter'),
    );
    const hasUnfiredTrigger = Object.values(doc.nodes).some(
      (n) =>
        (!this.triggeredIds.has(n.id) && n.components.some((c) => c.kind === 'trigger')) ||
        n.components.some((c, ci) => c.kind === 'scriptRule' && c.triggerEvent === 'onTimer' && !this.firedTimers.has(`${n.id}:${ci}`)),
    );
    const combatHud = computeCombatHudState(this.revealSpawned(doc), {
      eyePos: this.lastEyePos,
      flyMode,
      killedEncounterIds: inactive,
      encounterHp: this.encounterHp,
      encounterPositions: this.encounterPositions,
      nodeAnimOffsets: this.nodeAnimOffsets,
    });
    return {
      flyMode,
      pointerLocked,
      keys: [...this.collectedKeys],
      completedBeats: [...this.beatsFor(doc)],
      killedCount: this.killedEncounterIds.size,
      prompt: this.nearestInteractable?.prompt ?? null,
      promptLocked: Boolean(this.nearestInteractable?.locked),
      promptUnlockable: Boolean(this.nearestInteractable?.unlockable),
      damageFlash: Number(Math.min(1, this.damageFlashSec / 0.55).toFixed(3)),
      lastDamageSource: this.lastDamageSource,
      message: this.activeMessage,
      canSimulateKill: hasAliveEncounter,
      canSimulateTrigger: hasUnfiredTrigger,
      playerHp: this.playerHp,
      playerMaxHp: this.playerMaxHp,
      playerGold: this.playerGold,
      inventory: this.inventory.map((it) => ({
        name: it.name,
        count: Math.max(1, it.count ?? 1),
        ...(it.itemId ? { itemId: it.itemId } : {}),
      })),
      activeCombatant: combatHud.activeCombatant,
      canAttack: combatHud.canAttack,
      inLiquid: this.currentLiquid ? { ...this.currentLiquid } : null,
      activeZone: this.currentZone?.primaryKey
        ? {
            key: this.currentZone.primaryKey,
            weight: this.currentZone.weight,
            ...(this.currentZone.ambientSound ? { ambientSound: this.currentZone.ambientSound } : {}),
            ...(this.currentZone.musicTrack ? { musicTrack: this.currentZone.musicTrack } : {}),
            ...(this.currentZone.fogOverride
              ? { fogColor: [...this.currentZone.fogOverride.color] as Vec3, fogDensity: this.currentZone.fogOverride.density }
              : {}),
          }
        : null,
      activeDialogue: this.activeDialogue,
      activeShop: this.activeShop,
      questJournal: buildQuestJournalState(doc, this.beatsFor(doc), this.collectedKeys),
    };
  }
}
