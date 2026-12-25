import {
  applyMat3,
  degToFileRot,
  EDGE_DIR,
  fileRotToMat3,
  METRES_PER_UNIT,
  type EdgeAxis,
  type Vec3,
} from '@astrolabe/core';
import type { Aabb3, WorldOpenSocket } from '@astrolabe/spatial';
import type { AssetSource } from '../assetSource.ts';
import { IDENTITY_MAT3 } from './actionPreview.ts';
import { createMeshVao, type MeshUniforms } from './gpuResources.ts';
import { getViewportThemePalette, type MarkerPalette } from './markerThemes.ts';
import { projectPoint } from './hudPrimitives.ts';

export interface BlueprintGhostState {
  modelId: number;
  label: string;
  t: Vec3;
  rDeg: Vec3;
  valid: boolean;
  collides: boolean;
  worldBounds: Aabb3;
  outgoingSockets: Array<{ worldPos: Vec3; facing: EdgeAxis }>;
}

export interface SocketHitPoint {
  socketId: string;
  x: number;
  y: number;
  facing: EdgeAxis;
}

export interface BlueprintSubMeshSlice {
  archive: number;
  record: number;
  startIndex: number;
  indexCount: number;
  texelUv: boolean;
}

export interface BlueprintGhostCache {
  key: string;
  vao: WebGLVertexArrayObject | null;
  buffers: WebGLBuffer[];
  subMeshes: BlueprintSubMeshSlice[];
  isRealMesh: boolean;
}

const EDGE_ARROWS: Readonly<Record<EdgeAxis, Readonly<Vec3>>> = EDGE_DIR;

export function createBlueprintGhostCache(): BlueprintGhostCache {
  return { key: '', vao: null, buffers: [], subMeshes: [], isRealMesh: false };
}

function buildBoxGeometry(bounds: Aabb3): {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array;
  blockIdx: Float32Array;
  tint: Float32Array;
  idx: Uint32Array;
  subMeshes: BlueprintSubMeshSlice[];
  isRealMesh: boolean;
} {
  const [x0, y0, z0] = bounds.min;
  const [x1, y1, z1] = bounds.max;
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const cz = (z0 + z1) * 0.5;
  const sx = Math.max(0.25, x1 - x0) * 0.5;
  const sy = Math.max(0.25, y1 - y0) * 0.5;
  const sz = Math.max(0.25, z1 - z0) * 0.5;
  const bx0 = cx - sx;
  const bx1 = cx + sx;
  const by0 = cy - sy;
  const by1 = cy + sy;
  const bz0 = cz - sz;
  const bz1 = cz + sz;

  const faces: Array<{ verts: Vec3[]; n: Vec3 }> = [
    { n: [0, 0, 1], verts: [[bx0, by0, bz1], [bx1, by0, bz1], [bx1, by1, bz1], [bx0, by1, bz1]] },
    { n: [0, 0, -1], verts: [[bx1, by0, bz0], [bx0, by0, bz0], [bx0, by1, bz0], [bx1, by1, bz0]] },
    { n: [1, 0, 0], verts: [[bx1, by0, bz1], [bx1, by0, bz0], [bx1, by1, bz0], [bx1, by1, bz1]] },
    { n: [-1, 0, 0], verts: [[bx0, by0, bz0], [bx0, by0, bz1], [bx0, by1, bz1], [bx0, by1, bz0]] },
    { n: [0, 1, 0], verts: [[bx0, by1, bz1], [bx1, by1, bz1], [bx1, by1, bz0], [bx0, by1, bz0]] },
    { n: [0, -1, 0], verts: [[bx0, by0, bz0], [bx1, by0, bz0], [bx1, by0, bz1], [bx0, by0, bz1]] },
  ];
  const pos: number[] = [];
  const norm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let f = 0; f < faces.length; f++) {
    const fc = faces[f]!;
    const base = f * 4;
    for (const v of fc.verts) {
      pos.push(v[0], v[1], v[2]);
      norm.push(fc.n[0], fc.n[1], fc.n[2]);
    }
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const vCount = faces.length * 4;
  return {
    pos: new Float32Array(pos),
    norm: new Float32Array(norm),
    uv: new Float32Array(uv),
    blockIdx: new Float32Array(vCount),
    tint: new Float32Array(vCount * 3).fill(1),
    idx: new Uint32Array(idx),
    subMeshes: [{ archive: 74, record: 2, startIndex: 0, indexCount: idx.length, texelUv: false }],
    isRealMesh: false,
  };
}

