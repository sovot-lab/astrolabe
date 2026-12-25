import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  degToFileRot,
  type AstrolabeDocument,
  type Vec3,
} from '@astrolabe/core';
import {
  evaluateSnapPlacement,
  findNearestMagneticSnap,
  getModularPieceByModelId,
  listModularPieces,
  listOpenArchSockets,
  MODULAR_ARCH3D_PIECES,
  solvePieceSnapTransform,
} from '../src/index.ts';

function makeBlankDoc(): AstrolabeDocument {
  const base = createTwoRoomCryptFixture();
  return {
    ...base,
    nodes: {},
    rootOrder: [],
    children: {},
  };
}

function addPiece(
  doc: AstrolabeDocument,
  id: string,
  modelId: number,
  t: Vec3,
  rDeg: Vec3,
): void {
  doc.nodes[id] = {
    id,
    parentId: null,
    name: `Node ${id}`,
    kind: 'mesh',
    t,
    r: degToFileRot(rDeg),
    s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId, description: 'TST' }],
  };
  doc.rootOrder.push(id);
  doc.children[id] = [];
}

describe('@astrolabe/spatial modular snap engine (Easy Build)', () => {
  it('defines valid bounds and sockets for all 35 ARENA2 modular pieces', () => {
    expect(MODULAR_ARCH3D_PIECES.length).toBe(35);
    const seen = new Set<number>();
    for (const p of MODULAR_ARCH3D_PIECES) {
      expect(seen.has(p.modelId)).toBe(false);
      seen.add(p.modelId);
      expect(p.sockets.length).toBeGreaterThanOrEqual(1);
      for (let i = 0; i < 3; i++) {
        expect(p.bounds.min[i]!).toBeLessThanOrEqual(p.bounds.max[i]!);
      }
      if (!p.isOverlay) {
        expect(p.bounds.max[0] - p.bounds.min[0]).toBeGreaterThan(0);
        expect(p.bounds.max[1] - p.bounds.min[1]).toBeGreaterThan(0);
        expect(p.bounds.max[2] - p.bounds.min[2]).toBeGreaterThan(0);
      }
    }
  });

  it('chains the 8-piece two-story Crypt of Broken Ash layout with zero collisions and zero remaining open sockets', () => {
    const doc = makeBlankDoc();
    addPiece(doc, 'alcove', 67014, [16.0, 0, 12.8], [0, 0, 0]);
    let open = listOpenArchSockets(doc);
    expect(open).toHaveLength(1);
    expect(open[0]!.facing).toBe('S');

    // 1. Central T-Junction (#67005)
    const tCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(67005)!, open[0]!, 0);
    expect(tCheck.collides).toBe(false);
    expect(tCheck.transform.t).toEqual([16, 0, 19.2]);
    expect(tCheck.transform.rDeg).toEqual([0, 0, 0]);
    addPiece(doc, 'tjunc', 67005, tCheck.transform.t, tCheck.transform.rDeg);

    open = listOpenArchSockets(doc);
    const eastSock = open.find((s) => s.nodeId === 'tjunc' && s.facing === 'E')!;
    const southSock = open.find((s) => s.nodeId === 'tjunc' && s.facing === 'S')!;
    expect(eastSock).toBeTruthy();
    expect(southSock).toBeTruthy();

    // 2. Ironbound Door (#55005) as overlay on East socket keeps East socket open for vault
    const doorCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(55005)!, eastSock, 0);
    expect(doorCheck.collides).toBe(false);
    expect(doorCheck.transform.t).toEqual([19.28, 0, 19.8]);
    expect(doorCheck.transform.rDeg).toEqual([0, 90, 0]);
    addPiece(doc, 'door', 55005, doorCheck.transform.t, doorCheck.transform.rDeg);
    expect(listOpenArchSockets(doc).some((s) => s.socketId === eastSock.socketId)).toBe(true);

    // 3. Reliquary Vault (#68000) on East socket
    const vaultCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(68000)!, eastSock, 0);
    expect(vaultCheck.collides).toBe(false);
    expect(vaultCheck.transform.t).toEqual([22.4, 0, 19.2]);
    expect(vaultCheck.transform.rDeg).toEqual([0, 0, 0]);
    addPiece(doc, 'vault', 68000, vaultCheck.transform.t, vaultCheck.transform.rDeg);

    // 4. Grand Staircase (#67016) on South socket
    const stairCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(67016)!, southSock, 0);
    expect(stairCheck.collides).toBe(false);
    expect(stairCheck.transform.t).toEqual([16, 0, 25.6]);
    expect(stairCheck.transform.rDeg).toEqual([0, 0, 0]);
    addPiece(doc, 'stairs', 67016, stairCheck.transform.t, stairCheck.transform.rDeg);

    open = listOpenArchSockets(doc);
    const stairTop = open.find((s) => s.nodeId === 'stairs')!;
    expect(stairTop.worldPos).toEqual([16, 6.4, 35.2]);
    expect(stairTop.facing).toBe('S');

    // 5. Upper South-West Elbow (#67009, attachSocketIndex: 1 -> turns East)
    const swCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(67009)!, stairTop, 1);
    expect(swCheck.collides).toBe(false);
    expect(swCheck.transform.t).toEqual([16, 6.4, 38.4]);
    expect(swCheck.transform.rDeg).toEqual([0, -90, 0]);
    addPiece(doc, 'elbowSW', 67009, swCheck.transform.t, swCheck.transform.rDeg);

    open = listOpenArchSockets(doc);
    const elbowEast = open.find((s) => s.nodeId === 'elbowSW')!;
    expect(elbowEast.facing).toBe('E');

    // 6. Upper South-East Elbow (#67009, attachSocketIndex: 1 -> turns North)
    const seCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(67009)!, elbowEast, 1);
    expect(seCheck.collides).toBe(false);
    expect(seCheck.transform.t).toEqual([22.4, 6.4, 38.4]);
    expect(seCheck.transform.rDeg).toEqual([0, 0, 0]);
    addPiece(doc, 'elbowSE', 67009, seCheck.transform.t, seCheck.transform.rDeg);

    open = listOpenArchSockets(doc);
    const elbowNorth = open.find((s) => s.nodeId === 'elbowSE')!;
    expect(elbowNorth.facing).toBe('N');

    // 7. Upper Approach Gallery (#67000)
    const galCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(67000)!, elbowNorth, 0);
    expect(galCheck.collides).toBe(false);
    expect(galCheck.transform.t).toEqual([22.4, 6.4, 32]);
    addPiece(doc, 'gallery', 67000, galCheck.transform.t, galCheck.transform.rDeg);

    open = listOpenArchSockets(doc);
    const galNorth = open.find((s) => s.nodeId === 'gallery')!;
    expect(galNorth.facing).toBe('N');

    // 8. Grand Boss Sanctum (#68001)
    const bossCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(68001)!, galNorth, 0);
    expect(bossCheck.collides).toBe(false);
    expect(bossCheck.transform.t).toEqual([22.4, 6.4, 25.6]);
    expect(bossCheck.transform.rDeg).toEqual([0, 90, 0]);
    addPiece(doc, 'boss', 68001, bossCheck.transform.t, bossCheck.transform.rDeg);

    expect(listOpenArchSockets(doc)).toHaveLength(0);
  });

  it('flags overlapping placements while permitting flush adjacent seams', () => {
    const doc = makeBlankDoc();
    addPiece(doc, 'alcove', 67014, [16, 0, 12.8], [0, 0, 0]);
    const southSock = listOpenArchSockets(doc)[0]!;

    // Placing a Vault flush on South socket succeeds
    const validT = evaluateSnapPlacement(doc, getModularPieceByModelId(67005)!, southSock, 0);
    expect(validT.valid).toBe(true);
    addPiece(doc, 'tjunc', 67005, validT.transform.t, validT.transform.rDeg);

    // Snapping another alcove backward directly inside the alcove bounds collides
    const reverseSocket = {
      worldPos: [16, 0, 16] as Vec3,
      facing: 'N' as const,
      floorY: 0,
    };
    const overlapCheck = evaluateSnapPlacement(doc, getModularPieceByModelId(67014)!, reverseSocket, 0);
    expect(overlapCheck.collides).toBe(true);
    expect(overlapCheck.valid).toBe(false);
    expect(overlapCheck.collidingNodeIds).toContain('alcove');
  });

  it('snaps Stone Halls (61xxx) and Cavern (63xxx) kits cleanly without collision', () => {
    const hallsDoc = makeBlankDoc();
    const hallCap = getModularPieceByModelId(61013)!;
    const hallStraight = getModularPieceByModelId(61003)!;
    const hallT = getModularPieceByModelId(61011)!;
    expect(listModularPieces('halls', true).length).toBeGreaterThanOrEqual(7);
    addPiece(hallsDoc, 'hcap', hallCap.modelId, [16, 0, 12.8], [0, 0, 0]);
    const hOpen1 = listOpenArchSockets(hallsDoc)[0]!;
    const hCheck1 = evaluateSnapPlacement(hallsDoc, hallStraight, hOpen1, 1);
    expect(hCheck1.collides).toBe(false);
    addPiece(hallsDoc, 'hstr', hallStraight.modelId, hCheck1.transform.t, hCheck1.transform.rDeg);
    const hOpen2 = listOpenArchSockets(hallsDoc)[0]!;
    const hCheck2 = evaluateSnapPlacement(hallsDoc, hallT, hOpen2, 1);
    expect(hCheck2.collides).toBe(false);

    const cavDoc = makeBlankDoc();
    const cavCap = getModularPieceByModelId(63003)!;
    const cavStr = getModularPieceByModelId(63000)!;
    const cavT = getModularPieceByModelId(63030)!;
    addPiece(cavDoc, 'ccap', cavCap.modelId, [16, 0, 12.8], [0, 0, 0]);
    const cOpen1 = listOpenArchSockets(cavDoc)[0]!;
    const cCheck1 = evaluateSnapPlacement(cavDoc, cavStr, cOpen1, 0);
    expect(cCheck1.collides).toBe(false);
    addPiece(cavDoc, 'cstr', cavStr.modelId, cCheck1.transform.t, cCheck1.transform.rDeg);
    const cOpen2 = listOpenArchSockets(cavDoc)[0]!;
    const cCheck2 = evaluateSnapPlacement(cavDoc, cavT, cOpen2, 0);
    expect(cCheck2.collides).toBe(false);
    expect(solvePieceSnapTransform(cavT, cOpen2, 0).outgoingSockets).toHaveLength(2);
  });

  it('finds nearest magnetic doorway snap within 4.5m and returns null beyond 4.5m', () => {
    const doc = makeBlankDoc();
    addPiece(doc, 'alcove', 67014, [16, 0, 12.8], [0, 0, 0]);
    const piece = getModularPieceByModelId(67000)!;

    const near = findNearestMagneticSnap(doc, piece, [17.5, 0, 17.5], { maxDistM: 4.5 });
    expect(near).not.toBeNull();
    expect(near!.socket.nodeId).toBe('alcove');
    expect(near!.check.transform.t).toEqual([16, 0, 19.2]);

    const far = findNearestMagneticSnap(doc, piece, [30, 0, 30], { maxDistM: 4.5 });
    expect(far).toBeNull();
  });
});
