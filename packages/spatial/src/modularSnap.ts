import {
  EDGE_DIR,
  degToFileRot,
  fileRotToMat3,
  listAllNodes,
  type AstrolabeDocument,
  type DocNode,
  type EdgeAxis,
  type FileRotation,
  type Mat3,
  type Vec3,
} from '@astrolabe/core';
import type { Aabb3 } from './types.ts';

export type ModularKitId = 'crypt' | 'halls' | 'cavern' | 'doors' | 'exterior';

export type ModularPieceRole =
  | 'cap'
  | 'straight'
  | 'tJunction'
  | 'elbow'
  | 'cross'
  | 'stairs'
  | 'ramp'
  | 'room'
  | 'bossHall'
  | 'door'
  | 'exitDoor';

export interface PieceSocketDef {
  localPos: Vec3;
  facing: EdgeAxis;
  floorY: number;
  label: string;
}

export interface ModularPieceDef {
  modelId: number;
  kit: ModularKitId;
  role: ModularPieceRole;
  label: string;
  shortLabel: string;
  description: string;
  isOverlay?: boolean;
  bounds: Aabb3;
  lightOffset: Vec3;
  sockets: readonly PieceSocketDef[];
}

export interface WorldOpenSocket {
  socketId: string;
  nodeId: string;
  modelId: number;
  kit: ModularKitId;
  socketIndex: number;
  worldPos: Vec3;
  facing: EdgeAxis;
  floorY: number;
}

export interface SnapCandidateTransform {
  t: Vec3;
  rDeg: Vec3;
  yawDeg: number;
  attachSocketIndex: number;
  outgoingSockets: Array<{
    socketIndex: number;
    worldPos: Vec3;
    facing: EdgeAxis;
    floorY: number;
  }>;
  worldBounds: Aabb3;
}

export interface SnapPlacementCheck {
  valid: boolean;
  collides: boolean;
  collidingNodeIds: string[];
  transform: SnapCandidateTransform;
}

export interface MagneticSnapMatch {
  socket: WorldOpenSocket;
  check: SnapPlacementCheck;
  distM: number;
}

const CCW_EDGES: readonly EdgeAxis[] = ['N', 'W', 'S', 'E'];


