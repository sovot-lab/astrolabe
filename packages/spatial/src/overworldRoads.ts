import {
  sampleTerrainHeight,
  type RoadSurfaceKind,
  type StageRoadSpline,
  type TerrainBlobData,
  type Vec3,
  type DocNode,
} from '@astrolabe/core';
import { estimateNodeHorizontalOffsets } from './batchLayout.ts';
import type { SpatialWorld } from './world.ts';

export interface RoadSplineSample {
  x: number;
  y: number;
  z: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  distM: number;
}

export interface RoadRibbonGeometry {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  samples: RoadSplineSample[];
}

export interface FoundationFootprint {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  targetY: number;
}

/** Authentic ARENA2/Bunnyfall ground texture records matching ROAD_TILES and TRACK_TILES. */
export function roadSurfaceTextureRecord(surface: RoadSurfaceKind): number {
  if (surface === 'track') return 11;
  if (surface === 'stone') return 55;
  return 46;
}

/** Default ALND splat palette indices matching DEFAULT_SPLAT_PALETTE (Road=2, Dirt=1, Rock=3). */
export function roadSurfaceSplatIndex(surface: RoadSurfaceKind): number {
  if (surface === 'track') return 1;
  if (surface === 'stone') return 3;
  return 2;
}

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(c * Math.PI);
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    2 * p1 +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

/** Samples a smooth Catmull-Rom centerline with unit tangents, right vectors, and arc distance. */
export function sampleRoadSpline(points: readonly Vec3[], stepM = 1.5): RoadSplineSample[] {
  const deduped: Vec3[] = [];
  for (const pt of points) {
    const last = deduped.at(-1);
    if (!last || Math.hypot(pt[0] - last[0], pt[2] - last[2]) >= 1e-4) deduped.push(pt);
  }
  if (deduped.length < 2) return [];
  const step = Math.max(0.25, Number.isFinite(stepM) ? stepM : 1.5);
  const rawPts: Vec3[] = [];
  for (let i = 0; i < deduped.length - 1; i++) {
    const p0 = deduped[Math.max(0, i - 1)]!;
    const p1 = deduped[i]!;
    const p2 = deduped[i + 1]!;
    const p3 = deduped[Math.min(deduped.length - 1, i + 2)]!;
    const chord = Math.hypot(p2[0] - p1[0], p2[2] - p1[2]);
    const subdivs = Math.max(2, Math.min(48, Math.ceil(chord / step)));
    const end = i === deduped.length - 2 ? subdivs : subdivs - 1;
    for (let s = 0; s <= end; s++) {
      const t = s / subdivs;
      rawPts.push([
        catmullRom(p0[0], p1[0], p2[0], p3[0], t),
        catmullRom(p0[1], p1[1], p2[1], p3[1], t),
        catmullRom(p0[2], p1[2], p2[2], p3[2], t),
      ]);
    }
  }

  const out: RoadSplineSample[] = [];
  let distM = 0;
  let lastTx = 1;
  let lastTz = 0;
  for (let i = 0; i < rawPts.length; i++) {
    const cur = rawPts[i]!;
    const prev = rawPts[Math.max(0, i - 1)]!;
    const next = rawPts[Math.min(rawPts.length - 1, i + 1)]!;
    if (i > 0) distM += Math.hypot(cur[0] - prev[0], cur[2] - prev[2]);
    let dx = next[0] - prev[0];
    let dz = next[2] - prev[2];
    let len = Math.hypot(dx, dz);
    if (len < 1e-4) {
      dx = next[0] - cur[0];
      dz = next[2] - cur[2];
      len = Math.hypot(dx, dz);
    }
    if (len < 1e-4) {
      dx = cur[0] - prev[0];
      dz = cur[2] - prev[2];
      len = Math.hypot(dx, dz);
    }
    const tx = len >= 1e-4 ? dx / len : lastTx;
    const tz = len >= 1e-4 ? dz / len : lastTz;
    lastTx = tx;
    lastTz = tz;
    out.push({
      x: cur[0],
      y: cur[1],
      z: cur[2],
      tx,
      tz,
      rx: -tz,
      rz: tx,
      distM,
    });
  }
  return out;
}

