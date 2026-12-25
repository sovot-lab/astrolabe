import type {
  FaceUvAlign,
  FileRotation,
  MeshFace,
  PrimComponent,
  Quat,
  TriggerComponent,
  Vec3,
} from './schema.ts';

export const UNITS_PER_METRE = 40;
export const METRES_PER_UNIT = 0.025;
export const ROTATION_UNITS = 2048;
export const CLASSIC_BLOCK_METRES = 51.2;

/** Classic RDB light radius (u16 units) to meters; exact for every u16 because u * 0.025 has at most 3 decimals. */
export function classicLightRadiusToMetres(units: number): number {
  return Number((units * METRES_PER_UNIT).toFixed(4));
}

/** Meters back to a classic RDB light radius, clamped to the u16 range with a 1-unit floor. */
export function metresToClassicLightRadius(metres: number): number {
  return Math.max(1, Math.min(0xffff, Math.round(metres * UNITS_PER_METRE)));
}

export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number,
];

export function finiteOr(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function wrapFileUnits(v: number): number {
  const r = Math.round(finiteOr(v, 0));
  const m = ((r % ROTATION_UNITS) + ROTATION_UNITS) % ROTATION_UNITS;
  return m >= ROTATION_UNITS / 2 ? m - ROTATION_UNITS : m;
}

export function fileUnitsToDeg(u: number): number {
  return (-finiteOr(u, 0) * 360) / ROTATION_UNITS;
}

export function degToFileUnits(deg: number): number {
  return Math.round((-finiteOr(deg, 0) * ROTATION_UNITS) / 360);
}

export function fileRotToDeg(rot: FileRotation): Vec3 {
  return [fileUnitsToDeg(rot[0]), fileUnitsToDeg(rot[1]), fileUnitsToDeg(rot[2])];
}

export function degToFileRot(deg: Vec3): FileRotation {
  return [degToFileUnits(deg[0]), degToFileUnits(deg[1]), degToFileUnits(deg[2])];
}

export function mulMat3(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

export function rotX(rad: number): Mat3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

export function rotY(rad: number): Mat3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

export function rotZ(rad: number): Mat3 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** Rotation order Rz * Rx * Ry with negated classic angles (2048 units per turn). */
export function fileRotToMat3(rot: FileRotation): Mat3 {
  const rx = (fileUnitsToDeg(rot[0]) * Math.PI) / 180;
  const ry = (fileUnitsToDeg(rot[1]) * Math.PI) / 180;
  const rz = (fileUnitsToDeg(rot[2]) * Math.PI) / 180;
  return mulMat3(mulMat3(rotZ(rz), rotX(rx)), rotY(ry));
}

export function mat3ToFileRot(m: Mat3): FileRotation {
  const sa = clamp(m[7], -1, 1);
  const a = Math.asin(sa);
  let b: number;
  let g: number;
  if (Math.abs(Math.cos(a)) > 1e-6) {
    b = Math.atan2(-m[6], m[8]);
    g = Math.atan2(-m[1], m[4]);
  } else {
    g = 0;
    b = Math.atan2(m[2], m[0]);
  }
  const toFile = (r: number) => Math.round((-r * ROTATION_UNITS) / (2 * Math.PI));
  return [toFile(a), toFile(b), toFile(g)];
}

export function mat3ToQuat(m: Mat3): Quat {
  const trace = m[0] + m[4] + m[8];
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m[7] - m[5]) * s, (m[2] - m[6]) * s, (m[3] - m[1]) * s, 0.25 / s];
  }
  if (m[0] > m[4] && m[0] > m[8]) {
    const s = 2 * Math.sqrt(1 + m[0] - m[4] - m[8]);
    return [0.25 * s, (m[1] + m[3]) / s, (m[2] + m[6]) / s, (m[7] - m[5]) / s];
  }
  if (m[4] > m[8]) {
    const s = 2 * Math.sqrt(1 + m[4] - m[0] - m[8]);
    return [(m[1] + m[3]) / s, 0.25 * s, (m[5] + m[7]) / s, (m[2] - m[6]) / s];
  }
  const s = 2 * Math.sqrt(1 + m[8] - m[0] - m[4]);
  return [(m[2] + m[6]) / s, (m[5] + m[7]) / s, 0.25 * s, (m[3] - m[1]) / s];
}

export function quatToMat3(q: Quat): Mat3 {
  const [x, y, z, w] = q;
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;
  return [
    1 - (yy + zz), xy - wz, xz + wy,
    xy + wz, 1 - (xx + zz), yz - wx,
    xz - wy, yz + wx, 1 - (xx + yy),
  ];
}

export function fileRotToQuat(rot: FileRotation): Quat {
  return mat3ToQuat(fileRotToMat3(rot));
}

