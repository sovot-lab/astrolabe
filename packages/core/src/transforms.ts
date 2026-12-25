import {
  applyMat3,
  degToFileUnits,
  fileRotToMat3,
  fileRotToQuat,
  fileUnitsToDeg,
  finiteOr,
  METRES_PER_UNIT,
  mulMat3,
  quatToFileRot,
  quatToMat3,
  rotX,
  rotY,
  rotZ,
  type Mat3,
} from './math.ts';
import type { DocNode, FileRotation, Quat, Vec3 } from './schema.ts';

export const RMB_BLOCK_UNITS = 4096;
export const RMB_BLOCK_METRES = RMB_BLOCK_UNITS * METRES_PER_UNIT;
export const RMB_PROPS_OFFSET_Y = -4;
export const RMB_BLOCK_FLATS_OFFSET_Y = -6;
export const RMB_NATURE_FLATS_OFFSET_Y = -2;
export const RMB_NATURE_ARCHIVE_MIN = 500;
export const RMB_NATURE_ARCHIVE_MAX = 511;

export function normalizeQuat(q: readonly number[]): Quat | null {
  if (q.length !== 4) return null;
  const x = q[0]!;
  const y = q[1]!;
  const z = q[2]!;
  const w = q[3]!;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(w)) return null;
  const len = Math.hypot(x, y, z, w);
  if (len <= 1e-8) return null;
  return [x / len, y / len, z / len, w / len];
}

/** Rotation order Rz * Rx * Ry with negated classic angles (2048 units per turn), matching dungeon blocks. */
export function rdbEulerToMat3(rot: FileRotation): Mat3 {
  return fileRotToMat3(rot);
}

/** Rotation order Ry * Rx * Rz with negated classic angles (2048 units per turn), matching exterior RMB layout. */
export function rmbEulerToMat3(rot: FileRotation): Mat3 {
  const rx = (fileUnitsToDeg(rot[0]) * Math.PI) / 180;
  const ry = (fileUnitsToDeg(rot[1]) * Math.PI) / 180;
  const rz = (fileUnitsToDeg(rot[2]) * Math.PI) / 180;
  return mulMat3(mulMat3(rotY(ry), rotX(rx)), rotZ(rz));
}

/** Inverse of rmbEulerToMat3, in whole file units. */
export function mat3ToRmbEuler(m: Mat3): FileRotation {
  const units = (rad: number): number => Math.round(degToFileUnits((rad * 180) / Math.PI)) || 0;
  const sinX = -m[5];
  if (Math.abs(sinX) > 0.99999) return [units(Math.sign(sinX) * (Math.PI / 2)), units(Math.atan2(-m[6], m[0])), 0];
  return [units(Math.asin(sinX)), units(Math.atan2(m[2], m[8])), units(Math.atan2(m[3], m[4]))];
}

/** Resolves a node's rotation matrix, honoring quaternion `node.q` when finite and else Euler `node.r`. */
export function nodeRotationMat3(node: Pick<DocNode, 'r' | 'q'>): Mat3 {
  if (node.q) {
    const unit = normalizeQuat(node.q);
    if (unit) return quatToMat3(unit);
  }
  return rdbEulerToMat3(node.r);
}

/** The node's effective classic rotation: derived from `q` when present (q is authoritative), else `r`. */
export function nodeFileRotation(node: Pick<DocNode, 'r' | 'q'>): FileRotation {
  const unit = node.q ? normalizeQuat(node.q) : null;
  return unit ? quatToFileRot(unit) : [node.r[0], node.r[1], node.r[2]];
}

/** The `{ r, q }` pair for a classic rotation, so writers always store both in agreement. */
export function rotationFields(r: FileRotation): { r: FileRotation; q: Quat } {
  const q = normalizeQuat(fileRotToQuat(r));
  return { r: [r[0], r[1], r[2]], q: q ?? [0, 0, 0, 1] };
}

