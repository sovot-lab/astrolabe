import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  type ActionLinkComponent,
  type AstrolabeDocument,
  type DocComponent,
  type DocNode,
  type NodeKind,
  type Vec3,
} from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import {
  computeActionTargetOffset,
  PLAYER_EYE_HEIGHT,
  PlayerController,
  SimulationEngine,
  type LocomotionInput,
} from '../src/index.ts';

function node(id: string, kind: NodeKind, components: DocComponent[], t: Vec3 = [0, 0, 0]): DocNode {
  return { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
}

function docWith(nodes: DocNode[]): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  doc.nodes = Object.fromEntries(nodes.map((n) => [n.id, n]));
  doc.rootOrder = nodes.map((n) => n.id);
  doc.children = Object.fromEntries(nodes.map((n) => [n.id, []]));
  return doc;
}

const MECHANISM: ActionLinkComponent = { kind: 'actionLink', triggerFlag: 0, actionFlag: 0x01, axis: 1, duration: 10, magnitude: 40 };

describe('SimulationEngine.checkNodeLock across loot, actionLink, and portalLink', () => {
  const doc = docWith([
    node('keyed-chest', 'loot', [{ kind: 'loot', containerName: 'Keyed Chest', lootTable: 'gold', keyId: 'gold-key' }]),
    node('level-chest', 'loot', [{ kind: 'loot', containerName: 'Level Chest', lootTable: 'gold', lockLevel: 3 }]),
    node('locked-lever', 'script', [{ ...MECHANISM, lockLevel: 2 }]),
    node('keyed-gate', 'exit', [
      { kind: 'exit', tag: 'gate' },
      { kind: 'portalLink', targetStageId: 'crypt', targetSpawnTag: 'entry', portalKind: 'dungeon_door', bidirectional: true, lockKeyId: 'crypt-key' },
    ]),
  ]);

  it('requires the specific key for keyId and lockKeyId locks', () => {
    const sim = new SimulationEngine();
    expect(sim.interact(doc, 'keyed-chest')).toBe(false);
    expect(sim.activeMessage).toBe("Locked container (Keyed Chest). Required key: 'gold-key'.");
    expect(sim.checkNodeLock('keyed-chest', { keyId: 'gold-key' })).toMatchObject({ ok: false, missingKeyId: 'gold-key' });

    sim.collectedKeys.add('other-key');
    expect(sim.interact(doc, 'keyed-chest')).toBe(false);
    expect(sim.interact(doc, 'keyed-gate')).toBe(false);
    expect(sim.activeMessage).toBe("Locked portal (keyed-gate). Required key: 'crypt-key'.");

    sim.collectedKeys.add('gold-key');
    sim.collectedKeys.add('crypt-key');
    expect(sim.interact(doc, 'keyed-chest')).toBe(true);
    expect(sim.interact(doc, 'keyed-gate')).toBe(true);
    expect(sim.pendingPortal).toMatchObject({ sourceNodeId: 'keyed-gate', targetStageId: 'crypt' });
    expect([...sim.unlockedNodeIds].sort()).toEqual(['keyed-chest', 'keyed-gate']);
  });

  it('unifies lockLevel without a key id as needing any held key', () => {
    const sim = new SimulationEngine();
    expect(sim.interact(doc, 'level-chest')).toBe(false);
    expect(sim.activeMessage).toBe('Locked container (Level Chest). Required key: any key (lock level 3).');
    expect(sim.interact(doc, 'locked-lever')).toBe(false);
    expect(sim.activeMessage).toBe('Locked mechanism (locked-lever). Required key: any key (lock level 2).');

    sim.collectedKeys.add('skeleton-key');
    expect(sim.interact(doc, 'level-chest')).toBe(true);
    expect(sim.interact(doc, 'locked-lever')).toBe(true);
    expect(sim.checkNodeLock('locked-lever', { lockLevel: 2 })).toEqual({ ok: true, usedKey: false });
  });

  it('treats an unlocked spec as open without using a key', () => {
    const sim = new SimulationEngine();
    expect(sim.checkNodeLock('anything', {})).toEqual({ ok: true, usedKey: false });
    expect(sim.checkNodeLock('anything', { lockLevel: 0 })).toEqual({ ok: true, usedKey: false });
    expect(sim.unlockedNodeIds.size).toBe(0);
  });
});

