import { type Arch3dMesh } from '@astrolabe/core';

export interface ProjectedIsoTri {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  depth: number;
  fillCss: string;
  strokeCss: string;
}

export interface ArchThumbProjection {
  triangles: ProjectedIsoTri[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  aspectRatio: number;
}

function kitTintRgb(kitHint?: string, modelId = 0): [number, number, number] {
  const hint = (kitHint ?? '').toLowerCase();
  if (hint.includes('crypt')) return [132, 140, 152];
  if (hint.includes('halls')) return [168, 156, 134];
  if (hint.includes('cavern')) return [138, 118, 96];
  if (hint.includes('door')) return [186, 134, 78];
  if (hint.includes('exterior') || hint.includes('arch')) return [156, 160, 166];
  const shift = (modelId * 29) % 28;
  return [136 + shift, 142 + Math.floor(shift * 0.6), 148];
}

/** Direction 1 thumbnail tokens. */
export const THUMB_BG = '#1B1A18';
export const THUMB_BG_RAISED = '#23211E';
export const THUMB_EDGE = '#2C2926';
export const THUMB_FRAME = 'rgba(110, 156, 134, 0.32)';
export const THUMB_RADIUS = 2;
/** Faces whose unit normal points this far down are ceilings, culled so room interiors stay visible. */
export const THUMB_CEILING_NY = -0.65;

function clampByte(n: number): number {
  return Math.max(12, Math.min(248, Math.round(n)));
}

/** Projects an ARCH3D mesh into depth-sorted isometric triangles with faceted studio lighting. */
export function projectArch3dIsometric(
  mesh: Arch3dMesh,
  opts: { size?: number; kitHint?: string; modelId?: number; paletteRgb?: [number, number, number] } = {},
): ArchThumbProjection {
  const size = opts.size ?? 72;
  const pos = mesh.positions;
  const idx = mesh.indices;
  const yaw = 0.62;
  const pitch = 0.50;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const vCount = Math.floor(pos.length / 3);
  const projX = new Float32Array(vCount);
  const projY = new Float32Array(vCount);
  const projZ = new Float32Array(vCount);
  const normY = new Float32Array(vCount);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minWorldY = Infinity;
  let maxWorldY = -Infinity;

  for (let i = 0; i < vCount; i++) {
    const vx = pos[i * 3]!;
    const vy = pos[i * 3 + 1]!;
    const vz = pos[i * 3 + 2]!;
    if (vy < minWorldY) minWorldY = vy;
    if (vy > maxWorldY) maxWorldY = vy;

    // ARCH3D axes are left-handed, so screen X runs opposite to a right-handed projection.
    const rx = vz * sy - vx * cy;
    const rz = vx * sy + vz * cy;
    const ry = vy * cp - rz * sp;
    const depth = vy * sp + rz * cp;

    projX[i] = rx;
    projY[i] = -ry;
    projZ[i] = depth;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (-ry < minY) minY = -ry;
    if (-ry > maxY) maxY = -ry;
  }

  const worldSpanY = Math.max(0.01, maxWorldY - minWorldY);
  for (let i = 0; i < vCount; i++) {
    normY[i] = (pos[i * 3 + 1]! - minWorldY) / worldSpanY;
  }

  const spanX = Math.max(0.01, maxX - minX);
  const spanY = Math.max(0.01, maxY - minY);
  const pad = size * 0.13;
  const scale = (size - pad * 2) / Math.max(spanX, spanY);
  const cx = (minX + maxX) * 0.5;
  const cyMid = (minY + maxY) * 0.5;
  const half = size * 0.5;

  const baseRgb = opts.paletteRgb ?? kitTintRgb(opts.kitHint, opts.modelId ?? mesh.modelId);
  const totalTris = Math.floor(idx.length / 3);
  const stride = Math.max(1, Math.ceil(totalTris / 620));
  const triangles: ProjectedIsoTri[] = [];

  for (let t = 0; t < totalTris; t += stride) {
    const i0 = idx[t * 3]!;
    const i1 = idx[t * 3 + 1]!;
    const i2 = idx[t * 3 + 2]!;
    if (i0 >= vCount || i1 >= vCount || i2 >= vCount) continue;

    const ax = pos[i0 * 3]!;
    const ay = pos[i0 * 3 + 1]!;
    const az = pos[i0 * 3 + 2]!;
    const ux = pos[i1 * 3]! - ax;
    const uy = pos[i1 * 3 + 1]! - ay;
    const uz = pos[i1 * 3 + 2]! - az;
    const wx = pos[i2 * 3]! - ax;
    const wy = pos[i2 * 3 + 1]! - ay;
    const wz = pos[i2 * 3 + 2]! - az;

    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-6) continue;
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;
    // Orient the face normal by the authored vertex normals when present, independent of winding.
    const vn = mesh.normals;
    if (vn && vn.length >= vCount * 3) {
      const ax3 = vn[i0 * 3]! + vn[i1 * 3]! + vn[i2 * 3]!;
      const ay3 = vn[i0 * 3 + 1]! + vn[i1 * 3 + 1]! + vn[i2 * 3 + 1]!;
      const az3 = vn[i0 * 3 + 2]! + vn[i1 * 3 + 2]! + vn[i2 * 3 + 2]!;
      if (ax3 * nx + ay3 * ny + az3 * nz < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
    }
    if (ny < THUMB_CEILING_NY) continue;

    // Warm key from upper-left-front, cool teal rim from opposite side.
    const keyDot = Math.max(0, nx * 0.45 + ny * 0.78 + nz * 0.42);
    const fillDot = Math.max(0, -nx * 0.55 + ny * 0.35 - nz * 0.65);
    const yMix = (normY[i0]! + normY[i1]! + normY[i2]!) / 3;
    const lum = 0.42 + keyDot * 0.62 + fillDot * 0.16 + yMix * 0.18;

    const r = clampByte(baseRgb[0] * lum + keyDot * 28);
    const g = clampByte(baseRgb[1] * lum + keyDot * 20 + fillDot * 12);
    const b = clampByte(baseRgb[2] * lum + fillDot * 24);

    triangles.push({
      x0: half + (projX[i0]! - cx) * scale,
      y0: half + (projY[i0]! - cyMid) * scale,
      x1: half + (projX[i1]! - cx) * scale,
      y1: half + (projY[i1]! - cyMid) * scale,
      x2: half + (projX[i2]! - cx) * scale,
      y2: half + (projY[i2]! - cyMid) * scale,
      depth: (projZ[i0]! + projZ[i1]! + projZ[i2]!) / 3,
      fillCss: `rgb(${r},${g},${b})`,
      strokeCss: `rgba(${clampByte(r * 0.55)},${clampByte(g * 0.55)},${clampByte(b * 0.58)},0.55)`,
    });
  }

  triangles.sort((a, b) => a.depth - b.depth);
  return {
    triangles,
    minX,
    maxX,
    minY,
    maxY,
    aspectRatio: spanX / spanY,
  };
}

function renderProjectedSvgUrl(proj: ArchThumbProjection, size: number): string {
  const polys = proj.triangles
    .map(
      (tri) =>
        `<polygon points="${tri.x0.toFixed(1)},${tri.y0.toFixed(1)} ${tri.x1.toFixed(1)},${tri.y1.toFixed(1)} ${tri.x2.toFixed(1)},${tri.y2.toFixed(1)}" fill="${tri.fillCss}" stroke="${tri.strokeCss}" stroke-width="0.6"/>`,
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${THUMB_RADIUS}" fill="${THUMB_BG}" stroke="${THUMB_EDGE}"/>${polys}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function renderFallbackIsoSvgUrl(size: number, kitHint?: string, modelId = 0): string {
  const [r, g, b] = kitTintRgb(kitHint, modelId);
  const top = `rgb(${clampByte(r * 1.15)},${clampByte(g * 1.1)},${clampByte(b * 1.05)})`;
  const left = `rgb(${clampByte(r * 0.72)},${clampByte(g * 0.72)},${clampByte(b * 0.76)})`;
  const right = `rgb(${clampByte(r * 0.52)},${clampByte(g * 0.54)},${clampByte(b * 0.6)})`;
  const c = size * 0.5;
  const rx = size * 0.28;
  const ry = size * 0.14;
  const h = size * 0.28;
  const topY = c - h * 0.55;
  const midY = c - h * 0.1;
  const botY = c + h * 0.7;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">`
    + `<rect width="${size}" height="${size}" rx="${THUMB_RADIUS}" fill="${THUMB_BG}" stroke="${THUMB_EDGE}"/>`
    + `<polygon points="${c},${topY} ${c + rx},${topY + ry} ${c},${topY + ry * 2} ${c - rx},${topY + ry}" fill="${top}" stroke="${THUMB_EDGE}" stroke-width="0.9"/>`
    + `<polygon points="${c - rx},${topY + ry} ${c},${topY + ry * 2} ${c},${botY} ${c - rx},${midY + ry * 2}" fill="${left}" stroke="${THUMB_EDGE}" stroke-width="0.9"/>`
    + `<polygon points="${c + rx},${topY + ry} ${c},${topY + ry * 2} ${c},${botY} ${c + rx},${midY + ry * 2}" fill="${right}" stroke="${THUMB_EDGE}" stroke-width="0.9"/>`
    + `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Renders a cached 3D isometric shaded thumbnail data URL for an ARCH3D mesh or fallback glyph. */
export function renderArch3dIsometricThumbnail(
  mesh: Arch3dMesh | null,
  opts: { size?: number; kitHint?: string; modelId?: number; paletteRgb?: [number, number, number] } = {},
): string {
  const size = opts.size ?? 72;
  if (!mesh || mesh.positions.length < 9 || mesh.indices.length < 3) {
    return renderFallbackIsoSvgUrl(size, opts.kitHint, opts.modelId);
  }
  const proj = projectArch3dIsometric(mesh, opts);
  if (proj.triangles.length === 0) {
    return renderFallbackIsoSvgUrl(size, opts.kitHint, opts.modelId);
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(size * 0.5, size * 0.42, 4, size * 0.5, size * 0.5, size * 0.65);
      grad.addColorStop(0, THUMB_BG_RAISED);
      grad.addColorStop(1, THUMB_BG);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);

      ctx.lineWidth = 0.7;
      for (const tri of proj.triangles) {
        ctx.beginPath();
        ctx.moveTo(tri.x0, tri.y0);
        ctx.lineTo(tri.x1, tri.y1);
        ctx.lineTo(tri.x2, tri.y2);
        ctx.closePath();
        ctx.fillStyle = tri.fillCss;
        ctx.fill();
        ctx.strokeStyle = tri.strokeCss;
        ctx.stroke();
      }
      ctx.strokeStyle = THUMB_FRAME;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, size - 1, size - 1);
      return canvas.toDataURL('image/png');
    }
  }
  return renderProjectedSvgUrl(proj, size);
}
