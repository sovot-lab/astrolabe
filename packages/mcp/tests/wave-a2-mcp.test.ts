import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa } from '@astrolabe/core';
import { createArch3dMeshLookup } from '@astrolabe/spatial';
import { AstrolabeAgentEngine } from '../src/index.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';
const ARCH3D_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'ARCH3D.BSA') : '';

describe('Wave A2 MCP multi-stage, classic .RMB, NPC, and PortalLink tools', () => {
  it('supports stage creation, atmosphere edits, exterior snapping, NPCs, PortalLinks, and classic RMB interiors', async () => {
    const hasArena2 = Boolean(BLOCKS_PATH && ARCH3D_PATH) && fs.existsSync(BLOCKS_PATH) && fs.existsSync(ARCH3D_PATH);
    const bsa = hasArena2 ? ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(BLOCKS_PATH))) : undefined;
    const getArch3dMesh = hasArena2 ? createArch3dMeshLookup(new Uint8Array(fs.readFileSync(ARCH3D_PATH))) : undefined;
    const engine = new AstrolabeAgentEngine({ blocksBsa: bsa, getArch3dMesh });

    // 1. Create an outdoor parcel stage + set environment + place exterior kit piece + NPC + portal to dungeon
    const ext = (await engine.callTool('create_stage', {
      id: 'ext-courtyard',
      name: 'Sunlit Courtyard',
      kind: 'outdoor_parcel',
      skybox: 'desert',
      weather: 'sunny',
      timeOfDayHours: 14,
    })) as { ok: boolean; activeStageId: string; stage: { skybox: string; groundMode: string } };
    expect(ext.ok).toBe(true);
    expect(ext.activeStageId).toBe('ext-courtyard');
    expect(ext.stage.skybox).toBe('desert');
    expect(ext.stage.groundMode).toBe('groundSnap');

    const envRes = (await engine.callTool('set_stage_environment', {
      skybox: 'temperate',
      weather: 'cloudy',
      timeOfDayHours: 11,
    })) as { ok: boolean; stage: { skybox: string; weather: string } };
    expect(envRes.ok).toBe(true);
    expect(envRes.stage.skybox).toBe('temperate');
    expect(envRes.stage.weather).toBe('cloudy');

    const floors = (await engine.callTool('query_floors', { x: 0, z: 0 })) as {
      ok: boolean;
      floors: Array<{ y: number }>;
    };
    expect(floors.ok).toBe(true);
    expect(floors.floors[0]?.y).toBeCloseTo(0, 2);

    const wall = (await engine.callTool('snap_arch_piece', {
      modelId: 445,
      name: 'Outer Curtain Wall',
    })) as { ok: boolean; openSocketCount: number; nextSocketId: string };
    expect(wall.ok).toBe(true);
    expect(wall.openSocketCount).toBe(2);

    const gate = (await engine.callTool('snap_arch_piece', {
      modelId: 446,
      targetSocketId: wall.nextSocketId,
      name: 'East Gatehouse',
    })) as { ok: boolean };
    expect(gate.ok).toBe(true);

    const npc = (await engine.callTool('add_npc', {
      name: 'Warden Selene',
      t: [2, 0, 5],
      lines: ['Beware the barrow below.'],
      yawDeg: 180,
    })) as { ok: boolean; nodeId: string };
    expect(npc.ok).toBe(true);
    expect(engine.projectStore.activeDoc.nodes[npc.nodeId]?.components[0]?.kind).toBe('flat');

    const stages = (await engine.callTool('list_stages', {})) as {
      ok: boolean;
      entryStageId: string;
      stages: Array<{ id: string }>;
    };
    expect(stages.ok).toBe(true);
    expect(stages.stages.length).toBe(2);

    const portal = (await engine.callTool('link_stage_portal', {
      sourceStageId: 'ext-courtyard',
      targetStageId: stages.entryStageId,
      name: 'Descend to Crypt',
      t: [0, 0, -4],
      portalKind: 'dungeon_door',
      bidirectional: true,
    })) as { ok: boolean; portalNodeId: string; returnPortalNodeId: string | null };
    expect(portal.ok).toBe(true);
    expect(portal.returnPortalNodeId).toBeTruthy();

    const sim = (await engine.callTool('simulate_playthrough', { multiStage: true })) as {
      ok: boolean;
      multiStage: { ok: boolean; visitedStageIds: string[]; transitions: Array<{ toStageId: string }> };
    };
    expect(sim.multiStage.visitedStageIds).toContain('ext-courtyard');
    expect(sim.multiStage.transitions.some((t) => t.toStageId === stages.entryStageId)).toBe(true);

    if (!bsa) return;

    // 2. Real BLOCKS.BSA .RMB corpus tools
    const rmbList = (await engine.callTool('list_classic_rmb_blocks', { filter: 'PALAAA' })) as {
      ok: boolean;
      blocks: Array<{ name: string }>;
    };
    expect(rmbList.ok).toBe(true);
    expect(rmbList.blocks.some((b) => b.name === 'PALAAA01.RMB')).toBe(true);

    const loaded = (await engine.callTool('load_classic_rmb_block', { blockName: 'PALAAA01.RMB' })) as {
      ok: boolean;
      stageId: string;
      buildingCount: number;
      populatedInteriors: number;
    };
    expect(loaded.ok).toBe(true);
    expect(loaded.buildingCount).toBeGreaterThanOrEqual(1);
    expect(loaded.populatedInteriors).toBeGreaterThanOrEqual(1);

    const openedInt = (await engine.callTool('open_building_interior', { buildingIndex: 0 })) as {
      ok: boolean;
      stageKind: string;
      hasClassicInterior: boolean;
      portalCount: number;
    };
    expect(openedInt.ok).toBe(true);
    expect(openedInt.stageKind).toBe('classic_rmb_interior');
    expect(openedInt.hasClassicInterior).toBe(true);
    expect(openedInt.portalCount).toBeGreaterThanOrEqual(1);

    const switched = (await engine.callTool('switch_stage', { stageId: 'ext-courtyard' })) as {
      ok: boolean;
      activeStageId: string;
    };
    expect(switched.ok).toBe(true);
    expect(switched.activeStageId).toBe('ext-courtyard');
  });
});
