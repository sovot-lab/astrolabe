import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  ProjectStore,
  viewStage,
} from '@astrolabe/core';
import { simulateMultiStagePlaythrough, SimulationEngine } from '../src/index.ts';

describe('Wave A2: cross-stage PortalLink traversal and simulation', () => {
  it('enforces key-gated PortalLink in SimulationEngine and preserves keys across simulateMultiStagePlaythrough', () => {
    const extBase = createTwoRoomCryptFixture();
    extBase.id = 'portal-quest';
    extBase.nodes = {
      'ext-spawn': {
        id: 'ext-spawn',
        parentId: null,
        name: 'Courtyard Spawn',
        kind: 'spawn',
        t: [0, 0, 4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
      },
      'ext-chest': {
        id: 'ext-chest',
        parentId: null,
        name: 'Gatehouse Strongbox',
        kind: 'loot',
        t: [4, 0, 4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'loot', containerName: 'Gatehouse Strongbox', lootTable: 'key', grantsKeyId: 'crypt-key' }],
      },
      'ext-crypt-portal': {
        id: 'ext-crypt-portal',
        parentId: null,
        name: 'Barrow Crypt Gate',
        kind: 'exit',
        t: [0, 0, -4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'exit', tag: 'crypt' },
          {
            kind: 'portalLink',
            targetStageId: 'crypt-sub',
            targetSpawnTag: 'entry',
            portalKind: 'dungeon_door',
            bidirectional: true,
            lockKeyId: 'crypt-key',
          },
        ],
      },
    };
    extBase.rootOrder = ['ext-spawn', 'ext-chest', 'ext-crypt-portal'];
    extBase.children = { 'ext-spawn': [], 'ext-chest': [], 'ext-crypt-portal': [] };

    const ps = new ProjectStore(extBase);
    ps.transactStage('Configure exterior stage', (draft) => {
      draft.kind = 'outdoor_parcel';
      draft.name = 'Outer Courtyard';
    });

    const crypt = ps.createStage({ id: 'crypt-sub', name: 'Subterranean Crypt', kind: 'dungeon', switchTo: false });
    ps.transactStage(
      'Populate crypt stage',
      (draft) => {
        draft.nodes = {
          'crypt-entry': {
            id: 'crypt-entry',
            parentId: null,
            name: 'Crypt Entry',
            kind: 'spawn',
            t: [16, 0, 12.8],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
          },
          'crypt-floor': {
            id: 'crypt-floor',
            parentId: null,
            name: 'Crypt Stone Floor',
            kind: 'prim',
            t: [16, -0.3, 12.8],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'prim', shape: 'box', size: [10, 0.3, 10], textureArchive: 74, textureRecord: 2 }],
          },
          'crypt-return': {
            id: 'crypt-return',
            parentId: null,
            name: 'Ascend to Courtyard',
            kind: 'exit',
            t: [16, 0, 15.2],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [
              { kind: 'exit', tag: 'exit' },
              {
                kind: 'portalLink',
                targetStageId: ps.snapshot.entryStageId,
                targetSpawnTag: 'entry',
                portalKind: 'dungeon_door',
                bidirectional: true,
              },
            ],
          },
        };
        draft.rootOrder = ['crypt-entry', 'crypt-floor', 'crypt-return'];
        draft.children = { 'crypt-entry': [], 'crypt-floor': [], 'crypt-return': [] };
      },
      { stageId: crypt.id },
    );

    // Locked check before key pickup
    const engine = new SimulationEngine();
    const extDoc = viewStage(ps.snapshot, ps.snapshot.entryStageId);
    expect(engine.interact(extDoc, 'ext-crypt-portal')).toBe(false);
    expect(engine.consumePendingPortal()).toBeNull();
    expect(engine.activeMessage).toContain('crypt-key');

    // Full multi-stage fixed-point replay picks up key, unlocks portal, enters crypt, and exits cleanly
    const report = simulateMultiStagePlaythrough(ps.snapshot);
    expect(report.ok).toBe(true);
    expect(report.blockedPortals).toEqual([]);
    expect(report.keysCollected).toContain('crypt-key');
    expect(report.visitedStageIds).toEqual([ps.snapshot.entryStageId, 'crypt-sub']);
    expect(report.transitions.some((t) => t.fromStageId === ps.snapshot.entryStageId && t.toStageId === 'crypt-sub')).toBe(true);
    expect(report.transitions.some((t) => t.fromStageId === 'crypt-sub' && t.toStageId === ps.snapshot.entryStageId)).toBe(true);
  });
});
