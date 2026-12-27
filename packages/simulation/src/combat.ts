import type {
  AstrolabeDocument,
  DocNode,
  EncounterComponent,
  FlatComponent,
  Vec3,
} from '@astrolabe/core';
import type { SimulationEventRecord, SimulationHudState } from './types.ts';

export const DEFAULT_PLAYER_MAX_HP = 100;
export const DEFAULT_ENEMY_HP = 30;
export const DEFAULT_ENEMY_SPEED = 2.2;
export const DEFAULT_MELEE_DAMAGE = 8;
export const AMBUSH_SPEED_MULTIPLIER = 1.15;
export const RUSH_SPEED_MULTIPLIER = 1.35;
export const MELEE_RANGE_M = 2.4;
export const MELEE_STOP_DIST_M = 1.1;
export const MELEE_COOLDOWN_SEC = 1.2;
export const ATTACK_RANGE_M = 4.0;
export const NPC_INTERACT_RANGE_M = 3.5;
export const COMBAT_VERTICAL_BAND_M = 3.5;

const PLAYER_EYE_HEIGHT_M = 1.65;
const COOLDOWN_EPSILON = 1e-6;

export type NpcProfile = NonNullable<FlatComponent['npcProfile']>;

export interface NpcDialogueState {
  collectedKeys: ReadonlySet<string>;
  completedBeats: ReadonlySet<string>;
  killedEncounterIds: ReadonlySet<string>;
}

export interface CombatStepContext {
  elapsedSec: number;
  playerHp: number;
  playerMaxHp: number;
  killedEncounterIds: ReadonlySet<string>;
  spawnedNodeIds?: ReadonlySet<string>;
  encounterPositions: Map<string, Vec3>;
  attackCooldowns: Map<string, number>;
  nodeAnimOffsets: Map<string, Vec3>;
  eventLog: SimulationEventRecord[];
  messages: string[];
  setMessage: (text: string, durationSec?: number) => void;
}

export interface CombatHudOptions {
  eyePos: Vec3 | null;
  flyMode: boolean;
  killedEncounterIds: ReadonlySet<string>;
  encounterHp: ReadonlyMap<string, number>;
  encounterPositions: ReadonlyMap<string, Vec3>;
  nodeAnimOffsets: ReadonlyMap<string, Vec3>;
}

/**
 * Encounters that take no part in combat: the killed ones, plus those a script `spawn` action targets
 * and has not spawned yet.
 */
export function inactiveEncounterIds(
  doc: AstrolabeDocument,
  killed: ReadonlySet<string>,
  spawned: ReadonlySet<string> = new Set(),
): Set<string> {
  const out = new Set(killed);
  for (const node of Object.values(doc.nodes)) {
    for (const comp of node.components) {
      if (comp.kind === 'scriptRule') {
        for (const act of comp.actions) {
          if (act.type !== 'spawn' || !act.targetNodeId || spawned.has(act.targetNodeId)) continue;
          if (doc.nodes[act.targetNodeId]?.components.some((c) => c.kind === 'encounter')) out.add(act.targetNodeId);
        }
      } else if (comp.kind === 'flat' && comp.npcProfile?.dialogueNodes) {
        for (const dn of comp.npcProfile.dialogueNodes) {
          for (const ch of dn.choices) {
            if (!ch.spawnNodeId || spawned.has(ch.spawnNodeId)) continue;
            if (doc.nodes[ch.spawnNodeId]?.components.some((c) => c.kind === 'encounter')) out.add(ch.spawnNodeId);
          }
        }
      }
    }
  }
  return out;
}

const revealedViews = new WeakMap<AstrolabeDocument, { sig: string; view: AstrolabeDocument }>();

/** The document with hidden encounters that a `spawn` action has spawned made visible. */
export function revealSpawnedEncounters(doc: AstrolabeDocument, spawned: ReadonlySet<string>): AstrolabeDocument {
  const ids = [...spawned].filter((id) => {
    const node = doc.nodes[id];
    return node?.visible === false && node.components.some((c) => c.kind === 'encounter');
  });
  if (ids.length === 0) return doc;
  const sig = ids.join('\n');
  const cached = revealedViews.get(doc);
  // The same view object comes back each frame, so the renderer does not rebuild its scene.
  if (cached?.sig === sig) return cached.view;
  const nodes = { ...doc.nodes };
  for (const id of ids) nodes[id] = { ...nodes[id]!, visible: true };
  const view = { ...doc, nodes };
  revealedViews.set(doc, { sig, view });
  return view;
}

/** Returns the horizontal aggro radius in meters for an encounter behavior or explicit override. */
export function getAggroRadius(behavior?: EncounterComponent['behavior'], aggroRadius?: number): number {
  if (typeof aggroRadius === 'number' && Number.isFinite(aggroRadius) && aggroRadius > 0) {
    return aggroRadius;
  }
  switch (behavior) {
    case 'rush':
      return 64.0;
    case 'patrol':
      return 7.5;
    case 'ambush':
      return 4.5;
    case 'boss':
      return 10.0;
    case 'guard':
    default:
      return 6.5;
  }
}

