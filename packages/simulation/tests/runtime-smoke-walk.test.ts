import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProjectStore, unpackAstrolabeProjectV4, type AstrolabeDocument, type PrimComponent, type Vec3 } from '@astrolabe/core';
import { SpatialWorld, type SpatialMeshInstance } from '@astrolabe/spatial';
import { PlayerController, SimulationEngine } from '../src/index.ts';

const ARCHIVE_PATH = path.resolve(__dirname, '../../../exports/live-runtime-smoke/runtime-smoke.astrolabe');
const EYE = 1.65;

function floorBoxTop(id: string, doc: AstrolabeDocument): { zMin: number; zMax: number; mesh: SpatialMeshInstance } {
  const node = doc.nodes[id]!;
  const prim = node.components.find((c) => c.kind === 'prim') as PrimComponent;
  const hx = prim.size[0] / 2;
  const hy = prim.size[1] / 2;
  const hz = prim.size[2] / 2;
  const x0 = node.t[0] - hx;
  const x1 = node.t[0] + hx;
  const y = node.t[1] + hy;
  const z0 = node.t[2] - hz;
  const z1 = node.t[2] + hz;
  return {
    zMin: z0,
    zMax: z1,
    mesh: {
      id,
      nodeId: id,
      parentBlockId: node.parentId ?? 'root',
      positions: new Float32Array([x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      bounds: { min: [x0, y - prim.size[1], z0], max: [x1, y, z1] },
    },
  };
}

async function loadSmokeDoc(): Promise<AstrolabeDocument> {
  const raw = new Uint8Array(fs.readFileSync(ARCHIVE_PATH));
  const { project } = await unpackAstrolabeProjectV4(raw);
  return new ProjectStore(project).activeDoc;
}

describe('runtime-smoke.astrolabe walk seam and archivist beat', () => {
  it('joins the entry and vault floors seamlessly so the player walks from z=12 to z=72 grounded', async () => {
    const doc = await loadSmokeDoc();
    const entry = floorBoxTop('room-start-floor', doc);
    const vault = floorBoxTop('room-vault-floor', doc);
    expect(vault.zMin - entry.zMax).toBeCloseTo(0, 5);
    expect(entry.zMax).toBeCloseTo(51.2, 5);

    const world = new SpatialWorld([entry.mesh, vault.mesh]);
    const player = new PlayerController();
    const eye: Vec3 = [25.6, EYE, 12];
    let minFootY = 0;
    for (let i = 0; i < 1800 && eye[2] < 72; i++) {
      player.step(1 / 60, { forward: 1, strafe: 0, up: 0, sprint: false }, eye, Math.PI / 2, 0, world, doc);
      minFootY = Math.min(minFootY, eye[1] - EYE);
    }
    expect(eye[2]).toBeGreaterThanOrEqual(72);
    expect(minFootY).toBeGreaterThanOrEqual(-0.05);
    expect(player.grounded).toBe(true);
  });

  it('completes archivist-beat only via Archivist dialogue after defeating the Warden', async () => {
    const doc = await loadSmokeDoc();
    expect(doc.nodes['exit-marker']!.t[2]).toBeLessThan(doc.nodes['start-marker']!.t[2]);
    expect(doc.nodes['archivist-beat']!.components[0]).toMatchObject({
      kind: 'scenarioBeat',
      beatKind: 'objective',
      targetNodeId: 'archivist-npc',
      requiredKeyId: 'vault-key',
    });

    const sim = new SimulationEngine();
    sim.reset();
    sim.evaluateProximity(doc, [25.6, EYE, 6], false);
    sim.evaluateProximity(doc, [25.6, EYE, 44], false);
    expect(sim.completedBeats.has('archivist-beat')).toBe(false);

    sim.interact(doc, 'archivist-npc');
    expect(sim.activeDialogue?.choices[0]?.available).toBe(false);
    expect(sim.selectDialogueChoice(doc, 0)).toBe(false);
    expect(sim.completedBeats.has('archivist-beat')).toBe(false);
    sim.closeDialogue();

    const kill = sim.simulateKill(doc);
    expect(kill.ok).toBe(true);
    expect(sim.collectedKeys.has('vault-key')).toBe(true);

    sim.interact(doc, 'archivist-npc');
    expect(sim.activeDialogue?.choices[0]?.available).toBe(true);
    expect(sim.selectDialogueChoice(doc, 0)).toBe(true);
    expect(sim.completedBeats.has('archivist-beat')).toBe(true);
  });
});