function buildBlueprintMeshData(assets: AssetSource, ghost: BlueprintGhostState): {
  pos: Float32Array;
  norm: Float32Array;
  uv: Float32Array;
  blockIdx: Float32Array;
  tint: Float32Array;
  idx: Uint32Array;
  subMeshes: BlueprintSubMeshSlice[];
  isRealMesh: boolean;
} {
  const mesh = assets.getArch3dMesh(ghost.modelId);
  if (!mesh || mesh.positions.length === 0 || mesh.indices.length === 0) {
    return buildBoxGeometry(ghost.worldBounds);
  }
  const rot = fileRotToMat3(degToFileRot(ghost.rDeg));
  const vCount = mesh.positions.length / 3;
  const pos = new Float32Array(mesh.positions.length);
  const norm = new Float32Array(mesh.positions.length);
  for (let i = 0; i < vCount; i++) {
    const b = i * 3;
    const rp = applyMat3(rot, [
      mesh.positions[b]! * METRES_PER_UNIT,
      mesh.positions[b + 1]! * METRES_PER_UNIT,
      mesh.positions[b + 2]! * METRES_PER_UNIT,
    ]);
    pos[b] = ghost.t[0] + rp[0];
    pos[b + 1] = ghost.t[1] + rp[1];
    pos[b + 2] = ghost.t[2] + rp[2];
    const rn = applyMat3(rot, [mesh.normals[b]!, mesh.normals[b + 1]!, mesh.normals[b + 2]!]);
    norm[b] = rn[0];
    norm[b + 1] = rn[1];
    norm[b + 2] = rn[2];
  }
  const subMeshes: BlueprintSubMeshSlice[] = mesh.subMeshes
    .map((sm) => ({
      archive: sm.textureArchive,
      record: sm.textureRecord,
      startIndex: sm.startIndex,
      indexCount: sm.primitiveCount * 3,
      texelUv: true,
    }))
    .filter((sm) => sm.indexCount > 0);
  if (subMeshes.length === 0) {
    subMeshes.push({ archive: 74, record: 2, startIndex: 0, indexCount: mesh.indices.length, texelUv: true });
  }
  const uv = mesh.uvs.length === vCount * 2
    ? new Float32Array(mesh.uvs)
    : new Float32Array(vCount * 2).fill(0.5);
  return {
    pos,
    norm,
    uv,
    blockIdx: new Float32Array(vCount),
    tint: new Float32Array(vCount * 3).fill(1),
    idx: new Uint32Array(mesh.indices),
    subMeshes,
    isRealMesh: true,
  };
}