export function quatToFileRot(q: Quat): FileRotation {
  return mat3ToFileRot(quatToMat3(q));
}

export function hasNonYawRotation(rot: FileRotation): boolean {
  return Math.abs(wrapFileUnits(rot[0])) > 1 || Math.abs(wrapFileUnits(rot[2])) > 1;
}

export function applyMat3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function triggerFootprintAreaM2(trigger: TriggerComponent): number {
  if (trigger.shape === 'sphere') return Math.PI * trigger.radius * trigger.radius;
  return Math.max(0.01, trigger.halfExtents[0] * 2) * Math.max(0.01, trigger.halfExtents[2] * 2);
}

function applyFaceTextures(
  mesh: { points: Vec3[]; faces: MeshFace[] },
  faceTextures?: Record<number, [number, number]>,
  faceUvs?: Record<number, FaceUvAlign>,
): { points: Vec3[]; faces: MeshFace[] } {
  for (let i = 0; i < mesh.faces.length; i++) {
    const ov = faceTextures?.[i];
    if (ov) mesh.faces[i]!.texture = [ov[0], ov[1]];
    const uvOv = faceUvs?.[i];
    if (uvOv) mesh.faces[i]!.uv = { ...uvOv };
  }
  return mesh;
}

/**
 * Generates mesh geometry in classic block units (40 units = 1 metre) from parametric prim inputs,
 * applying taper, twist, shear, hollow cuts, and per-face textures uniformly.
 */