/** Builds a terrain-hugging road ribbon with sloped outer shoulders to prevent floating edges. */
export function buildRoadSplineRibbonGeometry(
  road: StageRoadSpline,
  sampleHeight: (x: number, z: number) => number,
  opts?: { liftM?: number; tileMeters?: number; stepM?: number },
): RoadRibbonGeometry {
  const samples = sampleRoadSpline(road.points, opts?.stepM ?? 1.5);
  if (samples.length < 2) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      uvs: new Float32Array(0),
      indices: new Uint32Array(0),
      samples,
    };
  }

  const lift = opts?.liftM ?? 0.05;
  const tileM = Math.max(0.5, opts?.tileMeters ?? 4.0);
  const halfW = Math.max(0.4, road.widthM * 0.5);
  const shoulder = Math.max(0.25, road.blendWidthM * 0.4);
  // 5 cross-section stations: far-left skirt, left crown, center, right crown, far-right skirt.
  const stations: ReadonlyArray<{ off: number; dy: number; u: number }> = [
    { off: -(halfW + shoulder), dy: -0.04, u: 0 },
    { off: -halfW, dy: lift, u: 0.2 },
    { off: 0, dy: lift + 0.015, u: 0.5 },
    { off: halfW, dy: lift, u: 0.8 },
    { off: halfW + shoulder, dy: -0.04, u: 1 },
  ];
  const cols = stations.length;
  const positions = new Float32Array(samples.length * cols * 3);
  const normals = new Float32Array(samples.length * cols * 3);
  const uvs = new Float32Array(samples.length * cols * 2);

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const vCoord = s.distM / tileM;
    for (let c = 0; c < cols; c++) {
      const st = stations[c]!;
      const wx = s.x + s.rx * st.off;
      const wz = s.z + s.rz * st.off;
      const wy = sampleHeight(wx, wz) + st.dy;
      const vi = i * cols + c;
      positions[vi * 3] = wx;
      positions[vi * 3 + 1] = wy;
      positions[vi * 3 + 2] = wz;
      normals[vi * 3] = 0;
      normals[vi * 3 + 1] = 1;
      normals[vi * 3 + 2] = 0;
      uvs[vi * 2] = st.u;
      uvs[vi * 2 + 1] = vCoord;
    }
  }

  // Approximate smooth vertex normals from cross-section slopes.
  for (let i = 0; i < samples.length; i++) {
    for (let c = 0; c < cols; c++) {
      const iL = i * cols + Math.max(0, c - 1);
      const iR = i * cols + Math.min(cols - 1, c + 1);
      const iD = Math.max(0, i - 1) * cols + c;
      const iU = Math.min(samples.length - 1, i + 1) * cols + c;
      const exX = positions[iR * 3]! - positions[iL * 3]!;
      const exY = positions[iR * 3 + 1]! - positions[iL * 3 + 1]!;
      const exZ = positions[iR * 3 + 2]! - positions[iL * 3 + 2]!;
      const ezX = positions[iU * 3]! - positions[iD * 3]!;
      const ezY = positions[iU * 3 + 1]! - positions[iD * 3 + 1]!;
      const ezZ = positions[iU * 3 + 2]! - positions[iD * 3 + 2]!;
      let nx = ezY * exZ - ezZ * exY;
      let ny = ezZ * exX - ezX * exZ;
      let nz = ezX * exY - ezY * exX;
      if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
      const nl = Math.hypot(nx, ny, nz);
      const vi = i * cols + c;
      if (nl < 1e-6) {
        normals[vi * 3] = 0;
        normals[vi * 3 + 1] = 1;
        normals[vi * 3 + 2] = 0;
      } else {
        normals[vi * 3] = nx / nl;
        normals[vi * 3 + 1] = ny / nl;
        normals[vi * 3 + 2] = nz / nl;
      }
    }
  }

  const indices: number[] = [];
  for (let i = 0; i < samples.length - 1; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c;
      const b = a + 1;
      const d = (i + 1) * cols + c;
      const e = d + 1;
      // Outward +Y winding under left-handed projection + gl.frontFace(gl.CW): (b-a) x (e-a) = r x t = +Y.
      indices.push(a, b, e, a, e, d);
    }
  }

  return { positions, normals, uvs, indices: new Uint32Array(indices), samples };
}

