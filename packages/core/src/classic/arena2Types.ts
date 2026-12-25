/**
 * Core binary and JSON data types for Daggerfall ARENA2 formats
 * (BLOCKS.BSA / .RDB, ARCH3D.BSA, TEXTURE.xxx, CLIMATE.PAK, POLITIC.PAK, MAPS.BSA).
 */

import type { NpcDialogueNode } from '../schema.ts';

export const UNUSED_MODEL_DESCRIPTION = '\uFFFD\uFFFD\uFFFD';
export const UNUSED_MODEL_ID = '\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD';
export const RDB_MODEL_REF_SLOTS = 750;
export const METRES_PER_BLOCK_UNIT = 0.025;

export interface RdbModelRef {
  modelId: string;
  modelIdNum: number;
  description: string;
}

export interface RdbAction {
  position: number;
  axis: number;
  duration: number;
  magnitude: number;
  nextObjectOffset: number;
  flags: number;
  previousObjectOffset: number;
  nextObjectIndex: number;
}

export interface RdbModelResource {
  xRotation: number;
  yRotation: number;
  zRotation: number;
  modelIndex: number;
  triggerFlagStartingLock: number;
  soundIndex: number;
  actionOffset: number;
  action: RdbAction;
}

export interface RdbFlatResource {
  position: number;
  textureArchive: number;
  textureRecord: number;
  flags: number;
  magnitude: number;
  soundIndex: number;
  factionOrMobileId: number;
  nextObjectOffset: number;
  action: number;
  /** Optional NPC name and dialogue lines a target writer may emit with this flat. */
  npcPerson?: { Name: string; Lines: string[]; DialogueNodes?: NpcDialogueNode[] };
}

export interface RdbLightResource {
  unknown1: number;
  unknown2: number;
  radius: number;
}

export type RdbObjectType = 'Model' | 'Flat' | 'Light';

export interface RdbObject {
  position: number;
  index: number;
  x: number;
  y: number;
  z: number;
  type: RdbObjectType;
  model?: RdbModelResource;
  flat?: RdbFlatResource;
  light?: RdbLightResource;
}

export interface RdbRoot {
  offset: number;
  objects: RdbObject[];
}

export interface RdbBlockData {
  width: number;
  height: number;
  modelRefs: RdbModelRef[];
  roots: RdbRoot[];
}

export interface Arch3dSubMesh {
  textureArchive: number;
  textureRecord: number;
  startIndex: number;
  primitiveCount: number;
}

/** The triangles one ARCH3D plane became: indices[startIndex .. startIndex + indexCount). */
export interface Arch3dFaceTriRange {
  /** The plane's position in its ARCH3D.BSA record (0..planeCount - 1), the number hiddenFaces lists. */
  rawPlaneIndex: number;
  startIndex: number;
  indexCount: number;
}

export interface Arch3dMesh {
  modelId: number;
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  subMeshes: Arch3dSubMesh[];
  /** In index order. Planes with fewer than 3 points, or too few corners, make no triangles and have no range. */
  faceTriRanges?: Arch3dFaceTriRange[];
}