/** Returns the horizontal chase speed in m/s for an encounter, applying behavior modifiers. */
export function getEncounterMoveSpeed(enc: EncounterComponent): number {
  const base =
    typeof enc.speed === 'number' && Number.isFinite(enc.speed) && enc.speed > 0
      ? enc.speed
      : DEFAULT_ENEMY_SPEED;
  if (enc.behavior === 'rush') return base * RUSH_SPEED_MULTIPLIER;
  return enc.behavior === 'ambush' ? base * AMBUSH_SPEED_MULTIPLIER : base;
}

/** Computes deterministic melee damage as the rounded midpoint of damageMin/damageMax, falling back to 8. */
export function computeEncounterMeleeDamage(enc: EncounterComponent): number {
  const hasMin = typeof enc.damageMin === 'number' && Number.isFinite(enc.damageMin);
  const hasMax = typeof enc.damageMax === 'number' && Number.isFinite(enc.damageMax);
  if (hasMin && hasMax) return Math.max(0, Math.round((enc.damageMin! + enc.damageMax!) / 2));
  if (hasMin) return Math.max(0, Math.round(enc.damageMin!));
  if (hasMax) return Math.max(0, Math.round(enc.damageMax!));
  return DEFAULT_MELEE_DAMAGE;
}

/** Returns a node's live world position including any active animation offset. */
export function getNodeWorldPos(node: DocNode, nodeAnimOffsets: ReadonlyMap<string, Vec3>): Vec3 {
  const off = nodeAnimOffsets.get(node.id);
  if (!off) return [node.t[0], node.t[1], node.t[2]];
  return [node.t[0] + off[0], node.t[1] + off[1], node.t[2] + off[2]];
}

/** Returns an encounter's live world position, preferring its tracked chase position. */
export function getEncounterWorldPos(
  node: DocNode,
  encounterPositions: ReadonlyMap<string, Vec3>,
  nodeAnimOffsets: ReadonlyMap<string, Vec3>,
): Vec3 {
  const tracked = encounterPositions.get(node.id);
  if (tracked) return [tracked[0], tracked[1], tracked[2]];
  return getNodeWorldPos(node, nodeAnimOffsets);
}

/** Evaluates conditional dialogue entries in order (all specified conditions must hold) or falls back to default lines. */
export function selectNpcDialogueLines(profile: NpcProfile, state: NpcDialogueState): string[] {
  if (profile.conditionalLines && profile.conditionalLines.length > 0) {
    for (const entry of profile.conditionalLines) {
      if (entry.whenKeyId && !state.collectedKeys.has(entry.whenKeyId)) continue;
      if (entry.whenBeatId && !state.completedBeats.has(entry.whenBeatId)) continue;
      if (entry.whenKilledId && !state.killedEncounterIds.has(entry.whenKilledId)) continue;
      return entry.lines;
    }
  }
  return profile.lines;
}

/** Steps behavior-driven aggro, horizontal chasing, and periodic melee damage ticks for living encounters. */
export function stepEncounterCombat(
  doc: AstrolabeDocument,
  ctx: CombatStepContext,
  eyePos: Vec3,
  dt: number,
): void {
  if (ctx.playerHp <= 0) return;

  const footY = eyePos[1] - PLAYER_EYE_HEIGHT_M;
  const inactive = inactiveEncounterIds(doc, ctx.killedEncounterIds, ctx.spawnedNodeIds);

  for (const node of Object.values(doc.nodes)) {
    if (inactive.has(node.id) || node.visible === false) continue;
    const enc = node.components.find((c) => c.kind === 'encounter') as EncounterComponent | undefined;
    if (!enc) continue;

    const prevCooldown = ctx.attackCooldowns.get(node.id) ?? 0;
    const cooldown = Math.max(0, prevCooldown - dt);
    ctx.attackCooldowns.set(node.id, cooldown);

    const curPos = getEncounterWorldPos(node, ctx.encounterPositions, ctx.nodeAnimOffsets);
    const dx = eyePos[0] - curPos[0];
    const dz = eyePos[2] - curPos[2];
    const dyFoot = Math.abs(footY - curPos[1]);
    const dist = Math.hypot(dx, dz);

    if (dist > getAggroRadius(enc.behavior, enc.aggroRadius) || dyFoot > COMBAT_VERTICAL_BAND_M) continue;

    let nextX = curPos[0];
    let nextZ = curPos[2];
    if (dist > MELEE_STOP_DIST_M) {
      const speed = getEncounterMoveSpeed(enc);
      const stepDist = Math.min(dist - MELEE_STOP_DIST_M, speed * dt);
      nextX = curPos[0] + (dx / dist) * stepDist;
      nextZ = curPos[2] + (dz / dist) * stepDist;
    }

    const nextPos: Vec3 = [nextX, curPos[1], nextZ];
    ctx.encounterPositions.set(node.id, nextPos);
    ctx.nodeAnimOffsets.set(node.id, [
      nextPos[0] - node.t[0],
      nextPos[1] - node.t[1],
      nextPos[2] - node.t[2],
    ]);

    const nextDist = Math.hypot(eyePos[0] - nextX, eyePos[2] - nextZ);
    if (nextDist <= MELEE_RANGE_M && cooldown <= COOLDOWN_EPSILON && ctx.playerHp > 0) {
      const dmg = computeEncounterMeleeDamage(enc);
      const nextHp = Math.max(0, ctx.playerHp - dmg);
      ctx.playerHp = nextHp;
      ctx.attackCooldowns.set(node.id, MELEE_COOLDOWN_SEC);

      const enemyName = enc.displayName ?? enc.enemyName;
      const msg =
        nextHp <= 0
          ? `Defeated by ${enemyName}. Reset to try again.`
          : `${enemyName} struck you for ${dmg} damage (${nextHp}/${ctx.playerMaxHp} HP).`;
      ctx.setMessage(msg, nextHp <= 0 ? 6.0 : 3.0);
      ctx.messages.push(msg);
      ctx.eventLog.push({
        timeSec: Number(ctx.elapsedSec.toFixed(3)),
        event: 'damage',
        nodeId: node.id,
        value: String(dmg),
      });

      if (nextHp <= 0) return;
    }
  }
}

