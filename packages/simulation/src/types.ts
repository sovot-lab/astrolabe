import type { LiquidKind, PortalLinkComponent, ScriptRuleAction, ScriptRuleComponent, Vec3 } from '@astrolabe/core';
import type { ActiveDialogueState } from './dialogue.ts';
import type { SimInventoryItem } from './itemMatch.ts';
import type { QuestJournalSnapshot } from './questJournal.ts';
import type { ActiveShopState } from './shop.ts';

export interface KinematicsTrack {
  nodeId: string;
  from: Vec3;
  to: Vec3;
  elapsedSec: number;
  durationSec: number;
}

export interface PendingDelayedScript {
  ruleNodeId: string;
  componentIndex: number;
  event: ScriptRuleComponent['triggerEvent'];
  sourceNodeId?: string;
  remainingSec: number;
}

export interface SimulationEventRecord {
  timeSec: number;
  event: ScriptRuleComponent['triggerEvent'] | 'loot' | 'interact' | 'kill' | 'trigger' | 'unlock' | 'portal' | 'teleport' | 'attack' | 'damage' | 'npc' | 'shop' | 'liquid' | 'zone';
  nodeId: string;
  actionType?: ScriptRuleAction['type'];
  targetNodeId?: string;
  value?: string;
}

export interface PortalTransitionRequest {
  sourceNodeId: string;
  targetStageId: string;
  targetSpawnTag?: string;
  portalKind: PortalLinkComponent['portalKind'];
}

export interface TeleportRequest {
  sourceNodeId: string;
  targetNodeId: string;
  targetPos: Vec3;
  label: string;
}

export interface PortalTransitionRecord {
  fromStageId: string;
  toStageId: string;
  portalNodeId: string;
  portalKind: PortalLinkComponent['portalKind'];
  targetSpawnTag?: string;
}

export interface SimulationHudState {
  flyMode: boolean;
  pointerLocked: boolean;
  grounded?: boolean;
  keys: string[];
  completedBeats: string[];
  killedCount: number;
  prompt: string | null;
  promptLocked?: boolean;
  promptUnlockable?: boolean;
  damageFlash?: number;
  lastDamageSource?: string | null;
  message: string | null;
  canSimulateKill: boolean;
  canSimulateTrigger: boolean;
  playerHp?: number;
  playerMaxHp?: number;
  playerGold?: number;
  inventory?: Array<{ name: string; count: number; itemId?: string }>;
  activeCombatant?: {
    nodeId: string;
    name: string;
    hp: number;
    maxHp: number;
    behavior: string;
  } | null;
  canAttack?: boolean;
  inLiquid?: {
    key: string;
    kind: LiquidKind;
    submerged: boolean;
    swimmable: boolean;
    damagePerSec: number;
  } | null;
  activeZone?: {
    key: string;
    weight: number;
    ambientSound?: string;
    musicTrack?: string;
    fogColor?: Vec3;
    fogDensity?: number;
  } | null;
  activeDialogue?: ActiveDialogueState | null;
  activeShop?: ActiveShopState | null;
  questJournal?: QuestJournalSnapshot;
}

export interface PlaythroughStep {
  kind: 'spawn' | 'moveTo' | 'wait' | 'interact' | 'talk' | 'talkChoice' | 'buy' | 'kill' | 'trigger';
  nodeId?: string;
  pos?: Vec3;
  seconds?: number;
  choiceIndex?: number;
  itemId?: string;
}

export interface PlaythroughReport {
  ok: boolean;
  stepsExecuted: number;
  keysCollected: string[];
  completedBeats: string[];
  activatedNodeIds: string[];
  unlockedNodeIds: string[];
  killedEncounterIds: string[];
  triggeredIds: string[];
  spawnedNodeIds: string[];
  /** The player's items when the run ends. */
  inventory?: SimInventoryItem[];
  playerGold?: number;
  messages: string[];
  eventLog: SimulationEventRecord[];
  kinematicsFinalOffsets: Record<string, Vec3>;
  hasSpawn: boolean;
  hasExit: boolean;
}

export interface MultiStagePlaythroughReport {
  ok: boolean;
  entryStageId: string;
  visitedStageIds: string[];
  transitions: PortalTransitionRecord[];
  perStage: Record<string, PlaythroughReport>;
  keysCollected: string[];
  completedBeats: string[];
  inventory?: SimInventoryItem[];
  playerGold?: number;
  blockedPortals: Array<{ stageId: string; nodeId: string; missingKeyId: string }>;
}