/** Draws a calm, semi-transparent textured preview of the hovered or snapped ARCH3D module. */
export function drawBlueprintGhostMesh(
  gl: WebGL2RenderingContext,
  u: MeshUniforms,
  cache: BlueprintGhostCache,
  assets: AssetSource,
  ghost: BlueprintGhostState,
  getTexture: (archive: number, record: number) => WebGLTexture,
  assetMode: 'arena2' | 'fallback',
): boolean {
  const key = `${ghost.modelId}:${ghost.t.join(',')}:${ghost.rDeg.join(',')}:${assetMode}:${assets.connected ? 1 : 0}`;
  if (cache.key !== key) {
    for (const b of cache.buffers) gl.deleteBuffer(b);
    if (cache.vao) gl.deleteVertexArray(cache.vao);
    const data = buildBlueprintMeshData(assets, ghost);
    const gpu = createMeshVao(gl, data.pos, data.norm, data.uv, data.blockIdx, data.tint, data.idx);
    cache.key = key;
    cache.vao = gpu.vao;
    cache.buffers = gpu.buffers;
    cache.subMeshes = data.subMeshes;
    cache.isRealMesh = data.isRealMesh;
  }
  if (!cache.vao || cache.subMeshes.length === 0) return false;

  const textures = cache.subMeshes.map((sm) => getTexture(sm.archive, sm.record));
  gl.uniform3f(u.uNodeOffset, 0, 0, 0);
  gl.uniform3f(u.uNodePivot, 0, 0, 0);
  gl.uniformMatrix3fv(u.uNodeRot, false, IDENTITY_MAT3);
  gl.uniform1f(u.uSliceEnabled, 0);
  gl.uniform1f(u.uCutaway, cache.isRealMesh ? 1 : 0);
  gl.uniform1f(u.uSoloBlockIdx, -1);
  if (ghost.collides) {
    gl.uniform3f(u.uTint, 1.12, 0.48, 0.48);
    gl.uniform1f(u.uAlpha, 0.52);
    gl.uniform1f(u.uEmissive, 0.30);
  } else {
    gl.uniform3f(u.uTint, 0.94, 1.06, 1.10);
    gl.uniform1f(u.uAlpha, 0.44);
    gl.uniform1f(u.uEmissive, 0.28);
  }

  gl.bindVertexArray(cache.vao);
  // Depth pre-pass prevents semi-transparent stone walls from double-blending over themselves.
  gl.colorMask(false, false, false, false);
  gl.depthMask(true);
  gl.depthFunc(gl.LESS);
  for (let i = 0; i < cache.subMeshes.length; i++) {
    const sm = cache.subMeshes[i]!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures[i]!);
    gl.uniform1f(u.uTexelUv, sm.texelUv ? 1 : 0);
    gl.drawElements(gl.TRIANGLES, sm.indexCount, gl.UNSIGNED_INT, sm.startIndex * 4);
  }

  gl.colorMask(true, true, true, true);
  gl.depthMask(false);
  gl.depthFunc(gl.LEQUAL);
  for (let i = 0; i < cache.subMeshes.length; i++) {
    const sm = cache.subMeshes[i]!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures[i]!);
    gl.uniform1f(u.uTexelUv, sm.texelUv ? 1 : 0);
    gl.drawElements(gl.TRIANGLES, sm.indexCount, gl.UNSIGNED_INT, sm.startIndex * 4);
  }

  gl.bindVertexArray(null);
  gl.depthFunc(gl.LESS);
  gl.depthMask(true);
  return true;
}

/** Appends subdued wireframe footprint lines and doorway socket arrows into the line overlay buffer. */
export function appendBlueprintOverlayLines(
  verts: number[],
  ghost: BlueprintGhostState | null,
  openSockets: readonly WorldOpenSocket[],
  activeSocketId: string | null,
  palette?: MarkerPalette,
): void {
  const theme = getViewportThemePalette(palette);
  const push = (a: Vec3, b: Vec3, r: number, g: number, bl: number, al: number) => {
    verts.push(a[0], a[1], a[2], r, g, bl, al, b[0], b[1], b[2], r, g, bl, al);
  };

  for (const sock of openSockets) {
    const active = sock.socketId === activeSocketId;
    const d = EDGE_ARROWS[sock.facing];
    const [sx, sy, sz] = [sock.worldPos[0], sock.worldPos[1] + 0.14, sock.worldPos[2]];
    const tip: Vec3 = [sx + d[0] * (active ? 1.35 : 0.95), sy, sz + d[2] * (active ? 1.35 : 0.95)];
    const side: Vec3 = [-d[2] * 0.42, 0, d[0] * 0.42];
    const col: [number, number, number, number] = active
      ? [theme.focusRgb[0], theme.focusRgb[1], theme.focusRgb[2], 0.92]
      : [theme.blueprintValidRgb[0], theme.blueprintValidRgb[1], theme.blueprintValidRgb[2], 0.78];
    push([sx, sy, sz], tip, ...col);
    push([tip[0] - d[0] * 0.45 + side[0], sy, tip[2] - d[2] * 0.45 + side[2]], tip, ...col);
    push([tip[0] - d[0] * 0.45 - side[0], sy, tip[2] - d[2] * 0.45 - side[2]], tip, ...col);
  }

  if (ghost) {
    const [x0, y0, z0] = ghost.worldBounds.min;
    const [x1, y1, z1] = ghost.worldBounds.max;
    const [cr, cg, cb] = ghost.collides ? theme.blueprintBlockedRgb : theme.blueprintValidRgb;
    const floorAlpha = ghost.collides ? 0.68 : 0.54;
    const upperAlpha = ghost.collides ? 0.36 : 0.24;
    const floorEdges: Array<[Vec3, Vec3]> = [
      [[x0, y0, z0], [x1, y0, z0]], [[x1, y0, z0], [x1, y0, z1]],
      [[x1, y0, z1], [x0, y0, z1]], [[x0, y0, z1], [x0, y0, z0]],
    ];
    const upperEdges: Array<[Vec3, Vec3]> = [
      [[x0, y1, z0], [x1, y1, z0]], [[x1, y1, z0], [x1, y1, z1]],
      [[x1, y1, z1], [x0, y1, z1]], [[x0, y1, z1], [x0, y1, z0]],
      [[x0, y0, z0], [x0, y1, z0]], [[x1, y0, z0], [x1, y1, z0]],
      [[x1, y0, z1], [x1, y1, z1]], [[x0, y0, z1], [x0, y1, z1]],
    ];
    for (const [a, b] of floorEdges) push(a, b, cr, cg, cb, floorAlpha);
    for (const [a, b] of upperEdges) push(a, b, cr, cg, cb, upperAlpha);
    for (const out of ghost.outgoingSockets) {
      const d = EDGE_ARROWS[out.facing];
      const [ox, oy, oz] = [out.worldPos[0], out.worldPos[1] + 0.16, out.worldPos[2]];
      push([ox, oy, oz], [ox + d[0] * 1.1, oy, oz + d[2] * 1.1], cr, cg, cb, 0.62);
    }
  }
}

