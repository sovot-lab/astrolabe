import type { FaceUvAlign, Vec3 } from '@astrolabe/core';
import type { CustomMeshFace, CustomMeshFaceUv } from '../classic/classicTypes.ts';
import { CLASSIC_UNITS_PER_TEXEL, computeFaceNormal, uvAxes } from '../classic/modelExport.ts';

// The model writer assumes 64 px textures, where one studio repeat (3.2 m) is 2 classic units per texel.
const TEXELS_PER_REPEAT = 64;

const along = (v: Vec3, axis: number, sign = 1): number => Math.sign(v[axis]! * sign) || 1;

/** +1 or -1 per texture axis: how the writer's axes are mirrored against the studio's planar axes on this face. */
function mirrorSigns(n: Vec3): [number, number] {
  const axes = uvAxes(n, 0);
  const [x, y, z] = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])];
  if (y >= x && y >= z) return [along(axes.u, 0), along(axes.v, 2)];
  return [along(axes.u, x >= z ? 2 : 0), along(axes.v, 1, -1)];
}

/**
 * Converts studio face alignment (repeats; scale multiplies) to the classic model's (texels; scale divides).
 * `skewed` is true when an uneven scale meets a rotation that is not a quarter turn, which has no exact form.
 */
export function classicFaceUv(points: readonly Vec3[], corners: number[], uv: FaceUvAlign | undefined): { uv: CustomMeshFaceUv; skewed: boolean } {
  let [su, sv] = [uv?.scale?.[0] || 1, uv?.scale?.[1] || 1];
  const angle = uv?.angle ?? 0;
  const [mu, mv] = mirrorSigns(computeFaceNormal(points, { points: corners } as CustomMeshFace));
  const quarters = angle / 90;
  const quarterTurn = Math.abs(quarters - Math.round(quarters)) < 1e-6;
  if (quarterTurn && Math.abs(Math.round(quarters)) % 2 === 1) [su, sv] = [sv, su];
  return {
    uv: {
      scaleU: CLASSIC_UNITS_PER_TEXEL / su,
      scaleV: CLASSIC_UNITS_PER_TEXEL / sv,
      offsetU: mu * (uv?.offset?.[0] ?? 0) * TEXELS_PER_REPEAT,
      offsetV: mv * (uv?.offset?.[1] ?? 0) * TEXELS_PER_REPEAT,
      angle: angle === 0 ? 0 : -mu * mv * angle,
    },
    skewed: !quarterTurn && Math.abs(su - sv) > 1e-6,
  };
}
