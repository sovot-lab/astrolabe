import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, type StageLiquidPlane } from '@astrolabe/core';
import { evaluateAmbientZones } from '@astrolabe/simulation';
import { SpatialWorld } from '@astrolabe/spatial';
import { AmbientSoundMixer } from '../src/studio/audio/soundEngine.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';

describe('flying through liquids', () => {
  it('takes no damage from lava in fly mode', () => {
    const doc = createBlankDungeonDocument({ title: 'Lava' });
    const rt = new WalkPlaytestRuntime();
    rt.flyMode = true;
    rt.setStageLiquids([{ key: 'lava', kind: 'lava', t: [0, 1, 0], size: [20, 20], depth: 3, damagePerSec: 40 } as StageLiquidPlane]);
    const cam = { walkPos: [0, 1.65, 0], walkYaw: 0, walkPitch: 0 } as unknown as CameraState;
    const spatial = SpatialWorld.fromDocument(doc);
    for (let i = 0; i < 60; i++) rt.step(0.05, spatial, doc, cam);
    expect(rt.sim.currentLiquid?.kind).toBe('lava');
    expect(rt.sim.playerHp).toBe(rt.sim.playerMaxHp);
  });
});

describe('overlapping ambient zones', () => {
  it('plays zone music at the weight of the zone that supplies it', () => {
    const zones = [
      { key: 'hall', shape: 'sphere' as const, center: [0, 0, 0] as [number, number, number], radius: 60 },
      { key: 'shrine', shape: 'sphere' as const, center: [10, 0, 0] as [number, number, number], radius: 6, falloffMeters: 5, musicTrack: 'hymn' },
    ];
    const state = evaluateAmbientZones(zones, [6.5, 0, 0]);
    const mixer = new AmbientSoundMixer();
    mixer.setZoneAudio(state);
    expect(state.primaryKey).toBe('hall');
    expect(mixer.zoneAudio.musicGain).toBeCloseTo(0.5, 5);
  });
});