/** Draws clickable doorway build-head diamonds and floating blueprint status tag on the 2D HUD. */
export function drawBlueprintSocketsHud(
  ctx: CanvasRenderingContext2D,
  vp: Float32Array,
  w: number,
  h: number,
  openSockets: readonly WorldOpenSocket[],
  activeSocketId: string | null,
  ghost: BlueprintGhostState | null,
  palette?: MarkerPalette,
  highContrast?: boolean,
): SocketHitPoint[] {
  const theme = getViewportThemePalette(palette);
  const hc = Boolean(highContrast);
  const hits: SocketHitPoint[] = [];
  for (const sock of openSockets) {
    const d = EDGE_ARROWS[sock.facing];
    const p = projectPoint(
      [sock.worldPos[0] + d[0] * 0.55, sock.worldPos[1] + 0.25, sock.worldPos[2] + d[2] * 0.55],
      vp,
      w,
      h,
    );
    if (!p) continue;
    const active = sock.socketId === activeSocketId;
    const r = active ? 9 : 7;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p[0], p[1] - r);
    ctx.lineTo(p[0] + r, p[1]);
    ctx.lineTo(p[0], p[1] + r);
    ctx.lineTo(p[0] - r, p[1]);
    ctx.closePath();
    ctx.fillStyle = active ? theme.blueprintActiveHex : theme.blueprintValidHex;
    ctx.fill();
    ctx.lineWidth = active || hc ? 2 : 1.5;
    ctx.strokeStyle = hc ? '#000000' : '#161412';
    ctx.stroke();
    ctx.restore();
    hits.push({ socketId: sock.socketId, x: p[0], y: p[1], facing: sock.facing });
  }

  if (ghost) {
    const cx = (ghost.worldBounds.min[0] + ghost.worldBounds.max[0]) * 0.5;
    const cy = ghost.worldBounds.max[1] + 0.35;
    const cz = (ghost.worldBounds.min[2] + ghost.worldBounds.max[2]) * 0.5;
    const gp = projectPoint([cx, cy, cz], vp, w, h);
    if (gp) {
      const txt = ghost.collides ? `[X] Blocked: ${ghost.label} overlaps` : `Blueprint: ${ghost.label} [Enter]`;
      ctx.font = '600 11px "Segoe UI", system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      const tw = ctx.measureText(txt).width + 16;
      const bx = gp[0] - tw * 0.5;
      const by = gp[1] - 24;
      ctx.fillStyle = hc ? 'rgba(16, 14, 12, 0.98)' : 'rgba(33, 31, 28, 0.94)';
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 22, 2);
      ctx.fill();
      ctx.strokeStyle = ghost.collides ? theme.blueprintBlockedHex : theme.blueprintValidHex;
      ctx.lineWidth = hc ? 1.5 : 1;
      ctx.stroke();
      ctx.fillStyle = ghost.collides ? (hc ? '#FFFFFF' : '#E8B4A2') : hc ? '#FFFFFF' : '#E6E0D4';
      ctx.fillText(txt, bx + 8, by + 14.5);
    }
  }
  return hits;
}
