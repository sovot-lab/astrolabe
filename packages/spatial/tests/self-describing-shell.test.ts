import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument, type PrimComponent } from '@astrolabe/core';
import { SpatialWorld } from '../src/index.ts';

/** Renames every node ID so any geometry keyed on a fixture ID would vanish. */
function renameAllNodeIds(doc: AstrolabeDocument): AstrolabeDocument {
  const ids = new Set(Object.keys(doc.nodes));
  return JSON.parse(JSON.stringify(doc), (_key, value) => (typeof value === 'string' && ids.has(value) ? `zz-${value}` : value)) as AstrolabeDocument;
}

function renameKeys(doc: AstrolabeDocument): AstrolabeDocument {
  const renamed = renameAllNodeIds(doc);
  renamed.nodes = Object.fromEntries(Object.values(renamed.nodes).map((n) => [n.id, n]));
  renamed.children = Object.fromEntries(Object.entries(renamed.children).map(([k, v]) => [`zz-${k}`, v]));
  return renamed;
}

const SAMPLES: Array<[number, number]> = [[16, 16], [12, 9], [23, 17], [33.6, 12.8], [36.6, 9.6], [25.6, 12.8], [11.3, 12.8], [30, 16]];

describe('Two-Room Crypt shell geometry is self-describing', () => {
  const doc = createTwoRoomCryptFixture();

  it('describes floors, walls, and ceilings as surface-tagged box prims', () => {
    const surfaces = Object.values(doc.nodes)
      .map((n) => n.components.find((c): c is PrimComponent => c.kind === 'prim'))
      .filter((p): p is PrimComponent => Boolean(p?.surface))
      .map((p) => p.surface);
    expect(surfaces.sort()).toEqual([
      'ceiling', 'ceiling', 'floor', 'floor',
      'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall', 'wall',
    ]);
    expect(doc.nodes['room-b-shell']).toBeUndefined();
  });

  it('collides with the floors, walls, and walk-only ceilings through generic prim traits', () => {
    const world = SpatialWorld.fromDocument(doc);
    expect([...new Set(world.floorsAt(16, 16, { includeShell: true }).map((f) => f.nodeId))]).toEqual(['room-a-ceiling', 'room-a-floor']);
    expect(world.floorsAt(16, 16, { maxY: 1, includeShell: true })[0]!.y).toBeCloseTo(0, 4);
    expect(world.floorsAt(30, 16, { maxY: 1, includeShell: true })[0]).toMatchObject({ nodeId: 'room-b-floor' });
    expect(world.testClearance(11.3, 0, 12.8).hitNodeId).toBe('room-a-wall-w');
    expect(world.testClearance(39.3, 0, 12.8).hitNodeId).toBe('room-b-wall-e');
    expect(world.raycast([16, 6, 16], [0, -1, 0])).toBeNull();
    expect(world.raycast([16, 1, 16], [0, 1, 0], { includeShell: true })).toBeNull();
    expect(world.raycast([16, 1, 16], [0, 1, 0], { includeShell: true, walkMode: true })).toMatchObject({ nodeId: 'room-a-ceiling' });
    expect(world.raycast([33.6, 6, 12.8], [0, -1, 0])).toMatchObject({ nodeId: 'room-b-reliquary' });
  });

  it('keeps the walkable route from the spawn past the archway into the shrine', () => {
    const world = SpatialWorld.fromDocument(doc);
    let blockedPos: [number, number, number] = [16, 1.65, 16];
    for (let i = 0; i < 80; i++) blockedPos = world.sweepHorizontalStep(blockedPos, 0.25, 0).pos;
    expect(blockedPos[0]).toBeLessThan(25.6);

    let pos: [number, number, number] = [16, 1.65, 16];
    for (let i = 0; i < 16; i++) pos = world.sweepHorizontalStep(pos, 0, -0.2).pos;
    expect(pos[2]).toBeCloseTo(12.8, 2);
    for (let i = 0; i < 80; i++) pos = world.sweepHorizontalStep(pos, 0.25, 0).pos;
    expect(pos[0]).toBeGreaterThan(30);
    expect(pos[1]).toBeCloseTo(1.65, 2);
  });

  it('renders and collides identically after every node ID is renamed', () => {
    const before = SpatialWorld.fromDocument(doc);
    const after = SpatialWorld.fromDocument(renameKeys(doc));
    expect(after.instanceCount).toBe(before.instanceCount);
    for (const [x, z] of SAMPLES) {
      const a = before.floorsAt(x, z, { includeShell: true }).map((f) => [f.y.toFixed(4), `zz-${f.nodeId}`]);
      const b = after.floorsAt(x, z, { includeShell: true }).map((f) => [f.y.toFixed(4), f.nodeId]);
      expect(b, `${x},${z}`).toEqual(a);
      expect(after.testClearance(x, 0, z).blocked, `${x},${z}`).toBe(before.testClearance(x, 0, z).blocked);
    }
  });
});