describe('SimulationEngine per-stage runtime state', () => {
  const stageDoc = (grantsKeyId: string) =>
    docWith([
      node('lever', 'script', [MECHANISM]),
      node('chest', 'loot', [{ kind: 'loot', containerName: 'Chest', lootTable: 'key', grantsKeyId }]),
    ]);

  it('keeps identical node ids on two stages apart, carries keys, and restores a revisited stage', () => {
    const sim = new SimulationEngine();
    const docA = stageDoc('a-key');
    const docB = stageDoc('b-key');

    sim.enterStage('stage-a');
    expect(sim.interact(docA, 'lever')).toBe(true);
    expect(sim.interact(docA, 'chest')).toBe(true);
    expect(sim.activatedNodeIds.has('lever')).toBe(true);

    sim.resetForStageSwitch('stage-b');
    expect(sim.stageId).toBe('stage-b');
    expect(sim.activatedNodeIds.size).toBe(0);
    expect(sim.kinematics.size).toBe(0);
    expect(sim.collectedKeys.has('a-key')).toBe(true);
    expect(sim.interact(docB, 'chest')).toBe(true);
    expect([...sim.activatedNodeIds]).toEqual(['chest']);

    sim.resetForStageSwitch('stage-a');
    expect([...sim.activatedNodeIds].sort()).toEqual(['chest', 'lever']);
    expect(sim.nodeAnimOffsets.get('lever')).toEqual(computeActionTargetOffset(MECHANISM));
    expect([...sim.collectedKeys].sort()).toEqual(['a-key', 'b-key']);
  });

  it('reset clears every stage and returns to the default stage', () => {
    const sim = new SimulationEngine();
    sim.enterStage('stage-a');
    sim.interact(stageDoc('a-key'), 'lever');
    sim.reset();
    expect(sim.stageId).toBe('stage-main');
    sim.enterStage('stage-a');
    expect(sim.activatedNodeIds.size).toBe(0);
    expect(sim.collectedKeys.size).toBe(0);
  });
});

describe('SimulationEngine lever motion', () => {
  it('dips only levers that drive a target and moves an untargeted mechanism by its own offset', () => {
    const doorAl: ActionLinkComponent = { ...MECHANISM, axis: 2, magnitude: 80 };
    const doc = docWith([
      node('lever', 'script', [{ ...MECHANISM, targetNodeId: 'door' }]),
      node('door', 'script', [doorAl]),
      node('slab', 'script', [MECHANISM]),
    ]);
    const sim = new SimulationEngine();
    sim.interact(doc, 'lever');
    sim.interact(doc, 'slab');
    expect(sim.kinematics.get('lever')!.to).toEqual([0, -0.35, 0]);
    expect(sim.kinematics.get('door')!.to).toEqual(computeActionTargetOffset(doorAl));
    expect(sim.kinematics.get('slab')!.to).toEqual(computeActionTargetOffset(MECHANISM));
    expect(sim.kinematics.get('slab')!.to).not.toEqual([0, -0.35, 0]);
  });
});

describe('PlayerController locomotion', () => {
  const crypt = createTwoRoomCryptFixture();
  const world = SpatialWorld.fromDocument(crypt);
  const idle: LocomotionInput = { forward: 0, strafe: 0, up: 0, sprint: false };
  const run = (player: PlayerController, eye: Vec3, input: LocomotionInput, yaw: number, frames: number) => {
    for (let i = 0; i < frames; i++) player.step(0.05, input, eye, yaw, 0, world, crypt);
  };

  it('falls under gravity and lands on the floor at eye height', () => {
    const player = new PlayerController();
    const eye: Vec3 = [16, 4, 16];
    run(player, eye, idle, 0, 1);
    expect(eye[1]).toBeLessThan(4);
    expect(player.velY).toBeLessThan(0);
    expect(player.grounded).toBe(false);
    run(player, eye, idle, 0, 40);
    expect(eye[1]).toBeCloseTo(PLAYER_EYE_HEIGHT, 4);
    expect(player.grounded).toBe(true);
    expect(player.velY).toBe(0);
  });

  it('sweeps into the west wall instead of passing through it', () => {
    const player = new PlayerController();
    const eye: Vec3 = [16, PLAYER_EYE_HEIGHT, 12.8];
    run(player, eye, { ...idle, forward: 1 }, Math.PI, 60);
    expect(eye[0]).toBeLessThan(13);
    expect(eye[0]).toBeGreaterThan(11);
    expect(eye[1]).toBeCloseTo(PLAYER_EYE_HEIGHT, 4);
  });

  it('flies through walls, climbs with the up axis, and ignores gravity', () => {
    const player = new PlayerController();
    player.flyMode = true;
    const eye: Vec3 = [16, PLAYER_EYE_HEIGHT, 12.8];
    run(player, eye, { ...idle, forward: 1, up: 1 }, Math.PI, 20);
    expect(eye[0]).toBeLessThan(9);
    expect(eye[1]).toBeCloseTo(PLAYER_EYE_HEIGHT + 8.5 * 0.05 * 20, 4);
    expect(player.velY).toBe(0);
    expect(player.grounded).toBe(false);
  });

  it('recovers a body that falls far below the deepest node', () => {
    const player = new PlayerController();
    const eye: Vec3 = [400, PLAYER_EYE_HEIGHT, 400];
    let lowestFootY = Infinity;
    let recoveries = 0;
    for (let i = 0; i < 200; i++) {
      player.step(0.05, idle, eye, 0, 0, world, crypt);
      lowestFootY = Math.min(lowestFootY, eye[1] - PLAYER_EYE_HEIGHT);
      if (player.grounded) {
        recoveries++;
        expect(eye[1]).toBeCloseTo(PLAYER_EYE_HEIGHT, 4);
      }
    }
    expect(recoveries).toBeGreaterThan(0);
    expect(lowestFootY).toBeGreaterThan(-12);
  });
});
