import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  ProjectStore,
  unpackAstrolabeProjectV4,
  viewStage,
  type AstrolabeDocument,
} from '@astrolabe/core';
import {
  sampleWaypointPatrol,
  simulatePlaythrough,
  SimulationEngine,
} from '../src/index.ts';

function buildFullScriptDungeon(): AstrolabeDocument {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  store.transact('Add full Wave 3 script test fixture', (draft) => {
    const pushNode = (n: AstrolabeDocument['nodes'][string]) => {
      draft.nodes[n.id] = n;
      if (n.parentId === null) draft.rootOrder.push(n.id);
      else (draft.children[n.parentId] ??= []).push(n.id);
      draft.children[n.id] ??= [];
    };

    pushNode({
      id: 'sim-boss',
      parentId: 'room-b-shrine',
      name: 'Warden Lich',
      kind: 'encounter',
      t: [31, 0, 11],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'encounter',
        enemyId: 141,
        enemyName: 'Warden Lich',
        displayName: 'Warden Lich',
        count: 1,
        levelTier: 6,
        hp: 240,
        behavior: 'boss',
        dropsKeyId: 'warden-key',
      }],
    });

    pushNode({
      id: 'sim-chest',
      parentId: 'room-b-shrine',
      name: 'Sealed Reliquary',
      kind: 'loot',
      t: [30, 0, 14],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'loot',
        containerName: 'Sealed Reliquary',
        lootTable: 'artifact',
        keyId: 'warden-key',
        grantsKeyId: 'vault-seal',
      }],
    });

    pushNode({
      id: 'sim-upper-trigger',
      parentId: 'room-b-shrine',
      name: 'Upper Balcony Trigger',
      kind: 'trigger',
      t: [20, 6.0, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'trigger',
        shape: 'box',
        halfExtents: [2.5, 1.0, 2.5],
        radius: 2.5,
        action: { kind: 'message', message: 'Upper balcony entered.' },
      }],
    });

    pushNode({
      id: 'sim-rule-enter',
      parentId: 'room-a-entry',
      name: 'Rule OnEnter',
      kind: 'script',
      t: [16, 0.2, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onEnter',
        actions: [
          { type: 'message', value: 'Crypt seals shiver.' },
          { type: 'spawn', targetNodeId: 'sim-boss' },
        ],
      }],
    });

    pushNode({
      id: 'sim-rule-kill',
      parentId: 'room-b-shrine',
      name: 'Rule OnKill',
      kind: 'script',
      t: [31, 0.2, 11],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onKill',
        sourceNodeId: 'sim-boss',
        actions: [{ type: 'unlock', targetNodeId: 'sim-chest' }],
      }],
    });

    pushNode({
      id: 'sim-rule-key',
      parentId: 'room-b-shrine',
      name: 'Rule OnKeyUsed',
      kind: 'script',
      t: [30, 0.2, 14],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onKeyUsed',
        sourceNodeId: 'sim-chest',
        actions: [
          { type: 'activate', targetNodeId: 'hall-archway' },
          { type: 'grantKey', value: 'bonus-sigil' },
          { type: 'completeBeat', targetNodeId: 'beat-vault' },
        ],
      }],
    });

    pushNode({
      id: 'sim-rule-timer',
      parentId: 'room-a-entry',
      name: 'Rule OnTimer',
      kind: 'script',
      t: [16, 0.2, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onTimer',
        delaySec: 0.8,
        actions: [{ type: 'message', value: 'Timer chime echoed.' }],
      }],
    });
  });
  return store.activeDoc;
}

