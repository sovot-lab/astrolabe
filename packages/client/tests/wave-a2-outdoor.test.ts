import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ClassicBsa,
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  parseRmbBlock,
  viewStage,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import { createStageFromClassicRmbBlock } from '@astrolabe/spatial';
import { buildStageGroundChunks } from '../src/studio/render/rmbMeshBuilder.ts';
import { computeAtmosphereVisuals } from '../src/studio/render/skyPass.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';

describe('Wave A2: skybox atmosphere math, outward-wound RMB/groundSnap meshes, and shell budgets', () => {
  it('computes sky dome, solar arc, fog, and night stars per StageEnvironment preset', () => {
    const dark = computeAtmosphereVisuals(defaultStageEnvironment('dungeon'));
    expect(dark.drawSky).toBe(false);
    expect(dark.fogDensity).toBe(0);

    const dayEnv = defaultStageEnvironment('outdoor_parcel');
    dayEnv.atmosphere.skybox = 'temperate';
    dayEnv.atmosphere.timeOfDayHours = 12;
    const noon = computeAtmosphereVisuals(dayEnv);
    expect(noon.drawSky).toBe(true);
    expect(noon.sunDir[1]).toBeGreaterThan(0.7);
    expect(noon.starIntensity).toBe(0);

    const nightEnv = defaultStageEnvironment('pocket_skybox');
    nightEnv.atmosphere.skybox = 'night_stars';
    nightEnv.atmosphere.weather = 'fog';
    const night = computeAtmosphereVisuals(nightEnv);
    expect(night.drawSky).toBe(true);
    expect(night.starIntensity).toBeGreaterThan(0.2);
    expect(night.fogDensity).toBeGreaterThan(noon.fogDensity);
  });

  it('builds outward +Y wound triangles for groundSnap and real PALAAA01.RMB ground tiles within draw budget', () => {
    const empty = createTwoRoomCryptFixture();
    empty.nodes = {};
    empty.rootOrder = [];
    const padEnv = defaultStageEnvironment('outdoor_parcel');
    const padRes = buildStageGroundChunks(empty, padEnv, () => null);
    expect(padRes.chunks.length).toBe(1);
    expect(padRes.spatial.length).toBe(1);

    const ch = padRes.chunks[0]!;
    const i0 = ch.indices[0]! * 3;
    const i1 = ch.indices[1]! * 3;
    const i2 = ch.indices[2]! * 3;
    const ax = ch.positions[i1]! - ch.positions[i0]!;
    const az = ch.positions[i1 + 2]! - ch.positions[i0 + 2]!;
    const bx = ch.positions[i2]! - ch.positions[i0]!;
    const bz = ch.positions[i2 + 2]! - ch.positions[i0 + 2]!;
    // Outward +Y winding: (b - a) x (c - a) has positive Y component (CW under left-handed projection).
    expect(az * bx - ax * bz).toBeGreaterThan(0);

    if (!BLOCKS_PATH || !fs.existsSync(BLOCKS_PATH)) return;
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(BLOCKS_PATH)));
    const rmbStage = createStageFromClassicRmbBlock(bsa, 'PALAAA01.RMB');
    const proj: AstrolabeProjectV4 = {
      schema: 'astrolabe-doc/4',
      id: 'test-pala',
      title: 'PALAAA01.RMB',
      author: 'Test',
      description: '',
      entryStageId: rmbStage.id,
      stageOrder: [rmbStage.id],
      stages: { [rmbStage.id]: rmbStage },
      assets: {},
    };
    const rmbRes = buildStageGroundChunks(viewStage(proj, rmbStage.id, 'arena2'), rmbStage.environment, (name) => {
      const idx = bsa.findByName(name.toUpperCase());
      return idx !== undefined ? parseRmbBlock(bsa.record(idx), name) : null;
    });
    expect(rmbRes.chunks.length).toBeGreaterThan(0);
    expect(rmbRes.chunks.length).toBeLessThanOrEqual(32);
    expect(rmbRes.spatial.length).toBe(1);
    const totalTris = rmbRes.chunks.reduce((sum, c) => sum + c.indices.length / 3, 0);
    expect(totalTris).toBe(256 * 2);
  });

  it('keeps webglViewport.ts <= 750 LOC and app/shell.ts <= 920 LOC after Wave A2 wiring', () => {
    const vpPath = path.resolve(__dirname, '../src/studio/webglViewport.ts');
    const shellPath = path.resolve(__dirname, '../src/studio/app/shell.ts');
    const vpLines = fs.readFileSync(vpPath, 'utf8').split(/\r?\n/).length;
    const shellLines = fs.readFileSync(shellPath, 'utf8').split(/\r?\n/).length;
    expect(vpLines).toBeLessThanOrEqual(750);
    expect(shellLines).toBeLessThanOrEqual(920);
  });
});