export function buildPrimMesh(prim: PrimComponent): { points: Vec3[]; faces: MeshFace[] } {
  const sx = Math.max(0.05, finiteOr(prim.size[0], 1)) * UNITS_PER_METRE;
  const sy = Math.max(0.05, finiteOr(prim.size[1], 1)) * UNITS_PER_METRE;
  const sz = Math.max(0.05, finiteOr(prim.size[2], 1)) * UNITS_PER_METRE;
  const tx = clamp(finiteOr(prim.taper?.[0], 0), -0.8, 0.8);
  const tz = clamp(finiteOr(prim.taper?.[1], 0), -0.8, 0.8);
  const twistRad = (finiteOr(prim.twist, 0) * Math.PI) / 180;
  const shx = clamp(finiteOr(prim.shear?.[0], 0), -1, 1);
  const shz = clamp(finiteOr(prim.shear?.[1], 0), -1, 1);
  const hollow = clamp(finiteOr(prim.hollow, 0), 0, 0.85);
  const tex: [number, number] = [prim.textureArchive, prim.textureRecord];

  const deform = (x: number, yNorm: number, z: number): Vec3 => {
    const tFactor = 1 - yNorm;
    const x1 = x * (1 - tx * (1 - tFactor));
    const z1 = z * (1 - tz * (1 - tFactor));
    const a = twistRad * yNorm;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [
      x1 * c - z1 * s + shx * sy * yNorm,
      yNorm * sy,
      x1 * s + z1 * c + shz * sy * yNorm,
    ];
  };

  if (prim.shape === 'cylinder' || prim.shape === 'cone' || prim.shape === 'prism') {
    const segs = prim.shape === 'prism' ? 6 : 12;
    const rawA = clamp(finiteOr(prim.slice?.[0], 0), 0, 360);
    const rawB = clamp(finiteOr(prim.slice?.[1], 360), 0, 360);
    const sliceStart = (Math.min(rawA, rawB) * Math.PI) / 180;
    const sliceEnd = (Math.max(rawA, rawB) * Math.PI) / 180;
    const span = Math.max(0.25, sliceEnd - sliceStart);
    const topScale = prim.shape === 'cone' ? 0.08 : 1;
    const rx = sx * 0.5;
    const rz = sz * 0.5;
    const points: Vec3[] = [];
    const faces: MeshFace[] = [];

    for (let i = 0; i <= segs; i++) {
      const a = sliceStart + (span * i) / segs;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      points.push(deform(cx * rx, 0, cz * rz));
      points.push(deform(cx * rx * topScale, 1, cz * rz * topScale));
    }
    for (let i = 0; i < segs; i++) {
      const b0 = i * 2;
      const t0 = b0 + 1;
      const b1 = (i + 1) * 2;
      const t1 = b1 + 1;
      faces.push({ points: [b0, t0, t1, b1], texture: tex });
    }
    const botIdx: number[] = [];
    const topIdx: number[] = [];
    const capCount = span < Math.PI * 2 - 0.01 ? segs + 1 : segs;
    for (let i = 0; i < capCount; i++) {
      botIdx.push(i * 2);
      topIdx.push((capCount - 1 - i) * 2 + 1);
    }
    faces.push({ points: botIdx, texture: tex });
    faces.push({ points: topIdx, texture: tex });
    return applyFaceTextures({ points, faces }, prim.faceTextures, prim.faceUvs);
  }

  if (prim.shape === 'wedge') {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const points: Vec3[] = [
      deform(-hx, 0, -hz),
      deform(hx, 0, -hz),
      deform(hx, 0, hz),
      deform(-hx, 0, hz),
      deform(-hx, 1, -hz),
      deform(-hx, 1, hz),
    ];
    const faces: MeshFace[] = [
      { points: [1, 2, 3, 0], texture: tex },
      { points: [4, 1, 0], texture: tex },
      { points: [2, 5, 3], texture: tex },
      { points: [3, 5, 4, 0], texture: tex },
      { points: [4, 5, 2, 1], texture: tex },
    ];
    return applyFaceTextures({ points, faces }, prim.faceTextures, prim.faceUvs);
  }

  if (prim.shape === 'archway') {
    const hx = sx * 0.5;
    const hz = sz * 0.5;
    const pillar = clamp(0.24 - hollow * 0.1, 0.12, 0.36);
    const ix = hx * (1 - pillar * 2);
    const archY = 0.62;
    const points: Vec3[] = [
      // Left jamb (0..7)
      deform(-hx, 0, -hz), deform(-ix, 0, -hz), deform(-ix, 0, hz), deform(-hx, 0, hz),
      deform(-hx, 1, -hz), deform(-ix, archY, -hz), deform(-ix, archY, hz), deform(-hx, 1, hz),
      // Right jamb (8..15)
      deform(ix, 0, -hz), deform(hx, 0, -hz), deform(hx, 0, hz), deform(ix, 0, hz),
      deform(ix, archY, -hz), deform(hx, 1, -hz), deform(hx, 1, hz), deform(ix, archY, hz),
    ];
    const faces: MeshFace[] = [
      // Left jamb sides
      { points: [4, 5, 1, 0], texture: tex },
      { points: [5, 6, 2, 1], texture: tex },
      { points: [6, 7, 3, 2], texture: tex },
      { points: [7, 4, 0, 3], texture: tex },
      // Right jamb sides
      { points: [12, 13, 9, 8], texture: tex },
      { points: [13, 14, 10, 9], texture: tex },
      { points: [14, 15, 11, 10], texture: tex },
      { points: [15, 12, 8, 11], texture: tex },
      // Lintel top + underside
      { points: [4, 7, 14, 13], texture: tex },
      { points: [12, 15, 6, 5], texture: tex },
      { points: [13, 12, 5, 4], texture: tex },
      { points: [15, 14, 7, 6], texture: tex },
    ];
    return applyFaceTextures({ points, faces }, prim.faceTextures, prim.faceUvs);
  }

  // Default box (with optional hollow inner cavity shell represented cleanly)
  const hx = sx * 0.5;
  const hz = sz * 0.5;
  const points: Vec3[] = [
    deform(-hx, 0, -hz),
    deform(hx, 0, -hz),
    deform(hx, 0, hz),
    deform(-hx, 0, hz),
    deform(-hx, 1, -hz),
    deform(hx, 1, -hz),
    deform(hx, 1, hz),
    deform(-hx, 1, hz),
  ];
  const faces: MeshFace[] = [
    { points: [1, 2, 3, 0], texture: tex },
    { points: [7, 6, 5, 4], texture: tex },
    { points: [4, 5, 1, 0], texture: tex },
    { points: [5, 6, 2, 1], texture: tex },
    { points: [6, 7, 3, 2], texture: tex },
    { points: [7, 4, 0, 3], texture: tex },
  ];
  if (hollow > 0.05) {
    const ihx = hx * (1 - hollow);
    const ihz = hz * (1 - hollow);
    const base = points.length;
    points.push(
      deform(-ihx, 0.05, -ihz),
      deform(ihx, 0.05, -ihz),
      deform(ihx, 0.05, ihz),
      deform(-ihx, 0.05, ihz),
      deform(-ihx, 0.95, -ihz),
      deform(ihx, 0.95, -ihz),
      deform(ihx, 0.95, ihz),
      deform(-ihx, 0.95, ihz),
    );
    faces.push(
      { points: [base + 1, base + 5, base + 4, base + 0], texture: tex },
      { points: [base + 2, base + 6, base + 5, base + 1], texture: tex },
      { points: [base + 3, base + 7, base + 6, base + 2], texture: tex },
      { points: [base + 0, base + 4, base + 7, base + 3], texture: tex },
    );
  }
  return applyFaceTextures({ points, faces }, prim.faceTextures, prim.faceUvs);
}