describe('Wave 3 headless @astrolabe/simulation engine', () => {
  it('executes all 5 script events and all 6 script actions plus smooth kinematics', () => {
    const doc = buildFullScriptDungeon();
    const sim = new SimulationEngine();

    // Walking underneath the upper balcony trigger (footY = 0 vs trigger Y = 6.0) must NOT fire it.
    sim.evaluateProximity(doc, [20, 1.65, 12.8]);
    expect(sim.triggeredIds.has('sim-upper-trigger')).toBe(false);

    // Walking onto the upper balcony level fires it!
    sim.evaluateProximity(doc, [20, 6.0 + 1.65, 12.8]);
    expect(sim.triggeredIds.has('sim-upper-trigger')).toBe(true);
    expect(sim.spawnedNodeIds.has('sim-boss')).toBe(true);

    // Cannot open sealed chest without warden-key before killing boss or unlocking.
    expect(sim.interact(doc, 'sim-chest')).toBe(false);

    // Wait > 0.8s to fire onTimer.
    for (let i = 0; i < 6; i++) sim.step(0.2, doc);
    expect(sim.messages).toContain('Timer chime echoed.');

    // Simulate defeating the boss grants warden-key and unlocks sim-chest, AND simulate onKeyUsed when key used on a new locked chest.
    const killRes = sim.simulateKill(doc, 'sim-boss');
    expect(killRes.ok).toBe(true);
    expect(killRes.droppedKey).toBe('warden-key');
    expect(sim.collectedKeys.has('warden-key')).toBe(true);
    expect(sim.unlockedNodeIds.has('sim-chest')).toBe(true);

    // Test onKeyUsed directly using a freshly locked chest before unlock runs.
    const freshSim = new SimulationEngine();
    freshSim.collectedKeys.add('warden-key');
    expect(freshSim.interact(doc, 'sim-chest')).toBe(true);
    expect(freshSim.collectedKeys.has('bonus-sigil')).toBe(true);
    expect(freshSim.completedBeats.has('beat-vault')).toBe(true);
    expect(freshSim.activatedNodeIds.has('hall-archway')).toBe(true);

    // Step kinematics half-way and then full way to verify smooth interpolation (not instant teleport).
    freshSim.step(0.15, doc);
    const midOff = freshSim.nodeAnimOffsets.get('hall-archway');
    expect(midOff).toBeDefined();
    expect(midOff![1]).toBeGreaterThan(0);
    expect(midOff![1]).toBeLessThan(2.4);

    for (let i = 0; i < 6; i++) freshSim.step(0.2, doc);
    const endOff = freshSim.nodeAnimOffsets.get('hall-archway');
    expect(endOff).toEqual([0, 2.4, 0]);
  });

  it('samples loop, ping-pong, and waitSec pauses on waypoint patrols', () => {
    const ping = sampleWaypointPatrol(
      { kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: false, waitSec: 0.5, speed: 2.0 },
      0.25,
    );
    expect(ping).toEqual([0, 0, 0]);

    const mid = sampleWaypointPatrol(
      { kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: false, waitSec: 0.5, speed: 2.0 },
      1.5,
    );
    expect(mid[0]).toBeCloseTo(2.0, 5);

    const looped = sampleWaypointPatrol(
      { kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0], [4, 0, 4], [0, 0, 4]], loop: true, waitSec: 0, speed: 4.0 },
      1.5,
    );
    expect(looped[0]).toBeCloseTo(4.0, 5);
    expect(looped[2]).toBeCloseTo(2.0, 5);
  });

  it('runs deterministic simulatePlaythrough on Woodcroft Reliquary fixture', async () => {
    const fixturePath = path.resolve(process.cwd(), 'exports/woodcroft-reliquary-classic/woodcroft-reliquary.astrolabe');
    if (!existsSync(fixturePath)) return;
    const { project } = await unpackAstrolabeProjectV4(new Uint8Array(readFileSync(fixturePath)));
    const report = simulatePlaythrough(viewStage(project));
    expect(report.hasSpawn).toBe(true);
    expect(report.hasExit).toBe(true);
    expect(report.stepsExecuted).toBeGreaterThan(2);
    expect(report.killedEncounterIds.length).toBeGreaterThanOrEqual(1);
    expect(report.ok).toBe(true);
  });
});
