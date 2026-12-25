import { mulMat3, rotX, rotY, rotZ, type Vec3 } from '@astrolabe/core';

/** Where an action has carried a node: apply maps an authored point to its current place, invert maps it back. */
export interface NodeMotion {
  apply: (p: Readonly<Vec3>) => Vec3;
  invert: (p: Readonly<Vec3>) => Vec3;
}

export type NodeMotions = ReadonlyMap<string, NodeMotion>;

/** Turns about the pivot in the renderer's Ry * Rx * Rz order, then translates by offset. */
export function nodeMotion(pivot: Readonly<Vec3>, offset: Readonly<Vec3>, rotation: Readonly<Vec3>): NodeMotion {
  const m = mulMat3(mulMat3(rotY(rotation[1]), rotX(rotation[0])), rotZ(rotation[2]));
  const turn = (x: number, y: number, z: number, inverse: boolean): Vec3 =>
    inverse
      ? [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z]
      : [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
  return {
    apply: (p) => {
      const r = turn(p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2], false);
      return [r[0] + pivot[0] + offset[0], r[1] + pivot[1] + offset[1], r[2] + pivot[2] + offset[2]];
    },
    invert: (p) => {
      const r = turn(p[0] - offset[0] - pivot[0], p[1] - offset[1] - pivot[1], p[2] - offset[2] - pivot[2], true);
      return [r[0] + pivot[0], r[1] + pivot[1], r[2] + pivot[2]];
    },
  };
}
