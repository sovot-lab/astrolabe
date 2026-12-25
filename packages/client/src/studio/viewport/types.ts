import type { TerrainBrushMode, Vec3 } from '@astrolabe/core';

export type ToolMode = 'select' | 'move' | 'rotate' | 'scale' | 'place' | 'walk';
export type SubSelectMode = 'whole' | 'linked' | 'face';
export const VIEW_FOV_DEG = 48;
export const WALK_FOV_DEG = 62;

export interface SculptBrushState {
  active: boolean;
  mode: TerrainBrushMode | 'paintSplat' | 'scatter';
  radiusM: number;
  strength: number;
  targetHeight: number;
  splatIndex?: number;
  scatterPreset?: 'trees' | 'bushes' | 'rocks';
  scatterCount?: number;
}

export interface WaypointHitPoint {
  nodeId: string;
  pointIndex: number;
  x: number;
  y: number;
}

export interface WaypointRef {
  nodeId: string;
  pointIndex: number;
}

export interface CameraState {
  yaw: number;
  pitch: number;
  dist: number;
  target: Vec3;
  walkPos: Vec3;
  walkYaw: number;
  walkPitch: number;
}

export interface ViewportCallbacks {
  onSelect: (nodeId: string | null, faceIndex?: number, additive?: boolean) => void;
  onDragDelta: (nodeId: string, axis: 'x' | 'y' | 'z', deltaUnits: number) => void;
  onRotateDelta?: (nodeId: string, axis: 'x' | 'y' | 'z', deltaDeg: number) => void;
  onScaleDelta?: (nodeId: string, axis: 'x' | 'y' | 'z', deltaScale: number) => void;
  onWaypointMove?: (nodeId: string, pointIndex: number, worldPos: Vec3, finished: boolean) => void;
  isTargetPickActive?: () => boolean;
  onGestureStart?: (label: string) => void;
  onGestureEnd?: () => void;
  onDuplicateBeforeDrag?: (nodeId: string) => string | null;
  onPlaceAtPoint?: (pos: Vec3, keepArmed: boolean) => void;
  onPlaceHover?: (pos: Vec3) => void;
  onSelectSocket?: (socketId: string) => void;
  onWalkHudChange?: () => void;
  /** Called for each requested frame, so widgets can follow the camera. */
  onFrame?: () => void;
  onTerrainSculpt?: (worldPos: Vec3, finished: boolean, strengthScale?: number) => void;
  sampleLandHeight?: (worldX: number, worldZ: number) => number | null;
}