/** Verified catalog of 23 ARENA2 modular ARCH3D.BSA architecture and door pieces. */
export const MODULAR_ARCH3D_PIECES: readonly ModularPieceDef[] = [
  // Classic Crypt (67xxx) + Vaults (68xxx)
  {
    modelId: 67014,
    kit: 'crypt',
    role: 'cap',
    label: 'Entrance Alcove',
    shortLabel: 'Alcove / Cap',
    description: 'C08',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [{ localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' }],
  },
  {
    modelId: 67000,
    kit: 'crypt',
    role: 'straight',
    label: 'Crypt Corridor',
    shortLabel: 'Corridor',
    description: 'C00',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
    ],
  },
  {
    modelId: 67005,
    kit: 'crypt',
    role: 'tJunction',
    label: 'Crypt T-Junction',
    shortLabel: 'T-Junction',
    description: 'C0E',
    bounds: { min: [-1.6, 0, -3.2], max: [3.2, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [3.2, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 67009,
    kit: 'crypt',
    role: 'elbow',
    label: 'Crypt 90-Deg Elbow',
    shortLabel: 'Elbow Turn',
    description: 'C0I',
    bounds: { min: [-3.2, 0, -3.2], max: [1.6, 3.2, 1.6] },
    lightOffset: [-0.8, 2.5, -0.8],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'Turn Left / North' },
      { localPos: [-3.2, 0, 0], facing: 'W', floorY: 0, label: 'Turn Right / West' },
    ],
  },
  {
    modelId: 67004,
    kit: 'crypt',
    role: 'cross',
    label: 'Crypt 4-Way Cross',
    shortLabel: '4-Way Cross',
    description: 'C0G',
    bounds: { min: [-3.2, 0, -3.2], max: [3.2, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [-3.2, 0, 0], facing: 'W', floorY: 0, label: 'West' },
      { localPos: [3.2, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 67016,
    kit: 'crypt',
    role: 'stairs',
    label: 'Grand Staircase (+6.4m)',
    shortLabel: 'Stairs +6.4m',
    description: 'C1D',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 9.6, 9.6] },
    lightOffset: [0, 5.6, 3.2],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'Climb Up (+6.4m)' },
      { localPos: [0, 6.4, 9.6], facing: 'S', floorY: 6.4, label: 'Descend (-6.4m)' },
    ],
  },
  {
    modelId: 67024,
    kit: 'crypt',
    role: 'ramp',
    label: 'Short Stone Ramp (+3.2m)',
    shortLabel: 'Ramp +3.2m',
    description: 'C0O',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 6.4, 3.2] },
    lightOffset: [0, 3.8, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'Ramp Up (+3.2m)' },
      { localPos: [0, 3.2, 3.2], facing: 'S', floorY: 3.2, label: 'Ramp Down (-3.2m)' },
    ],
  },
  {
    modelId: 68000,
    kit: 'crypt',
    role: 'room',
    label: 'Reliquary Vault',
    shortLabel: 'Vault Room',
    description: 'R01',
    bounds: { min: [-3.2, 0, -3.05], max: [3.05, 4.8, 3.05] },
    lightOffset: [0, 3.2, 0],
    sockets: [{ localPos: [-3.2, 0, 0], facing: 'W', floorY: 0, label: 'West Entry' }],
  },
  {
    modelId: 68001,
    kit: 'crypt',
    role: 'bossHall',
    label: 'Boss Sanctum Hall',
    shortLabel: 'Boss Hall',
    description: 'R01',
    bounds: { min: [-3.2, 0, -3.05], max: [9.45, 4.8, 9.45] },
    lightOffset: [3.2, 3.4, 3.2],
    sockets: [{ localPos: [-3.2, 0, 0], facing: 'W', floorY: 0, label: 'Sanctum Entry' }],
  },

  // Stone Halls (61xxx)
  {
    modelId: 61013,
    kit: 'halls',
    role: 'cap',
    label: 'Hall End Cap',
    shortLabel: 'Hall Cap',
    description: 'C08',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 3.2, 0] },
    lightOffset: [0, 2.5, -1.6],
    sockets: [{ localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' }],
  },
  {
    modelId: 61003,
    kit: 'halls',
    role: 'straight',
    label: 'Hall Corridor',
    shortLabel: 'Corridor',
    description: 'C00',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
    ],
  },
  {
    modelId: 61011,
    kit: 'halls',
    role: 'tJunction',
    label: 'Hall T-Junction',
    shortLabel: 'T-Junction',
    description: 'C01',
    bounds: { min: [-1.6, 0, -3.2], max: [3.2, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [3.2, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 61002,
    kit: 'halls',
    role: 'elbow',
    label: 'Hall 90-Deg Elbow',
    shortLabel: 'Elbow Turn',
    description: 'C0I',
    bounds: { min: [-1.6, 0, -3.2], max: [3.2, 3.2, 1.6] },
    lightOffset: [0.8, 2.5, -0.8],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [3.2, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 61001,
    kit: 'halls',
    role: 'cross',
    label: 'Hall 4-Way Cross',
    shortLabel: '4-Way Cross',
    description: 'C0G',
    bounds: { min: [-3.2, 0, -3.2], max: [3.2, 3.2, 3.2] },
    lightOffset: [0, 2.5, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [-3.2, 0, 0], facing: 'W', floorY: 0, label: 'West' },
      { localPos: [3.2, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 61015,
    kit: 'halls',
    role: 'stairs',
    label: 'Hall Stairs (+3.2m)',
    shortLabel: 'Stairs +3.2m',
    description: 'C1D',
    bounds: { min: [-1.6, 0, -6.4], max: [1.6, 6.4, 6.4] },
    lightOffset: [0, 4.2, 0],
    sockets: [
      { localPos: [0, 0, -6.4], facing: 'N', floorY: 0, label: 'Climb Up (+3.2m)' },
      { localPos: [0, 3.2, 6.4], facing: 'S', floorY: 3.2, label: 'Descend (-3.2m)' },
    ],
  },
  {
    modelId: 61018,
    kit: 'halls',
    role: 'stairs',
    label: 'Hall Grand Stairs (+6.4m)',
    shortLabel: 'Stairs +6.4m',
    description: 'C0D',
    bounds: { min: [-1.6, 0, -3.2], max: [1.6, 9.6, 3.2] },
    lightOffset: [0, 5.6, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'Climb Up (+6.4m)' },
      { localPos: [0, 6.4, 3.2], facing: 'S', floorY: 6.4, label: 'Descend (-6.4m)' },
    ],
  },

  // Cavern / Mine (63xxx)
  {
    modelId: 63003,
    kit: 'cavern',
    role: 'cap',
    label: 'Mine Tunnel Cap',
    shortLabel: 'Mine Cap',
    description: 'C08',
    bounds: { min: [-2.2, 0, -2.2], max: [2.2, 3.15, 3.2] },
    lightOffset: [0, 2.3, 0.4],
    sockets: [{ localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' }],
  },
  {
    modelId: 63000,
    kit: 'cavern',
    role: 'straight',
    label: 'Mine Tunnel',
    shortLabel: 'Tunnel',
    description: 'C00',
    bounds: { min: [-3.8, 0, -4.8], max: [0.6, 3.15, 1.6] },
    lightOffset: [-1.6, 2.3, -1.6],
    sockets: [
      { localPos: [-1.6, 0, -4.8], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [-1.6, 0, 1.6], facing: 'S', floorY: 0, label: 'South' },
    ],
  },
  {
    modelId: 63030,
    kit: 'cavern',
    role: 'tJunction',
    label: 'Mine T-Junction',
    shortLabel: 'T-Junction',
    description: 'C0L',
    bounds: { min: [-2.2, 0, -3.2], max: [3.2, 3.15, 3.2] },
    lightOffset: [0, 2.3, 0],
    sockets: [
      { localPos: [0, 0, -3.2], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 3.2], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [3.2, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 63033,
    kit: 'cavern',
    role: 'elbow',
    label: 'Mine 90-Deg Bend',
    shortLabel: 'Mine Bend',
    description: 'C0I',
    bounds: { min: [-4.8, 0, -3.8], max: [0.6, 3.15, 1.6] },
    lightOffset: [-1.6, 2.3, -1.6],
    sockets: [
      { localPos: [-1.6, 0, 1.6], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [-4.8, 0, -1.6], facing: 'W', floorY: 0, label: 'West' },
    ],
  },
  {
    modelId: 63040,
    kit: 'cavern',
    role: 'ramp',
    label: 'Mine Slope (+3.2m)',
    shortLabel: 'Slope +3.2m',
    description: 'C0O',
    bounds: { min: [-3.8, 0, -4.8], max: [0.6, 6.35, 1.6] },
    lightOffset: [-1.6, 3.8, -1.6],
    sockets: [
      { localPos: [-1.6, 0, 1.6], facing: 'S', floorY: 0, label: 'Slope Up (+3.2m)' },
      { localPos: [-1.6, 3.2, -4.8], facing: 'N', floorY: 3.2, label: 'Slope Down (-3.2m)' },
    ],
  },

  // Universal Doors
  {
    modelId: 55005,
    kit: 'doors',
    role: 'door',
    label: 'Ironbound Door',
    shortLabel: 'Vault Door',
    description: 'DOR',
    isOverlay: true,
    bounds: { min: [0, 0, -0.15], max: [1.2, 2.23, 0] },
    lightOffset: [0.6, 2.2, 0],
    sockets: [{ localPos: [0.6, 0, -0.08], facing: 'N', floorY: 0, label: 'Threshold' }],
  },
  {
    modelId: 70300,
    kit: 'doors',
    role: 'exitDoor',
    label: 'Dungeon Exit Door',
    shortLabel: 'Exit Door',
    description: 'EXT',
    isOverlay: true,
    bounds: { min: [0, 0, -0.63], max: [0, 2.25, 0.63] },
    lightOffset: [0, 2.0, 0],
    sockets: [{ localPos: [0, 0, 0], facing: 'W', floorY: 0, label: 'Exit Frame' }],
  },

  // Exterior Architecture, Courtyards, Entrances, and Village Structures (verified in ARENA2 ARCH3D.BSA)
  {
    modelId: 445,
    kit: 'exterior',
    role: 'straight',
    label: 'City Wall Straight (25.6m)',
    shortLabel: 'City Wall',
    description: 'WLL',
    bounds: { min: [-12.8, 0, -4.8], max: [12.8, 10.85, 4.8] },
    lightOffset: [0, 9.0, 0],
    sockets: [
      { localPos: [-12.8, 0, 0], facing: 'W', floorY: 0, label: 'West Join' },
      { localPos: [12.8, 0, 0], facing: 'E', floorY: 0, label: 'East Join' },
    ],
  },
  {
    modelId: 446,
    kit: 'exterior',
    role: 'door',
    label: 'City Gatehouse (Open)',
    shortLabel: 'Gate (Open)',
    description: 'WLL',
    bounds: { min: [-12.8, 0, -4.8], max: [12.8, 10.85, 4.8] },
    lightOffset: [0, 7.2, 0],
    sockets: [
      { localPos: [-12.8, 0, 0], facing: 'W', floorY: 0, label: 'West Join' },
      { localPos: [12.8, 0, 0], facing: 'E', floorY: 0, label: 'East Join' },
    ],
  },
  {
    modelId: 447,
    kit: 'exterior',
    role: 'door',
    label: 'City Gatehouse (Closed)',
    shortLabel: 'Gate (Closed)',
    description: 'WLL',
    bounds: { min: [-12.8, 0, -4.8], max: [12.8, 10.85, 4.8] },
    lightOffset: [0, 7.2, 0],
    sockets: [
      { localPos: [-12.8, 0, 0], facing: 'W', floorY: 0, label: 'West Join' },
      { localPos: [12.8, 0, 0], facing: 'E', floorY: 0, label: 'East Join' },
    ],
  },
  {
    modelId: 444,
    kit: 'exterior',
    role: 'cross',
    label: 'Corner Bastion Tower',
    shortLabel: 'Corner Tower',
    description: 'WLL',
    bounds: { min: [-8.4, 0, -8.35], max: [8.4, 14.45, 8.35] },
    lightOffset: [0, 12.0, 0],
    sockets: [
      { localPos: [0, 0, -8.35], facing: 'N', floorY: 0, label: 'North Join' },
      { localPos: [0, 0, 8.35], facing: 'S', floorY: 0, label: 'South Join' },
      { localPos: [-8.4, 0, 0], facing: 'W', floorY: 0, label: 'West Join' },
      { localPos: [8.4, 0, 0], facing: 'E', floorY: 0, label: 'East Join' },
    ],
  },
  {
    modelId: 754,
    kit: 'exterior',
    role: 'straight',
    label: 'Courtyard Wall (16m)',
    shortLabel: 'Wall 16m',
    description: 'GRV',
    bounds: { min: [-8, 0, -0.4], max: [8, 1.8, 0.4] },
    lightOffset: [0, 2.2, 0],
    sockets: [
      { localPos: [-8, 0, 0], facing: 'W', floorY: 0, label: 'West Join' },
      { localPos: [8, 0, 0], facing: 'E', floorY: 0, label: 'East Join' },
    ],
  },
  {
    modelId: 752,
    kit: 'exterior',
    role: 'straight',
    label: 'Courtyard Wall (32m)',
    shortLabel: 'Wall 32m',
    description: 'GRV',
    bounds: { min: [-16, 0, -0.4], max: [16, 1.8, 0.4] },
    lightOffset: [0, 2.2, 0],
    sockets: [
      { localPos: [-16, 0, 0], facing: 'W', floorY: 0, label: 'West Join' },
      { localPos: [16, 0, 0], facing: 'E', floorY: 0, label: 'East Join' },
    ],
  },
  {
    modelId: 753,
    kit: 'exterior',
    role: 'cap',
    label: 'Courtyard Pillar Segment',
    shortLabel: 'Short Wall',
    description: 'GRV',
    bounds: { min: [-0.4, 0, -1.8], max: [0.4, 1.8, 1.8] },
    lightOffset: [0, 2.2, 0],
    sockets: [
      { localPos: [0, 0, -1.8], facing: 'N', floorY: 0, label: 'North Join' },
      { localPos: [0, 0, 1.8], facing: 'S', floorY: 0, label: 'South Join' },
    ],
  },
  {
    modelId: 750,
    kit: 'exterior',
    role: 'cross',
    label: 'Courtyard Enclosure Corner',
    shortLabel: 'Courtyard Cross',
    description: 'GRV',
    bounds: { min: [-5.8, 0, -5.8], max: [5.8, 1.8, 5.8] },
    lightOffset: [0, 2.2, 0],
    sockets: [
      { localPos: [0, 0, -5.8], facing: 'N', floorY: 0, label: 'North' },
      { localPos: [0, 0, 5.8], facing: 'S', floorY: 0, label: 'South' },
      { localPos: [-5.8, 0, 0], facing: 'W', floorY: 0, label: 'West' },
      { localPos: [5.8, 0, 0], facing: 'E', floorY: 0, label: 'East' },
    ],
  },
  {
    modelId: 43800,
    kit: 'exterior',
    role: 'room',
    label: 'Barrow Crypt Entrance',
    shortLabel: 'Crypt Mound',
    description: 'CRP',
    bounds: { min: [-6, -2.09, -7.91], max: [6, 4.18, 6.89] },
    lightOffset: [0, 2.4, 4.0],
    sockets: [
      { localPos: [0, 0, 6.89], facing: 'S', floorY: 0, label: 'South Entry' },
      { localPos: [0, 0, -7.91], facing: 'N', floorY: 0, label: 'North Rear' },
    ],
  },
  {
    modelId: 43111,
    kit: 'exterior',
    role: 'room',
    label: 'Ruined Shrine Gazebo',
    shortLabel: 'Shrine Gazebo',
    description: 'SHR',
    bounds: { min: [-2.88, -2.22, -2.71], max: [2.88, 2.2, 3.06] },
    lightOffset: [0, 2.0, 0],
    sockets: [{ localPos: [0, 0, 3.06], facing: 'S', floorY: 0, label: 'South Approach' }],
  },
  {
    modelId: 125,
    kit: 'exterior',
    role: 'room',
    label: 'Village Timber House',
    shortLabel: 'Village House',
    description: 'HSG',
    bounds: { min: [-5.2, 0, -6.8], max: [5.2, 5.23, 6.8] },
    lightOffset: [0, 3.2, 0],
    sockets: [
      { localPos: [0, 0, -6.8], facing: 'N', floorY: 0, label: 'North Porch' },
      { localPos: [0, 0, 6.8], facing: 'S', floorY: 0, label: 'South Porch' },
    ],
  },
  {
    modelId: 532,
    kit: 'exterior',
    role: 'bossHall',
    label: 'Stone Keep Annex',
    shortLabel: 'Keep Annex',
    description: 'CAS',
    bounds: { min: [-4.8, 0, -6.4], max: [4.8, 3.23, 6.4] },
    lightOffset: [0, 2.8, 0],
    sockets: [
      { localPos: [0, 0, -6.4], facing: 'N', floorY: 0, label: 'North Front' },
      { localPos: [0, 0, 6.4], facing: 'S', floorY: 0, label: 'South Front' },
    ],
  },
];

const PIECE_BY_ID = new Map<number, ModularPieceDef>(
  MODULAR_ARCH3D_PIECES.map((p) => [p.modelId, p]),
);

function roundCoord(n: number): number {
  return Number(n.toFixed(3));
}

function mulMat3Vec3(m: Mat3, v: Vec3): Vec3 {
  return [
    roundCoord(m[0] * v[0] + m[1] * v[1] + m[2] * v[2]),
    roundCoord(m[3] * v[0] + m[4] * v[1] + m[5] * v[2]),
    roundCoord(m[6] * v[0] + m[7] * v[1] + m[8] * v[2]),
  ];
}

export function rotatePointY(v: Vec3, yawDeg: number): Vec3 {
  const m = fileRotToMat3(degToFileRot([0, yawDeg, 0]));
  return mulMat3Vec3(m, v);
}

export function oppositeFacing(edge: EdgeAxis): EdgeAxis {
  switch (edge) {
    case 'N':
      return 'S';
    case 'S':
      return 'N';
    case 'E':
      return 'W';
    case 'W':
      return 'E';
  }
}

function scaled(v: Vec3, s: Vec3): Vec3 {
  return [v[0] * s[0], v[1] * s[1], v[2] * s[2]];
}

function placedBounds(piece: ModularPieceDef, node: DocNode): Aabb3 {
  const local = { min: scaled(piece.bounds.min, node.s), max: scaled(piece.bounds.max, node.s) };
  return transformBounds(local, fileRotToMat3(node.r as FileRotation), node.t);
}

function facingFromMat3(m: Mat3, localEdge: EdgeAxis, s: Vec3 = [1, 1, 1]): EdgeAxis {
  const [x, , z] = EDGE_DIR[localEdge];
  const dir = mulMat3Vec3(m, [x * (s[0] < 0 ? -1 : 1), 0, z * (s[2] < 0 ? -1 : 1)]);
  if (Math.abs(dir[0]) >= Math.abs(dir[2])) {
    return dir[0] >= 0 ? 'E' : 'W';
  }
  return dir[2] >= 0 ? 'S' : 'N';
}

function transformBounds(localBounds: Aabb3, m: Mat3, offset: Vec3): Aabb3 {
  const xs = [localBounds.min[0], localBounds.max[0]];
  const ys = [localBounds.min[1], localBounds.max[1]];
  const zs = [localBounds.min[2], localBounds.max[2]];
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        const rp = mulMat3Vec3(m, [x, y, z]);
        const wx = roundCoord(rp[0] + offset[0]);
        const wy = roundCoord(rp[1] + offset[1]);
        const wz = roundCoord(rp[2] + offset[2]);
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function getModularPieceByModelId(modelId: number): ModularPieceDef | undefined {
  return PIECE_BY_ID.get(Math.round(modelId));
}

export function listModularPieces(
  kit: ModularKitId | 'all' = 'all',
  includeSharedChambers = false,
): ModularPieceDef[] {
  if (kit === 'all') return [...MODULAR_ARCH3D_PIECES];
  const base = MODULAR_ARCH3D_PIECES.filter((p) => p.kit === kit);
  if (kit === 'halls' && includeSharedChambers) {
    const shared = MODULAR_ARCH3D_PIECES.filter((p) => p.modelId === 68000 || p.modelId === 68001);
    return [...base, ...shared];
  }
  return base;
}

/** Returns a 1-socket cap for the kit, or null when the kit has none (sealing would add open ends). */
export function pickSealCapPiece(kit: ModularKitId): ModularPieceDef | null {
  const id = kit === 'halls' ? 61013 : kit === 'cavern' ? 63003 : kit === 'exterior' ? null : 67014;
  const cap = id === null ? undefined : PIECE_BY_ID.get(id);
  return cap && cap.sockets.length === 1 ? cap : null;
}

export function makeSocketId(nodeId: string, socketIndex: number): string {
  return `${nodeId}::${socketIndex}`;
}

function nodeArchModelId(node: DocNode): number | null {
  const ref = node.components.find((c) => c.kind === 'archRef');
  return ref && ref.kind === 'archRef' ? ref.modelId : null;
}

function collectArchSockets(doc: AstrolabeDocument): WorldOpenSocket[] {
  const allSockets: WorldOpenSocket[] = [];
  for (const node of listAllNodes(doc)) {
    if (node.visible === false) continue;
    const modelId = nodeArchModelId(node);
    if (modelId === null) continue;
    const piece = PIECE_BY_ID.get(modelId);
    if (!piece || piece.isOverlay) continue;
    const mat = fileRotToMat3(node.r as FileRotation);
    for (let si = 0; si < piece.sockets.length; si++) {
      const s = piece.sockets[si]!;
      const rp = mulMat3Vec3(mat, scaled(s.localPos, node.s));
      const worldPos: Vec3 = [
        roundCoord(node.t[0] + rp[0]),
        roundCoord(node.t[1] + rp[1]),
        roundCoord(node.t[2] + rp[2]),
      ];
      allSockets.push({
        socketId: makeSocketId(node.id, si),
        nodeId: node.id,
        modelId,
        kit: piece.kit,
        socketIndex: si,
        worldPos,
        facing: facingFromMat3(mat, s.facing, node.s),
        floorY: worldPos[1],
      });
    }
  }
  return allSockets;
}

function pairArchSockets(allSockets: readonly WorldOpenSocket[]): { paired: Set<string>; pairs: Array<[string, string]> } {
  const paired = new Set<string>();
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < allSockets.length; i++) {
    const a = allSockets[i]!;
    if (paired.has(a.socketId)) continue;
    for (let j = i + 1; j < allSockets.length; j++) {
      const b = allSockets[j]!;
      if (a.nodeId === b.nodeId || paired.has(b.socketId)) continue;
      if (a.facing === oppositeFacing(b.facing) && dist3(a.worldPos, b.worldPos) <= 0.35) {
        paired.add(a.socketId);
        paired.add(b.socketId);
        pairs.push([a.nodeId, b.nodeId]);
        break;
      }
    }
  }
  return { paired, pairs };
}

/** Extracts all unpaired doorway sockets across non-overlay modular ARCH3D nodes. */
export function listOpenArchSockets(doc: AstrolabeDocument): WorldOpenSocket[] {
  const all = collectArchSockets(doc);
  const { paired } = pairArchSockets(all);
  return all.filter((s) => !paired.has(s.socketId));
}

/** Node id pairs of modular ARCH3D pieces whose sockets are flush-paired. */
export function listPairedArchNodes(doc: AstrolabeDocument): Array<[string, string]> {
  return pairArchSockets(collectArchSockets(doc)).pairs;
}

/** Id of the non-overlay modular ARCH3D piece whose world bounds contain pos, if any. */
export function findModularPieceAt(doc: AstrolabeDocument, pos: Vec3): string | null {
  for (const node of listAllNodes(doc)) {
    if (node.visible === false) continue;
    const modelId = nodeArchModelId(node);
    const piece = modelId === null ? undefined : PIECE_BY_ID.get(modelId);
    if (!piece || piece.isOverlay) continue;
    const bb = placedBounds(piece, node);
    const inside = [0, 1, 2].every((k) => pos[k]! >= bb.min[k]! - 0.05 && pos[k]! <= bb.max[k]! + 0.05);
    if (inside) return node.id;
  }
  return null;
}

function solveYawDeg(srcFacing: EdgeAxis, wantFacing: EdgeAxis): number {
  const srcIdx = CCW_EDGES.indexOf(srcFacing);
  const dstIdx = CCW_EDGES.indexOf(wantFacing);
  const steps = ((dstIdx - srcIdx) + 4) % 4;
  return steps === 3 ? -90 : steps * 90;
}

/** Computes exact world transform placing piece's attachSocket flush against target socket. */
export function solvePieceSnapTransform(
  piece: ModularPieceDef,
  target: Pick<WorldOpenSocket, 'worldPos' | 'facing' | 'floorY'>,
  attachSocketIndex = 0,
): SnapCandidateTransform {
  const count = Math.max(1, piece.sockets.length);
  const idx = ((Math.round(attachSocketIndex) % count) + count) % count;
  const src = piece.sockets[idx]!;
  const wantFacing = oppositeFacing(target.facing);
  const yawDeg = solveYawDeg(src.facing, wantFacing);
  const mat = fileRotToMat3(degToFileRot([0, yawDeg, 0]));
  const rotatedLocal = mulMat3Vec3(mat, src.localPos);

  const t: Vec3 = [
    roundCoord(target.worldPos[0] - rotatedLocal[0]),
    roundCoord(target.worldPos[1] - rotatedLocal[1]),
    roundCoord(target.worldPos[2] - rotatedLocal[2]),
  ];
  const worldBounds = transformBounds(piece.bounds, mat, t);
  const outgoingSockets: SnapCandidateTransform['outgoingSockets'] = [];
  for (let i = 0; i < piece.sockets.length; i++) {
    if (i === idx) continue;
    const os = piece.sockets[i]!;
    const rp = mulMat3Vec3(mat, os.localPos);
    const wp: Vec3 = [
      roundCoord(t[0] + rp[0]),
      roundCoord(t[1] + rp[1]),
      roundCoord(t[2] + rp[2]),
    ];
    outgoingSockets.push({
      socketIndex: i,
      worldPos: wp,
      facing: facingFromMat3(mat, os.facing),
      floorY: wp[1],
    });
  }

  return {
    t,
    rDeg: [0, yawDeg, 0],
    yawDeg,
    attachSocketIndex: idx,
    outgoingSockets,
    worldBounds,
  };
}

function boxesOverlapInterior(a: Aabb3, b: Aabb3, margin = 0.25): boolean {
  const ox = Math.min(a.max[0], b.max[0]) - Math.max(a.min[0], b.min[0]);
  const oy = Math.min(a.max[1], b.max[1]) - Math.max(a.min[1], b.min[1]);
  const oz = Math.min(a.max[2], b.max[2]) - Math.max(a.min[2], b.min[2]);
  return ox > margin && oy > margin && oz > margin;
}

/** Evaluates snap alignment plus AABB collision against all existing non-overlay modular pieces. */
export function evaluateSnapPlacement(
  doc: AstrolabeDocument,
  piece: ModularPieceDef,
  target: Pick<WorldOpenSocket, 'worldPos' | 'facing' | 'floorY'>,
  attachSocketIndex = 0,
): SnapPlacementCheck {
  const transform = solvePieceSnapTransform(piece, target, attachSocketIndex);
  if (piece.isOverlay) {
    return { valid: true, collides: false, collidingNodeIds: [], transform };
  }

  const collidingNodeIds: string[] = [];
  for (const node of listAllNodes(doc)) {
    if (node.visible === false) continue;
    const modelId = nodeArchModelId(node);
    if (modelId === null) continue;
    const existingPiece = PIECE_BY_ID.get(modelId);
    if (!existingPiece || existingPiece.isOverlay) continue;
    const existingBounds = placedBounds(existingPiece, node);
    if (boxesOverlapInterior(transform.worldBounds, existingBounds, 0.25)) {
      collidingNodeIds.push(node.id);
    }
  }

  return {
    valid: collidingNodeIds.length === 0,
    collides: collidingNodeIds.length > 0,
    collidingNodeIds,
    transform,
  };
}

/** Finds the closest open doorway socket within maxDistM of a 3D cursor coordinate. */
export function findNearestMagneticSnap(
  doc: AstrolabeDocument,
  piece: ModularPieceDef,
  cursorPos: Vec3,
  opts?: { maxDistM?: number; attachSocketIndex?: number },
): MagneticSnapMatch | null {
  const maxDistM = opts?.maxDistM ?? 4.5;
  const open = listOpenArchSockets(doc);
  let best: MagneticSnapMatch | null = null;
  for (const socket of open) {
    const d = dist3(socket.worldPos, cursorPos);
    if (d > maxDistM) continue;
    if (!best || d < best.distM) {
      const check = evaluateSnapPlacement(doc, piece, socket, opts?.attachSocketIndex ?? 0);
      best = { socket, check, distM: roundCoord(d) };
    }
  }
  return best;
}