/** Pure copy: smoothly grades ALND heights toward a road spline and stamps its ground splat. */
export function bakeRoadSplineIntoTerrain(
  data: TerrainBlobData,
  origin: readonly [number, number],
  road: StageRoadSpline,
): { data: TerrainBlobData; modifiedCells: number } {
  const samples = sampleRoadSpline(road.points, Math.max(0.5, data.cellSize * 0.5));
  const nextHeights = new Float32Array(data.heights);
  const nextSplats = new Uint8Array(data.splats);
  if (samples.length < 2) {
    return { data: { ...data, heights: nextHeights, splats: nextSplats }, modifiedCells: 0 };
  }

  // Half the diagonal of a cell, so a narrow road still reaches the nearest grid point everywhere.
  const halfW = Math.max(road.widthM * 0.5, data.cellSize * 0.71);
  const blendW = Math.max(0.25, road.blendWidthM);
  const outer = halfW + blendW;
  const splatIdx = roadSurfaceSplatIndex(road.surface);
  const origArr: [number, number] = [origin[0], origin[1]];
  const sampleHeights = samples.map((s) => sampleTerrainHeight(data, s.x, s.z, origArr) ?? s.y);
  let modifiedCells = 0;

  for (let gz = 0; gz < data.gridZ; gz++) {
    const wz = origin[1] + gz * data.cellSize;
    for (let gx = 0; gx < data.gridX; gx++) {
      const wx = origin[0] + gx * data.cellSize;
      let bestDist = Infinity;
      let targetH = 0;
      for (let i = 0; i + 1 < samples.length; i++) {
        const a = samples[i]!;
        const b = samples[i + 1]!;
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const lenSq = abx * abx + abz * abz;
        const t = lenSq < 1e-8 ? 0 : Math.max(0, Math.min(1, ((wx - a.x) * abx + (wz - a.z) * abz) / lenSq));
        const d = Math.hypot(wx - (a.x + abx * t), wz - (a.z + abz * t));
        if (d < bestDist) {
          bestDist = d;
          targetH = sampleHeights[i]! + (sampleHeights[i + 1]! - sampleHeights[i]!) * t;
        }
      }
      if (bestDist > outer) continue;
      const idx = gz * data.gridX + gx;
      const curH = nextHeights[idx]!;
      const weight = bestDist <= halfW ? 1 : 1 - smooth01((bestDist - halfW) / blendW);
      const blendedH = curH + (targetH - curH) * weight;
      let changed = false;
      if (Math.abs(blendedH - curH) > 1e-4) {
        nextHeights[idx] = blendedH;
        changed = true;
      }
      if (bestDist <= halfW && nextSplats[idx] !== splatIdx) {
        nextSplats[idx] = splatIdx;
        changed = true;
      }
      if (changed) modifiedCells++;
    }
  }

  return {
    data: {
      gridX: data.gridX,
      gridZ: data.gridZ,
      cellSize: data.cellSize,
      baseY: data.baseY,
      heights: nextHeights,
      splats: nextSplats,
    },
    modifiedCells,
  };
}

/** The ground rectangle a node covers once rotated and scaled, at least 3 m on a side (6 m for a marker). */
export function foundationFootprint(node: DocNode, world?: SpatialWorld | null): FoundationFootprint {
  // Model bounds come from the built scene; prims and editable meshes can also be estimated from the node.
  const bounds = world?.nodeBounds(node.id);
  let [x0, x1, z0, z1] = bounds
    ? [bounds.min[0] - node.t[0], bounds.max[0] - node.t[0], bounds.min[2] - node.t[2], bounds.max[2] - node.t[2]]
    : estimateNodeHorizontalOffsets(node);
  if (x0 === 0 && x1 === 0 && z0 === 0 && z1 === 0) [x0, x1, z0, z1] = [-3, 3, -3, 3];
  return {
    minX: node.t[0] + Math.min(x0, -1.5),
    maxX: node.t[0] + Math.max(x1, 1.5),
    minZ: node.t[2] + Math.min(z0, -1.5),
    maxZ: node.t[2] + Math.max(z1, 1.5),
    targetY: node.t[1],
  };
}

/** Pure copy: levels terrain under a foundation footprint with a smooth cosine skirt band. */
export function applyFoundationBlendSkirt(
  data: TerrainBlobData,
  origin: readonly [number, number],
  footprint: FoundationFootprint,
  skirtWidthM = 4.0,
): { data: TerrainBlobData; modifiedCells: number } {
  const nextHeights = new Float32Array(data.heights);
  const nextSplats = new Uint8Array(data.splats);
  const skirt = Math.max(0.25, Number.isFinite(skirtWidthM) ? skirtWidthM : 4.0);
  const minX = Math.min(footprint.minX, footprint.maxX);
  const maxX = Math.max(footprint.minX, footprint.maxX);
  const minZ = Math.min(footprint.minZ, footprint.maxZ);
  const maxZ = Math.max(footprint.minZ, footprint.maxZ);
  let modifiedCells = 0;

  for (let gz = 0; gz < data.gridZ; gz++) {
    const wz = origin[1] + gz * data.cellSize;
    for (let gx = 0; gx < data.gridX; gx++) {
      const wx = origin[0] + gx * data.cellSize;
      const dx = wx < minX ? minX - wx : wx > maxX ? wx - maxX : 0;
      const dz = wz < minZ ? minZ - wz : wz > maxZ ? wz - maxZ : 0;
      const dist = Math.hypot(dx, dz);
      if (dist > skirt) continue;
      const idx = gz * data.gridX + gx;
      const curH = nextHeights[idx]!;
      const weight = dist <= 1e-4 ? 1 : 1 - smooth01(dist / skirt);
      const nextH = curH + (footprint.targetY - curH) * weight;
      if (Math.abs(nextH - curH) > 1e-4) {
        nextHeights[idx] = nextH;
        modifiedCells++;
      }
    }
  }

  return {
    data: {
      gridX: data.gridX,
      gridZ: data.gridZ,
      cellSize: data.cellSize,
      baseY: data.baseY,
      heights: nextHeights,
      splats: nextSplats,
    },
    modifiedCells,
  };
}