/** Sets `r` and the matching unit quaternion `q` on a node in one step. */
export function setNodeRotation(node: Pick<DocNode, 'r' | 'q'>, r: FileRotation): void {
  const next = rotationFields(r);
  node.r = next.r;
  node.q = next.q;
}

/** Computes building origin and rotation matrix inside a classic 4096-unit exterior block. */
export function rmbBuildingTransform(building: {
  xPos: number;
  zPos: number;
  yRotation: number;
}): { origin: Vec3; mat: Mat3 } {
  return {
    origin: [
      finiteOr(building.xPos, 0) * METRES_PER_UNIT,
      0,
      (RMB_BLOCK_UNITS - finiteOr(building.zPos, 0)) * METRES_PER_UNIT,
    ],
    mat: rmbEulerToMat3([0, building.yRotation, 0]),
  };
}

/** Transforms a building exterior 3D model placement into local block meters and combined rotation. */
export function rmbExteriorModelWorldTransform(
  building: { xPos: number; zPos: number; yRotation: number },
  obj: { xPos: number; yPos: number; zPos: number; xRotation?: number; yRotation: number; zRotation?: number },
): { t: Vec3; mat: Mat3 } {
  const b = rmbBuildingTransform(building);
  const localPos: Vec3 = [
    obj.xPos * METRES_PER_UNIT,
    -obj.yPos * METRES_PER_UNIT,
    obj.zPos * METRES_PER_UNIT,
  ];
  const rotated = applyMat3(b.mat, localPos);
  const modelMat = rmbEulerToMat3([obj.xRotation ?? 0, obj.yRotation, obj.zRotation ?? 0]);
  return {
    t: [b.origin[0] + rotated[0], b.origin[1] + rotated[1], b.origin[2] + rotated[2]],
    mat: mulMat3(b.mat, modelMat),
  };
}

/** Computes a misc 3D object placement inside a classic exterior block. */
export function rmbMiscModelWorldTransform(obj: {
  xPos: number;
  yPos: number;
  zPos: number;
  xRotation?: number;
  yRotation: number;
  zRotation?: number;
}): { t: Vec3; mat: Mat3 } {
  return {
    t: [
      obj.xPos * METRES_PER_UNIT,
      (-obj.yPos + RMB_PROPS_OFFSET_Y) * METRES_PER_UNIT,
      (obj.zPos + RMB_BLOCK_UNITS) * METRES_PER_UNIT,
    ],
    mat: rmbEulerToMat3([obj.xRotation ?? 0, obj.yRotation, obj.zRotation ?? 0]),
  };
}

/** Places a building exterior flat in block-local meters, rotated with its building like exterior models. */
export function rmbExteriorFlatWorldPos(
  building: { xPos: number; zPos: number; yRotation: number },
  flat: { xPos: number; yPos: number; zPos: number; textureArchive: number },
): Vec3 {
  const b = rmbBuildingTransform(building);
  const isNature = flat.textureArchive >= RMB_NATURE_ARCHIVE_MIN && flat.textureArchive <= RMB_NATURE_ARCHIVE_MAX;
  const offsetY = isNature ? RMB_NATURE_FLATS_OFFSET_Y : RMB_BLOCK_FLATS_OFFSET_Y;
  const local = applyMat3(b.mat, [
    flat.xPos * METRES_PER_UNIT,
    (-flat.yPos + offsetY) * METRES_PER_UNIT,
    flat.zPos * METRES_PER_UNIT,
  ]);
  return [b.origin[0] + local[0], b.origin[1] + local[1], b.origin[2] + local[2]];
}

/** Computes a misc flat or ground scenery tile placement in block-local meters. */
export function rmbMiscFlatWorldPos(flat: { xPos: number; yPos: number; zPos: number }): Vec3 {
  return [
    flat.xPos * METRES_PER_UNIT,
    (-flat.yPos + RMB_BLOCK_FLATS_OFFSET_Y) * METRES_PER_UNIT,
    (flat.zPos + RMB_BLOCK_UNITS) * METRES_PER_UNIT,
  ];
}

