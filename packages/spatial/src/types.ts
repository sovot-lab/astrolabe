import type { EdgeAxis, Vec3 } from '@astrolabe/core';

export interface Aabb3 {
  min: Vec3;
  max: Vec3;
}

export interface Arch3dMeshData {
  modelId: number;
  positions: readonly number[];
  indices: readonly number[];
}

export interface SpatialMeshInstance {
  id: string;
  nodeId: string;
  parentBlockId: string;
  positions: Float32Array;
  indices: Uint32Array;
  bounds: Aabb3;
  isBillboard?: boolean;
  isShellOrCeiling?: boolean;
  editorOnly?: boolean;
  walkOnly?: boolean;
  faceIndexByTri?: readonly number[];
}

export interface SpatialRayHit {
  nodeId: string;
  instanceId: string;
  faceIndex: number;
  distance: number;
  point: Vec3;
  normal: Vec3;
  tri: [Vec3, Vec3, Vec3];
}

export interface FloorSample {
  y: number;
  nodeId: string;
  normalY: number;
}

export interface FloorLevelBookmark {
  id: string;
  label: string;
  floorY: number;
  sliceY: number;
  nodeCount: number;
}

export interface DoorwayPortal {
  edge: EdgeAxis;
  slot: 0 | 1;
  blockName: string;
  roomNodeId: string;
  worldPos: Vec3;
  floorY: number;
  widthM: number;
  heightM: number;
  source: 'doorSocket' | 'rdbEdge';
}

export interface ClassicStitchCandidate {
  blockName: string;
  gridX: number;
  gridZ: number;
  sharedEdge: EdgeAxis;
  oppositeEdge: EdgeAxis;
  slot: 0 | 1;
  deltaY: number;
  score: number;
}

export interface SpatialSocketPair {
  aRoomId: string;
  bRoomId: string;
  edgeA: EdgeAxis;
  edgeB: EdgeAxis;
  slot: 0 | 1;
  distanceM: number;
  deltaY: number;
  aligned: boolean;
}

export interface SpatialConnectivityReport {
  portals: DoorwayPortal[];
  pairs: SpatialSocketPair[];
  openPortals: DoorwayPortal[];
  warnings: string[];
}
