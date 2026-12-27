/**
 * Stage environment types: atmosphere, weather, skybox, land, and liquid planes. Units are meters, Y up.
 */
import type { Vec3 } from './schema.ts';

export type Vec3Tuple = [number, number, number];

export type StageKind = 'dungeon' | 'outdoor_parcel' | 'pocket_skybox' | 'interior_shell';
export type LiquidKind = 'water' | 'lava' | 'acid' | 'swamp';
export type StageWeatherKind = 'sunny' | 'cloudy' | 'overcast' | 'fog' | 'rain' | 'thunder' | 'snow' | 'sandstorm';
export type StageSkyboxPreset =
  | 'temperate'
  | 'desert'
  | 'mountain'
  | 'swamp'
  | 'night_stars'
  | 'aurbic'
  | 'abyss_void'
  | 'crimson_storm'
  | 'dungeon_dark'
  | 'custom_dome';

export const STAGE_WEATHER_KINDS: readonly StageWeatherKind[] = ['sunny', 'cloudy', 'overcast', 'fog', 'rain', 'thunder', 'snow', 'sandstorm'];

export const STAGE_SKYBOX_PRESETS: readonly StageSkyboxPreset[] = [
  'temperate', 'desert', 'mountain', 'swamp', 'night_stars', 'aurbic', 'abyss_void', 'crimson_storm', 'dungeon_dark', 'custom_dome',
];

export interface StageSplatEntry {
  name: string;
  dfTexture?: [number, number];
  textureSha?: string;
  tileMeters: number;
}

export interface StageLandConfig {
  terrainFile: string;
  gridX: number;
  gridZ: number;
  origin: [number, number];
  cellSize: number;
  baseY: number;
  /** Up to 16 entries (splat indices 0..15). */
  splatPalette: StageSplatEntry[];
}

export interface StageLiquidPlane {
  key: string;
  name?: string;
  kind: LiquidKind;
  t: Vec3;
  size: [number, number];
  depth: number;
  color: [number, number, number, number];
  fogColor?: Vec3;
  fogDensity?: number;
  damagePerSec?: number;
  damageElement?: 'fire' | 'poison' | 'shock' | 'magic' | 'physical';
  flowUv?: [number, number];
  swimmable: boolean;
}

export interface StageFog {
  mode: 'off' | 'linear' | 'exp' | 'exp2';
  color: Vec3;
  start: number;
  end: number;
  density: number;
  excludeSky: boolean;
}

export interface StageZoneLightOverride {
  /** Ambient light multiplier (0 = pitch black, 1 = normal stage ambient). */
  ambientScale?: number;
  /** Directional sunlight multiplier (0 = blocked sun / indoor crypt, 1 = full sun). */
  sunScale?: number;
  /** Optional ambient color tint [r, g, b] in 0..1 when inside the zone. */
  ambientColor?: Vec3;
}

export interface StageAmbientZone {
  key: string;
  shape: 'box' | 'sphere';
  center: Vec3;
  halfExtents?: Vec3;
  radius?: number;
  musicTrack?: string;
  ambientSound?: string;
  fogOverride?: StageFog;
  lightOverride?: StageZoneLightOverride;
  /** Editor only: the blend band inside the outer edge, in meters. */
  falloffMeters?: number;
}

export type RoadSurfaceKind = 'road' | 'track' | 'stone';
export interface StageRoadSpline {
  id: string; name: string; surface: RoadSurfaceKind;
  widthM: number; blendWidthM: number; points: Vec3[];
}

export interface StageAtmosphere {
  skybox: StageSkyboxPreset;
  customSkyTexSha?: string;
  /** 0..24, or null for the live clock. */
  timeOfDayHours: number | null;
  freezeTime: boolean;
  weather: StageWeatherKind;
  ambientColor: Vec3;
  sunColor?: Vec3;
  sunIntensity?: number;
  fog: StageFog;
  musicTrack?: string;
  ambientSound?: string;
  ambientZones?: StageAmbientZone[];
}

export function defaultStageAtmosphere(kind: StageKind): StageAtmosphere {
  const indoor = kind === 'dungeon' || kind === 'interior_shell';
  return {
    skybox: indoor ? 'dungeon_dark' : 'temperate',
    timeOfDayHours: indoor ? null : 12,
    freezeTime: false,
    weather: 'sunny',
    ambientColor: indoor ? [0.25, 0.25, 0.3] : [0.5, 0.5, 0.55],
    fog: { mode: 'off', color: [0.5, 0.55, 0.6], start: 20, end: 400, density: 0.01, excludeSky: true },
  };
}

/** Exhaustiveness guard: a discriminated-union switch that misses a case fails to typecheck here. */
export function assertNever(value: never, context = 'value'): never {
  throw new Error(`Unhandled ${context}: ${JSON.stringify(value)}`);
}
