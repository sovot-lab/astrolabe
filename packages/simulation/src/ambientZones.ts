import type { StageAmbientZone, StageFog, Vec3 } from '@astrolabe/core';

export interface ActiveAmbientZoneState {
  zoneKeys: string[];
  primaryKey: string | null;
  weight: number;
  ambientSound?: string;
  musicTrack?: string;
  /** The weight of the zone that supplies each sound, which can differ from the primary zone's. */
  ambientWeight?: number;
  musicWeight?: number;
  fogOverride?: StageFog | null;
}

function smoothWeight(innerDist: number, falloffMeters: number): number {
  if (innerDist < 0) return 0;
  if (falloffMeters <= 0) return 1;
  if (innerDist >= falloffMeters) return 1;
  const t = innerDist / falloffMeters;
  return t * t * (3 - 2 * t);
}

function zoneWeight(zone: StageAmbientZone, pos: Vec3): number {
  const falloff = Number.isFinite(zone.falloffMeters) ? Math.max(0, zone.falloffMeters!) : 0;
  if (zone.shape === 'box') {
    const hx = zone.halfExtents?.[0] ?? 0;
    const hy = zone.halfExtents?.[1] ?? 0;
    const hz = zone.halfExtents?.[2] ?? 0;
    if (hx <= 0 || hy <= 0 || hz <= 0) return 0;
    const dx = hx - Math.abs(pos[0] - zone.center[0]);
    const dy = hy - Math.abs(pos[1] - zone.center[1]);
    const dz = hz - Math.abs(pos[2] - zone.center[2]);
    // Clamp the falloff per axis so a zone thinner than its falloff (a 3.2 m high crypt room with a
    // 4 m falloff) still reaches full weight at its centre plane.
    return Math.min(
      smoothWeight(dx, Math.min(falloff, hx)),
      smoothWeight(dy, Math.min(falloff, hy)),
      smoothWeight(dz, Math.min(falloff, hz)),
    );
  }
  const radius = zone.radius ?? 0;
  if (radius <= 0) return 0;
  const dist = Math.hypot(pos[0] - zone.center[0], pos[1] - zone.center[1], pos[2] - zone.center[2]);
  return smoothWeight(radius - dist, Math.min(falloff, radius));
}

/** Evaluates overlapping ambient zones at playerPos with smooth falloff blending for fog, sound, and music. */
export function evaluateAmbientZones(
  zones: readonly StageAmbientZone[],
  playerPos: Vec3,
): ActiveAmbientZoneState {
  const active: Array<{ zone: StageAmbientZone; weight: number; order: number }> = [];
  for (let i = 0; i < zones.length; i++) {
    const zone = zones[i]!;
    const weight = zoneWeight(zone, playerPos);
    if (weight > 0) active.push({ zone, weight, order: i });
  }

  if (active.length === 0) {
    return { zoneKeys: [], primaryKey: null, weight: 0, fogOverride: null };
  }

  active.sort((a, b) => (b.weight !== a.weight ? b.weight - a.weight : a.order - b.order));
  const primary = active[0]!;
  const ambient = active.find((e) => Boolean(e.zone.ambientSound?.trim()));
  const music = active.find((e) => Boolean(e.zone.musicTrack?.trim()));

  let fogOverride: StageFog | null = null;
  const fogEntries = active.filter((e) => Boolean(e.zone.fogOverride));
  if (fogEntries.length > 0) {
    let totalW = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let start = 0;
    let end = 0;
    let density = 0;
    for (const entry of fogEntries) {
      const f = entry.zone.fogOverride!;
      const w = entry.weight;
      totalW += w;
      r += f.color[0] * w;
      g += f.color[1] * w;
      b += f.color[2] * w;
      start += f.start * w;
      end += f.end * w;
      density += f.density * w;
    }
    const base = fogEntries[0]!.zone.fogOverride!;
    fogOverride = {
      mode: base.mode,
      color: [r / totalW, g / totalW, b / totalW],
      start: start / totalW,
      end: end / totalW,
      density: density / totalW,
      excludeSky: base.excludeSky,
    };
  }

  return {
    zoneKeys: active.map((e) => e.zone.key),
    primaryKey: primary.zone.key,
    weight: primary.weight,
    ...(ambient ? { ambientSound: ambient.zone.ambientSound, ambientWeight: ambient.weight } : {}),
    ...(music ? { musicTrack: music.zone.musicTrack, musicWeight: music.weight } : {}),
    fogOverride,
  };
}
