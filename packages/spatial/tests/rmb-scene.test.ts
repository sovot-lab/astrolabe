import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ClassicBsa,
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  listAllNodes,
  RMB_BLOCK_METRES,
  viewStage,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import {
  appendClassicRmbBlockToStage,
  createArch3dMeshLookup,
  createStageFromClassicRmbBlock,
  createStageFromClassicRmbInterior,
  evaluateSnapPlacement,
  getModularPieceByModelId,
  listModularPieces,
  listOpenArchSockets,
  SpatialWorld,
} from '../src/index.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';
const ARCH3D_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'ARCH3D.BSA') : '';

function asStageDoc(stage: ReturnType<typeof createStageFromClassicRmbBlock>) {
  const proj: AstrolabeProjectV4 = {
    schema: 'astrolabe-doc/4',
    id: 'test-rmb',
    title: stage.name,
    author: 'Test',
    description: '',
    entryStageId: stage.id,
    stageOrder: [stage.id],
    stages: { [stage.id]: stage },
    assets: {},
  };
  return viewStage(proj, stage.id, 'arena2');
}

describe('Wave A2: classic .RMB stages, hybrid interiors, Exterior Easy Build, and ground colliders', () => {
  it('defines all 12 ARENA2-verified exterior kit pieces and snaps wall -> gate -> corner cleanly', () => {
    const extPieces = listModularPieces('exterior');
    expect(extPieces.length).toBe(12);

    const wall = getModularPieceByModelId(445)!;
    const gate = getModularPieceByModelId(446)!;
    const tower = getModularPieceByModelId(444)!;
    const cryptMound = getModularPieceByModelId(43800)!;
    expect(wall && gate && tower && cryptMound).toBeTruthy();

    const baseDoc = createTwoRoomCryptFixture();
    baseDoc.nodes = {
      w1: {
        id: 'w1',
        parentId: null,
        name: 'West Wall',
        kind: 'mesh',
        t: [0, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'archRef', modelId: 445, description: 'WLL' }],
      },
    };
    baseDoc.rootOrder = ['w1'];
    baseDoc.children = { w1: [] };

    const open = listOpenArchSockets(baseDoc);
    const eastSock = open.find((s) => s.facing === 'E')!;
    expect(eastSock).toBeDefined();

    const gateCheck = evaluateSnapPlacement(baseDoc, gate, eastSock, 0);
    expect(gateCheck.valid).toBe(true);
    expect(gateCheck.collides).toBe(false);
    expect(gateCheck.transform.t).toEqual([25.6, 0, 0]);
  });

  it('synthesizes walkable groundSnap floor colliders in SpatialWorld', () => {
    const base = createTwoRoomCryptFixture();
    base.nodes = {};
    base.rootOrder = [];
    base.children = {};
    const env = defaultStageEnvironment('outdoor_parcel');
    const spatial = SpatialWorld.fromDocument(base, undefined, { ground: env.ground });
    const floors = spatial.floorsAt(12, -18, { includeShell: true });
    expect(floors.length).toBeGreaterThan(0);
    expect(floors[0]!.y).toBeCloseTo(0, 3);
    expect(floors[0]!.nodeId).toBe('__stage_ground__');
  });

  it('converts real PALAAA01.RMB exterior + interior, GRVEAL00.RMB empty shell, and multi-block 102.4 m stride', () => {
    if (!BLOCKS_PATH || !ARCH3D_PATH || !fs.existsSync(BLOCKS_PATH) || !fs.existsSync(ARCH3D_PATH)) return;
    const blocks = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(BLOCKS_PATH)));
    const getArch3dMesh = createArch3dMeshLookup(new Uint8Array(fs.readFileSync(ARCH3D_PATH)));

    // 1. Populated classic building block (PALAAA01.RMB)
    const pala = createStageFromClassicRmbBlock(blocks, 'PALAAA01.RMB');
    expect(pala.kind).toBe('classic_exterior');
    expect(pala.environment.ground.mode).toBe('rmbTiles');
    const buildings = Object.values(pala.nodes).filter((n) => typeof n.meta?.buildingIndex === 'number');
    expect(buildings.length).toBeGreaterThanOrEqual(1);
    expect(buildings[0]!.meta?.hasClassicInterior).toBe(true);

    // 2. Populated classic interior (door 9000..9004 + models + people + return PortalLink)
    const palaInt = createStageFromClassicRmbInterior(blocks, 'PALAAA01.RMB', 0, {
      parentStageId: pala.id,
      getArch3dMesh,
    });
    expect(palaInt.kind).toBe('classic_rmb_interior');
    expect(palaInt.interior?.hasClassicInterior).toBe(true);
    const intNodes = Object.values(palaInt.nodes);
    expect(intNodes.some((n) => n.components.some((c) => c.kind === 'portalLink' && c.targetStageId === pala.id))).toBe(true);
    expect(intNodes.some((n) => n.components.some((c) => c.kind === 'archRef' && c.modelId >= 9000 && c.modelId < 9005))).toBe(true);

    // 3. Empty classic interior (GRVEAL00.RMB) falls back to editable interior_shell (Choice A4)
    const grve = createStageFromClassicRmbBlock(blocks, 'GRVEAL00.RMB');
    const grveInt = createStageFromClassicRmbInterior(blocks, 'GRVEAL00.RMB', 0, { parentStageId: grve.id });
    expect(grveInt.kind).toBe('interior_shell');
    expect(grveInt.interior?.hasClassicInterior).toBe(false);
    expect(Object.values(grveInt.nodes).some((n) => n.components.some((c) => c.kind === 'portalLink'))).toBe(true);

    // 4. Multi-block 102.4 m stride append + walkable SpatialWorld floor across both blocks
    const secondBlockId = appendClassicRmbBlockToStage(pala, blocks, 'RESIAL00.RMB', 1, 0);
    expect(pala.nodes[secondBlockId]!.t[0]).toBeCloseTo(RMB_BLOCK_METRES, 3);
    expect(pala.environment.ground.mode === 'rmbTiles' && pala.environment.ground.blockWidth).toBe(2);

    const extDoc = asStageDoc(pala);
    expect(listAllNodes(extDoc).length).toBeGreaterThan(20);
    const extSpatial = SpatialWorld.fromDocument(extDoc, getArch3dMesh, { ground: pala.environment.ground });
    expect(extSpatial.floorsAt(51.2, 51.2, { includeShell: true })[0]?.y).toBeCloseTo(0, 3);
    expect(extSpatial.floorsAt(RMB_BLOCK_METRES + 51.2, 51.2, { includeShell: true })[0]?.y).toBeCloseTo(0, 3);
  });
});