/** Finds the closest living encounter within 4.0m of nearPos, or closest overall when nearPos is omitted. */
export function findAttackTarget(
  doc: AstrolabeDocument,
  killedEncounterIds: ReadonlySet<string>,
  encounterPositions: ReadonlyMap<string, Vec3>,
  nodeAnimOffsets: ReadonlyMap<string, Vec3>,
  nearPos?: Vec3,
  fallbackPos?: Vec3 | null,
): DocNode | undefined {
  const alive = Object.values(doc.nodes).filter(
    (n) => n.visible !== false && !killedEncounterIds.has(n.id) && n.components.some((c) => c.kind === 'encounter'),
  );
  if (alive.length === 0) return undefined;

  if (nearPos) {
    const footY = nearPos[1] - PLAYER_EYE_HEIGHT_M;
    let best: DocNode | undefined;
    let bestDist = Infinity;
    for (const node of alive) {
      const pos = getEncounterWorldPos(node, encounterPositions, nodeAnimOffsets);
      const dist2D = Math.hypot(pos[0] - nearPos[0], pos[2] - nearPos[2]);
      const dyFoot = Math.abs(footY - pos[1]);
      if (dist2D <= ATTACK_RANGE_M && dyFoot <= COMBAT_VERTICAL_BAND_M && dist2D < bestDist) {
        bestDist = dist2D;
        best = node;
      }
    }
    return best;
  }

  if (fallbackPos) {
    let best = alive[0]!;
    let bestDist = Infinity;
    for (const node of alive) {
      const pos = getEncounterWorldPos(node, encounterPositions, nodeAnimOffsets);
      const dist2D = Math.hypot(pos[0] - fallbackPos[0], pos[2] - fallbackPos[2]);
      if (dist2D < bestDist) {
        bestDist = dist2D;
        best = node;
      }
    }
    return best;
  }

  return alive[0];
}

/** Computes active combatant HUD state and whether the player can attack a living encounter within 4.0m. */
export function computeCombatHudState(
  doc: AstrolabeDocument,
  opts: CombatHudOptions,
): { activeCombatant: SimulationHudState['activeCombatant']; canAttack: boolean } {
  if (!opts.eyePos || opts.flyMode) {
    return { activeCombatant: null, canAttack: false };
  }

  const footY = opts.eyePos[1] - PLAYER_EYE_HEIGHT_M;
  let canAttack = false;
  let bestNode: DocNode | null = null;
  let bestEnc: EncounterComponent | null = null;
  let bestDist = Infinity;

  for (const node of Object.values(doc.nodes)) {
    if (opts.killedEncounterIds.has(node.id) || node.visible === false) continue;
    const enc = node.components.find((c) => c.kind === 'encounter') as EncounterComponent | undefined;
    if (!enc) continue;

    const pos = getEncounterWorldPos(node, opts.encounterPositions, opts.nodeAnimOffsets);
    const dist2D = Math.hypot(pos[0] - opts.eyePos[0], pos[2] - opts.eyePos[2]);
    const dyFoot = Math.abs(footY - pos[1]);
    if (dyFoot > COMBAT_VERTICAL_BAND_M) continue;

    if (dist2D <= ATTACK_RANGE_M) canAttack = true;
    if (dist2D <= getAggroRadius(enc.behavior, enc.aggroRadius) && dist2D < bestDist) {
      bestDist = dist2D;
      bestNode = node;
      bestEnc = enc;
    }
  }

  if (!bestNode || !bestEnc) {
    return { activeCombatant: null, canAttack };
  }

  const maxHp = bestEnc.hp ?? DEFAULT_ENEMY_HP;
  const hp = opts.encounterHp.get(bestNode.id) ?? maxHp;
  return {
    activeCombatant: {
      nodeId: bestNode.id,
      name: bestEnc.displayName ?? bestEnc.enemyName,
      hp,
      maxHp,
      behavior: bestEnc.behavior ?? 'guard',
    },
    canAttack,
  };
}
