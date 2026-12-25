import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  ProjectStore,
  type AstrolabeDocument,
  type DocNode,
  type EncounterComponent,
  type FlatComponent,
} from '@astrolabe/core';
import {
  getAggroRadius,
  selectNpcDialogueLines,
  SimulationEngine,
} from '../src/index.ts';

function withNodes(nodes: DocNode[]): AstrolabeDocument {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  store.transact('Add Wave A combat and NPC test nodes', (draft) => {
    for (const n of nodes) {
      draft.nodes[n.id] = n;
      if (n.parentId === null) draft.rootOrder.push(n.id);
      else (draft.children[n.parentId] ??= []).push(n.id);
      draft.children[n.id] ??= [];
    }
  });
  return store.activeDoc;
}

function makeEncounterNode(
  id: string,
  pos: [number, number, number],
  overrides: Partial<EncounterComponent> = {},
): DocNode {
  return {
    id,
    parentId: 'room-a-entry',
    name: overrides.displayName ?? overrides.enemyName ?? id,
    kind: 'encounter',
    t: pos,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'encounter',
        enemyId: 128,
        enemyName: 'Skeleton',
        count: 1,
        levelTier: 1,
        ...overrides,
      },
    ],
  };
}

describe('Wave A combat and NPC simulation', () => {
  it('aggros and chases horizontally by behavior radius and ambush speed multiplier', () => {
    expect(getAggroRadius('guard')).toBe(6.5);
    expect(getAggroRadius('patrol')).toBe(7.5);
    expect(getAggroRadius('ambush')).toBe(4.5);
    expect(getAggroRadius('boss')).toBe(10.0);

    const doc = withNodes([
      makeEncounterNode('enc-guard', [0, 0, 0], { behavior: 'guard', speed: 2.0 }),
      makeEncounterNode('enc-patrol', [0, 0, 10], { behavior: 'patrol', speed: 2.0 }),
      makeEncounterNode('enc-ambush', [0, 0, 20], { behavior: 'ambush', speed: 2.0 }),
      makeEncounterNode('enc-boss', [0, 0, 30], { behavior: 'boss', speed: 2.0 }),
    ]);

    const sim = new SimulationEngine();

    // Guard at 7.0m (outside 6.5m) stays put.
    sim.step(0.25, doc, [7.0, 1.65, 0], false);
    expect(sim.nodeAnimOffsets.get('enc-guard')).toBeUndefined();

    // Guard at 6.0m (inside 6.5m) chases horizontally.
    sim.step(0.25, doc, [6.0, 1.65, 0], false);
    expect(sim.nodeAnimOffsets.get('enc-guard')?.[0]).toBeCloseTo(0.5, 5);

    // Patrol at 7.0m (inside 7.5m) chases horizontally.
    sim.step(0.25, doc, [7.0, 1.65, 10], false);
    expect(sim.nodeAnimOffsets.get('enc-patrol')?.[0]).toBeCloseTo(0.5, 5);

    // Ambush at 5.0m (outside 4.5m) stays put.
    sim.step(0.25, doc, [5.0, 1.65, 20], false);
    expect(sim.nodeAnimOffsets.get('enc-ambush')).toBeUndefined();

    // Ambush at 4.0m (inside 4.5m) moves at 1.15x speed (2.0 * 1.15 * 0.25 = 0.575m).
    sim.step(0.25, doc, [4.0, 1.65, 20], false);
    expect(sim.nodeAnimOffsets.get('enc-ambush')?.[0]).toBeCloseTo(0.575, 5);

    // Boss at 9.5m (inside 10.0m) chases horizontally.
    sim.step(0.25, doc, [9.5, 1.65, 30], false);
    expect(sim.nodeAnimOffsets.get('enc-boss')?.[0]).toBeCloseTo(0.5, 5);

    // Player on an upper floor (y = 6 + 1.65) does not aggro a fresh ground-floor boss.
    const floorSim = new SimulationEngine();
    floorSim.step(0.25, doc, [5.0, 7.65, 30], false);
    expect(floorSim.nodeAnimOffsets.get('enc-boss')).toBeUndefined();
  });

  it('transitions patrolling encounters into chasing without snapping back to the patrol path', () => {
    const doc = withNodes([
      {
        id: 'path-guard',
        parentId: 'room-a-entry',
        name: 'Guard Path',
        kind: 'waypoint',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'waypointPath',
            points: [[0, 0, 0], [0, 0, 6]],
            loop: false,
            waitSec: 0,
            speed: 2.0,
          },
        ],
      },
      makeEncounterNode('enc-roamer', [0, 0, 0], {
        behavior: 'patrol',
        patrolPathId: 'path-guard',
        speed: 2.0,
      }),
    ]);

    const sim = new SimulationEngine();
    // Player far away: encounter patrols along +Z.
    sim.step(0.25, doc, [20, 1.65, 0], false);
    const patrolZ = sim.nodeAnimOffsets.get('enc-roamer')?.[2] ?? 0;
    expect(patrolZ).toBeCloseTo(0.5, 5);

    // Player steps inside patrol aggro range along +X (matching live z = 1.0 at t = 0.5s):
    // encounter chases toward +X and stays off the patrol path on the next tick.
    sim.step(0.25, doc, [5.0, 1.65, 1.0], false);
    const chasePos1 = sim.encounterPositions.get('enc-roamer');
    expect(chasePos1?.[0]).toBeCloseTo(0.5, 5);
    expect(chasePos1?.[2]).toBeCloseTo(1.0, 5);

    sim.step(0.25, doc, [5.0, 1.65, 1.0], false);
    const chasePos2 = sim.encounterPositions.get('enc-roamer');
    expect(chasePos2?.[0]).toBeCloseTo(1.0, 5);
    expect(chasePos2?.[2]).toBeCloseTo(1.0, 5);
    expect(sim.nodeAnimOffsets.get('enc-roamer')?.[0]).toBeCloseTo(1.0, 5);
    expect(sim.nodeAnimOffsets.get('enc-roamer')?.[2]).toBeCloseTo(1.0, 5);
  });

  it('ticks melee damage every 1.2s, clamps playerHp at 0, logs damage events, and resets cleanly', () => {
    const doc = withNodes([
      makeEncounterNode('enc-brute', [0, 0, 0], {
        displayName: 'Crypt Brute',
        behavior: 'guard',
        damageMin: 18,
        damageMax: 22,
      }),
      makeEncounterNode('enc-fallback', [50, 0, 0], {
        displayName: 'Dust Imp',
        behavior: 'guard',
      }),
    ]);

    const sim = new SimulationEngine();
    expect(sim.playerHp).toBe(100);
    expect(sim.playerMaxHp).toBe(100);

    // First hit uses midpoint of 18..22 = 20.
    sim.step(0.2, doc, [2.0, 1.65, 0], false);
    expect(sim.playerHp).toBe(80);
    expect(sim.activeMessage).toContain('Crypt Brute');
    expect(sim.activeMessage).toContain('20');
    expect(sim.eventLog.filter((e) => e.event === 'damage')).toHaveLength(1);

    // Inside 1.2s cooldown: no second hit yet (0.2 * 5 = 1.0s elapsed since hit).
    for (let i = 0; i < 5; i++) sim.step(0.2, doc, [2.0, 1.65, 0], false);
    expect(sim.playerHp).toBe(80);

    // Reaching 1.2s triggers the second hit.
    sim.step(0.2, doc, [2.0, 1.65, 0], false);
    expect(sim.playerHp).toBe(60);
    expect(sim.eventLog.filter((e) => e.event === 'damage')).toHaveLength(2);

    // Drive player HP to 0 safely and verify defeat message without crashing.
    for (let i = 0; i < 30; i++) sim.step(0.2, doc, [2.0, 1.65, 0], false);
    expect(sim.playerHp).toBe(0);
    expect(sim.activeMessage).toContain('Defeated');

    const damageCountAtDefeat = sim.eventLog.filter((e) => e.event === 'damage').length;
    sim.step(0.2, doc, [2.0, 1.65, 0], false);
    expect(sim.playerHp).toBe(0);
    expect(sim.eventLog.filter((e) => e.event === 'damage')).toHaveLength(damageCountAtDefeat);

    // Reset restores player HP and clears per-stage encounter tracking.
    sim.reset();
    expect(sim.playerHp).toBe(100);
    expect(sim.playerMaxHp).toBe(100);
    expect(sim.encounterPositions.size).toBe(0);
    expect(sim.encounterHp.size).toBe(0);
    expect(sim.attackCooldowns.size).toBe(0);

    // Verify fallback damage is 8 when damageMin and damageMax are omitted.
    sim.step(0.2, doc, [51.5, 1.65, 0], false);
    expect(sim.playerHp).toBe(92);
  });

  it('handles attackNearestEncounter multi-hit, key drop, onKill script, bossDefeat beat, and HUD state', () => {
    const doc = withNodes([
      makeEncounterNode('boss-warden', [0, 0, 0], {
        enemyName: 'Warden',
        displayName: 'Crypt Warden',
        behavior: 'boss',
        hp: 60,
        dropsKeyId: 'warden-key',
      }),
      {
        id: 'chest-vault',
        parentId: 'room-b-shrine',
        name: 'Vault Chest',
        kind: 'loot',
        t: [10, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'loot',
            containerName: 'Vault Chest',
            lootTable: 'artifact',
            keyId: 'warden-key',
          },
        ],
      },
      {
        id: 'rule-warden-kill',
        parentId: 'room-a-entry',
        name: 'Unlock Vault On Kill',
        kind: 'script',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scriptRule',
            triggerEvent: 'onKill',
            sourceNodeId: 'boss-warden',
            actions: [{ type: 'unlock', targetNodeId: 'chest-vault' }],
          },
        ],
      },
      {
        id: 'beat-warden-defeat',
        parentId: 'room-a-entry',
        name: 'Defeat the Warden',
        kind: 'scenario',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scenarioBeat',
            beatKind: 'bossDefeat',
            order: 1,
            title: 'Defeat the Warden',
            text: 'Slay the Crypt Warden.',
            targetNodeId: 'boss-warden',
          },
        ],
      },
    ]);

    const sim = new SimulationEngine();

    // Out of 4.0m attack range, but inside 10.0m boss aggro range.
    sim.step(0.05, doc, [6.0, 1.65, 0], false);
    const farHud = sim.snapshotHud(doc, false, true);
    expect(farHud.playerHp).toBe(100);
    expect(farHud.playerMaxHp).toBe(100);
    expect(farHud.canAttack).toBe(false);
    expect(farHud.activeCombatant).toEqual({
      nodeId: 'boss-warden',
      name: 'Crypt Warden',
      hp: 60,
      maxHp: 60,
      behavior: 'boss',
    });
    expect(sim.attackNearestEncounter(doc, [6.0, 1.65, 0], 25).ok).toBe(false);

    // Move within 4.0m and verify flyMode hides combat HUD state.
    sim.step(0.05, doc, [3.0, 1.65, 0], false);
    expect(sim.snapshotHud(doc, false, true).canAttack).toBe(true);
    expect(sim.snapshotHud(doc, true, true).canAttack).toBe(false);
    expect(sim.snapshotHud(doc, true, true).activeCombatant).toBeNull();

    // Hit 1: 60 -> 35 HP.
    const hit1 = sim.attackNearestEncounter(doc, [3.0, 1.65, 0], 25);
    expect(hit1).toEqual({
      ok: true,
      nodeId: 'boss-warden',
      enemyName: 'Crypt Warden',
      remainingHp: 35,
      killed: false,
    });
    expect(sim.snapshotHud(doc, false, true).activeCombatant?.hp).toBe(35);

    // Hit 2 (omitting nearPos picks closest overall): 35 -> 10 HP.
    const hit2 = sim.attackNearestEncounter(doc, undefined, 25);
    expect(hit2.remainingHp).toBe(10);
    expect(hit2.killed).toBe(false);

    // Hit 3 kills boss, drops key, fires onKill script, and completes bossDefeat beat.
    const hit3 = sim.attackNearestEncounter(doc, [3.0, 1.65, 0], 25);
    expect(hit3).toEqual({
      ok: true,
      nodeId: 'boss-warden',
      enemyName: 'Crypt Warden',
      remainingHp: 0,
      killed: true,
      droppedKey: 'warden-key',
    });

    expect(sim.eventLog.filter((e) => e.event === 'attack')).toHaveLength(3);
    expect(sim.eventLog.filter((e) => e.event === 'kill')).toHaveLength(1);
    expect(sim.collectedKeys.has('warden-key')).toBe(true);
    expect(sim.unlockedNodeIds.has('chest-vault')).toBe(true);
    expect(sim.completedBeats.has('beat-warden-defeat')).toBe(true);
    expect(sim.encounterHp.has('boss-warden')).toBe(false);
    expect(sim.encounterPositions.has('boss-warden')).toBe(false);
    expect(sim.attackCooldowns.has('boss-warden')).toBe(false);

    const postKillHud = sim.snapshotHud(doc, false, true);
    expect(postKillHud.activeCombatant).toBeNull();
    expect(postKillHud.canAttack).toBe(false);
  });

  it('uses default encounter HP of 30 when encounter.hp is omitted', () => {
    const doc = withNodes([makeEncounterNode('enc-default-hp', [0, 0, 0])]);
    const sim = new SimulationEngine();
    const res = sim.attackNearestEncounter(doc, [2.0, 1.65, 0]);
    expect(res.ok).toBe(true);
    expect(res.remainingHp).toBe(5);
    expect(res.killed).toBe(false);
  });

  it('evaluates conditional NPC dialogue lines requiring all specified conditions', () => {
    const profile: NonNullable<FlatComponent['npcProfile']> = {
      name: 'Sister Maren',
      lines: ['Find the brass key and slay the warden.'],
      conditionalLines: [
        {
          whenKeyId: 'brass-key',
          whenBeatId: 'beat-shrine',
          whenKilledId: 'boss-warden',
          lines: ['The crypt is safe at last.'],
        },
        {
          whenKeyId: 'brass-key',
          lines: ['You have the key, now face the warden.'],
        },
      ],
    };

    expect(
      selectNpcDialogueLines(profile, {
        collectedKeys: new Set(),
        completedBeats: new Set(),
        killedEncounterIds: new Set(),
      }),
    ).toEqual(['Find the brass key and slay the warden.']);

    // Partial match on first entry falls through to second entry.
    expect(
      selectNpcDialogueLines(profile, {
        collectedKeys: new Set(['brass-key']),
        completedBeats: new Set(),
        killedEncounterIds: new Set(),
      }),
    ).toEqual(['You have the key, now face the warden.']);

    // All three conditions satisfied selects the first entry.
    expect(
      selectNpcDialogueLines(profile, {
        collectedKeys: new Set(['brass-key']),
        completedBeats: new Set(['beat-shrine']),
        killedEncounterIds: new Set(['boss-warden']),
      }),
    ).toEqual(['The crypt is safe at last.']);
  });

  it('exposes Talk to prompt, logs npc event, updates dialogue dynamically, and patrols NPC routeNodeId', () => {
    const doc = withNodes([
      {
        id: 'npc-route',
        parentId: 'room-a-entry',
        name: 'Scholar Route',
        kind: 'waypoint',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'waypointPath',
            points: [[0, 0, 0], [4, 0, 0]],
            loop: false,
            waitSec: 0,
            speed: 2.0,
          },
        ],
      },
      {
        id: 'npc-scholar',
        parentId: 'room-a-entry',
        name: 'Brother Corin',
        kind: 'flat',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'flat',
            textureArchive: 184,
            textureRecord: 0,
            npcProfile: {
              name: 'Brother Corin',
              routeNodeId: 'npc-route',
              lines: ['Beware the locked vault.'],
              conditionalLines: [
                {
                  whenKeyId: 'vault-key',
                  lines: ['That key opens the eastern gate.'],
                },
              ],
            },
          },
        ],
      },
    ]);

    const sim = new SimulationEngine();
    // Advance 1.0s (4 ticks * 0.25s) so the NPC patrols to x = 2.0m.
    for (let i = 0; i < 4; i++) sim.step(0.25, doc, [10, 1.65, 0], false);
    expect(sim.nodeAnimOffsets.get('npc-scholar')?.[0]).toBeCloseTo(2.0, 5);
    expect(sim.nearestInteractable).toBeNull();

    // Stand near the NPC's live patrolled position (x = 2.0m, player at x = 4.5m -> 2.5m <= 3.5m).
    sim.evaluateProximity(doc, [4.5, 1.65, 0], false);
    expect(sim.nearestInteractable).toEqual({
      nodeId: 'npc-scholar',
      prompt: 'Talk to Brother Corin',
    });

    // Fly mode suppresses the prompt.
    sim.evaluateProximity(doc, [4.5, 1.65, 0], true);
    expect(sim.nearestInteractable).toBeNull();

    // Interact in walk mode logs 'npc' event and shows fallback lines.
    sim.evaluateProximity(doc, [4.5, 1.65, 0], false);
    expect(sim.interact(doc)).toBe(true);
    expect(sim.activeMessage).toBe('Brother Corin: Beware the locked vault.');
    expect(sim.eventLog.filter((e) => e.event === 'npc')).toHaveLength(1);

    // Collect key and talk again to verify conditional dialogue transition.
    sim.collectedKeys.add('vault-key');
    expect(sim.interact(doc)).toBe(true);
    expect(sim.activeMessage).toBe('Brother Corin: That key opens the eastern gate.');
    expect(sim.eventLog.filter((e) => e.event === 'npc')).toHaveLength(2);
  });
});
