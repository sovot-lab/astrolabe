import { describe, expect, it } from 'vitest';
import type { StageAmbientZone } from '@astrolabe/core';
import { evaluateAmbientZones } from '../src/ambientZones.ts';

describe('evaluateAmbientZones lightOverride', () => {
  const cryptZone: StageAmbientZone = {
    key: 'crypt-dark',
    shape: 'box',
    center: [20, 1.5, 20],
    halfExtents: [10, 3, 10],
    falloffMeters: 2,
    lightOverride: {
      ambientScale: 0.08,
      sunScale: 0,
      ambientColor: [0.05, 0.055, 0.07],
    },
    fogOverride: {
      mode: 'exp',
      color: [0.02, 0.022, 0.028],
      start: 2,
      end: 36,
      density: 0.04,
      excludeSky: true,
    },
  };

  it('returns null lighting override outside all zones', () => {
    const state = evaluateAmbientZones([cryptZone], [0, 1.5, 0]);
    expect(state.lightOverride).toBeNull();
    expect(state.lightWeight).toBe(0);
  });

  it('returns full darkness inside the inner core', () => {
    const state = evaluateAmbientZones([cryptZone], [20, 1.5, 20]);
    expect(state.primaryKey).toBe('crypt-dark');
    expect(state.lightWeight).toBe(1);
    expect(state.lightOverride?.ambientScale).toBeCloseTo(0.08, 4);
    expect(state.lightOverride?.sunScale).toBe(0);
    expect(state.lightOverride?.ambientColor).toEqual([0.05, 0.055, 0.07]);
  });

  it('smoothly blends falloff weight along the zone boundary', () => {
    const edge = evaluateAmbientZones([cryptZone], [11, 1.5, 20]);
    expect(edge.lightWeight).toBeCloseTo(0.5, 4);
    expect(edge.lightOverride?.ambientScale).toBeCloseTo(0.08, 4);
    expect(edge.lightOverride?.sunScale).toBe(0);
  });
});
