import {
  listAllNodes,
  type AstrolabeDocument,
  type LightComponent,
  type Vec3,
} from '@astrolabe/core';
import type { RgbaImage } from '../assetSource.ts';
import type { BillboardGroupData, DynamicPartData, StaticChunkData } from './chunkBatcher.ts';
import type { LightingMode } from './shaders.ts';

export interface StaticGpuChunk {
  data: StaticChunkData;
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  indexCount: number;
}

export interface DynamicGpuBatch {
  data: DynamicPartData;
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  indexCount: number;
}

export interface BillboardGpuGroup {
  data: BillboardGroupData;
  vao: WebGLVertexArrayObject;
  quadVbo: WebGLBuffer;
  quadIbo: WebGLBuffer;
  instanceVbo: WebGLBuffer;
  instanceCount: number;
  wasDynamic?: boolean;
}

export interface MeshUniforms {
  uViewProj: WebGLUniformLocation | null;
  uNodeOffset: WebGLUniformLocation | null;
  uNodePivot: WebGLUniformLocation | null;
  uNodeRot: WebGLUniformLocation | null;
  uSunDir: WebGLUniformLocation | null;
  uLightPos: WebGLUniformLocation | null;
  uSliceEnabled: WebGLUniformLocation | null;
  uSliceY: WebGLUniformLocation | null;
  uSliceMinY: WebGLUniformLocation | null;
  uCutaway: WebGLUniformLocation | null;
  uMinY: WebGLUniformLocation | null;
  uHeightSpan: WebGLUniformLocation | null;
  uTint: WebGLUniformLocation | null;
  uAlpha: WebGLUniformLocation | null;
  uEmissive: WebGLUniformLocation | null;
  uTexelUv: WebGLUniformLocation | null;
  uSoloBlockIdx: WebGLUniformLocation | null;
  uLightingMode: WebGLUniformLocation | null;
  uTorchFlicker: WebGLUniformLocation | null;
  uPointLightCount: WebGLUniformLocation | null;
  uPointLightsPos: WebGLUniformLocation | null;
  uPointLightsCol: WebGLUniformLocation | null;
  uFogColor: WebGLUniformLocation | null;
  uFogDensity: WebGLUniformLocation | null;
  uCamPos: WebGLUniformLocation | null;
  uFocusY: WebGLUniformLocation | null;
  uOrbitFocus: WebGLUniformLocation | null;
  uZoneAmbMult: WebGLUniformLocation | null;
  uZoneSunMult: WebGLUniformLocation | null;
}

export interface BillboardUniforms {
  uViewProj: WebGLUniformLocation | null;
  uCamRight: WebGLUniformLocation | null;
  uSunDir: WebGLUniformLocation | null;
  uLightPos: WebGLUniformLocation | null;
  uSliceEnabled: WebGLUniformLocation | null;
  uSliceY: WebGLUniformLocation | null;
  uSliceMinY: WebGLUniformLocation | null;
  uMinY: WebGLUniformLocation | null;
  uHeightSpan: WebGLUniformLocation | null;
  uSoloBlockIdx: WebGLUniformLocation | null;
  uLightingMode: WebGLUniformLocation | null;
  uTorchFlicker: WebGLUniformLocation | null;
  uPointLightCount: WebGLUniformLocation | null;
  uPointLightsPos: WebGLUniformLocation | null;
  uPointLightsCol: WebGLUniformLocation | null;
  uFogColor: WebGLUniformLocation | null;
  uFogDensity: WebGLUniformLocation | null;
  uCamPos: WebGLUniformLocation | null;
  uFocusY: WebGLUniformLocation | null;
  uOrbitFocus: WebGLUniformLocation | null;
  uZoneAmbMult: WebGLUniformLocation | null;
  uZoneSunMult: WebGLUniformLocation | null;
}

export function lightingModeInt(mode: LightingMode): number {
  if (mode === 'torchlight') return 1;
  if (mode === 'fullbright') return 2;
  return 0;
}

export function queryMeshUniforms(gl: WebGL2RenderingContext, prog: WebGLProgram): MeshUniforms {
  return {
    uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
    uNodeOffset: gl.getUniformLocation(prog, 'uNodeOffset'),
    uNodePivot: gl.getUniformLocation(prog, 'uNodePivot'),
    uNodeRot: gl.getUniformLocation(prog, 'uNodeRot'),
    uSunDir: gl.getUniformLocation(prog, 'uSunDir'),
    uLightPos: gl.getUniformLocation(prog, 'uLightPos'),
    uSliceEnabled: gl.getUniformLocation(prog, 'uSliceEnabled'),
    uSliceY: gl.getUniformLocation(prog, 'uSliceY'),
    uSliceMinY: gl.getUniformLocation(prog, 'uSliceMinY'),
    uCutaway: gl.getUniformLocation(prog, 'uCutaway'),
    uMinY: gl.getUniformLocation(prog, 'uMinY'),
    uHeightSpan: gl.getUniformLocation(prog, 'uHeightSpan'),
    uTint: gl.getUniformLocation(prog, 'uTint'),
    uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
    uEmissive: gl.getUniformLocation(prog, 'uEmissive'),
    uTexelUv: gl.getUniformLocation(prog, 'uTexelUv'),
    uSoloBlockIdx: gl.getUniformLocation(prog, 'uSoloBlockIdx'),
    uLightingMode: gl.getUniformLocation(prog, 'uLightingMode'),
    uTorchFlicker: gl.getUniformLocation(prog, 'uTorchFlicker'),
    uPointLightCount: gl.getUniformLocation(prog, 'uPointLightCount'),
    uPointLightsPos: gl.getUniformLocation(prog, 'uPointLightsPos'),
    uPointLightsCol: gl.getUniformLocation(prog, 'uPointLightsCol'),
    uFogColor: gl.getUniformLocation(prog, 'uFogColor'),
    uFogDensity: gl.getUniformLocation(prog, 'uFogDensity'),
    uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
    uFocusY: gl.getUniformLocation(prog, 'uFocusY'),
    uOrbitFocus: gl.getUniformLocation(prog, 'uOrbitFocus'),
    uZoneAmbMult: gl.getUniformLocation(prog, 'uZoneAmbMult'),
    uZoneSunMult: gl.getUniformLocation(prog, 'uZoneSunMult'),
  };
}

export function queryBillboardUniforms(gl: WebGL2RenderingContext, prog: WebGLProgram): BillboardUniforms {
  return {
    uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
    uCamRight: gl.getUniformLocation(prog, 'uCamRight'),
    uSunDir: gl.getUniformLocation(prog, 'uSunDir'),
    uLightPos: gl.getUniformLocation(prog, 'uLightPos'),
    uSliceEnabled: gl.getUniformLocation(prog, 'uSliceEnabled'),
    uSliceY: gl.getUniformLocation(prog, 'uSliceY'),
    uSliceMinY: gl.getUniformLocation(prog, 'uSliceMinY'),
    uMinY: gl.getUniformLocation(prog, 'uMinY'),
    uHeightSpan: gl.getUniformLocation(prog, 'uHeightSpan'),
    uSoloBlockIdx: gl.getUniformLocation(prog, 'uSoloBlockIdx'),
    uLightingMode: gl.getUniformLocation(prog, 'uLightingMode'),
    uTorchFlicker: gl.getUniformLocation(prog, 'uTorchFlicker'),
    uPointLightCount: gl.getUniformLocation(prog, 'uPointLightCount'),
    uPointLightsPos: gl.getUniformLocation(prog, 'uPointLightsPos'),
    uPointLightsCol: gl.getUniformLocation(prog, 'uPointLightsCol'),
    uFogColor: gl.getUniformLocation(prog, 'uFogColor'),
    uFogDensity: gl.getUniformLocation(prog, 'uFogDensity'),
    uCamPos: gl.getUniformLocation(prog, 'uCamPos'),
    uFocusY: gl.getUniformLocation(prog, 'uFocusY'),
    uOrbitFocus: gl.getUniformLocation(prog, 'uOrbitFocus'),
    uZoneAmbMult: gl.getUniformLocation(prog, 'uZoneAmbMult'),
    uZoneSunMult: gl.getUniformLocation(prog, 'uZoneSunMult'),
  };
}

export function uploadRgbaTexture(gl: WebGL2RenderingContext, img: RgbaImage, cutout = false): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, img.width, img.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, img.rgba);
  if (cutout) {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  } else {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  return tex;
}

export function createMeshVao(
  gl: WebGL2RenderingContext,
  positions: Float32Array,
  normals: Float32Array,
  uvs: Float32Array,
  blockIndices: Float32Array,
  tints: Float32Array,
  indices: Uint32Array,
): { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[] } {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const buffers: WebGLBuffer[] = [];
  const pushAttr = (loc: number, data: Float32Array, size: number) => {
    const buf = gl.createBuffer()!;
    buffers.push(buf);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
  };
  pushAttr(0, positions, 3);
  pushAttr(1, normals, 3);
  pushAttr(2, uvs, 2);
  pushAttr(3, blockIndices, 1);
  pushAttr(4, tints, 3);
  const ebo = gl.createBuffer()!;
  buffers.push(ebo);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, buffers };
}

export function packBillboardInstances(
  grp: BillboardGroupData,
  loadedSpriteSizes: ReadonlyMap<string, { w: number; h: number }>,
  opts?: {
    offsets?: ReadonlyMap<string, Vec3>;
    hiddenIds?: ReadonlySet<string>;
    /** Scene block indices whose billboards are culled (hidden border caps). */
    hiddenBlockIdxs?: ReadonlySet<number>;
    soloBlockIdx?: number;
    soloPass?: 'solo' | 'ghost';
  },
): Float32Array {
  const sz = loadedSpriteSizes.get(grp.textureKey);
  const items = grp.items.filter((it) => {
    if (opts?.hiddenIds?.has(it.nodeId)) return false;
    if (opts?.hiddenBlockIdxs?.has(it.blockIdx)) return false;
    if (opts?.soloBlockIdx !== undefined && opts.soloBlockIdx >= 0 && opts.soloPass) {
      const match = Math.abs(it.blockIdx - opts.soloBlockIdx) <= 0.5;
      if (opts.soloPass === 'solo' ? !match : match) return false;
    }
    return true;
  });
  const out = new Float32Array(items.length * 11);
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const off = opts?.offsets?.get(it.nodeId);
    const w = it.isClassicFlat && sz ? sz.w * it.scaleX : it.width;
    const h = it.isClassicFlat && sz ? sz.h * it.scaleY : it.height;
    const base = i * 11;
    out[base + 0] = it.center[0] + (off?.[0] ?? 0);
    out[base + 1] = it.center[1] + (off?.[1] ?? 0);
    out[base + 2] = it.center[2] + (off?.[2] ?? 0);
    out[base + 3] = w;
    out[base + 4] = h;
    out[base + 5] = it.blockIdx;
    out[base + 6] = it.emissive;
    out[base + 7] = it.alpha;
    out[base + 8] = it.tint[0];
    out[base + 9] = it.tint[1];
    out[base + 10] = it.tint[2];
  }
  return out;
}

export function createBillboardGroupGpu(
  gl: WebGL2RenderingContext,
  grp: BillboardGroupData,
  loadedSpriteSizes: ReadonlyMap<string, { w: number; h: number }>,
): BillboardGpuGroup {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);

  const quadData = new Float32Array([
    -0.5, 0, 0, 1,
     0.5, 0, 1, 1,
     0.5, 1, 1, 0,
    -0.5, 1, 0, 0,
  ]);
  const quadVbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.bufferData(gl.ARRAY_BUFFER, quadData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

  const quadIbo = gl.createBuffer()!;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quadIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);

  const instanceVbo = gl.createBuffer()!;
  const instArr = packBillboardInstances(grp, loadedSpriteSizes);
  gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
  gl.bufferData(gl.ARRAY_BUFFER, instArr, gl.DYNAMIC_DRAW);
  const stride = 11 * 4;
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 0);
  gl.vertexAttribDivisor(2, 1);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 16);
  gl.vertexAttribDivisor(3, 1);
  gl.enableVertexAttribArray(4);
  gl.vertexAttribPointer(4, 3, gl.FLOAT, false, stride, 32);
  gl.vertexAttribDivisor(4, 1);

  gl.bindVertexArray(null);
  return { data: grp, vao, quadVbo, quadIbo, instanceVbo, instanceCount: grp.items.length };
}

function parseHexColorRgb(hex: string | undefined): [number, number, number] {
  if (!hex || !hex.startsWith('#') || (hex.length !== 7 && hex.length !== 4)) {
    return [1.0, 0.78, 0.44];
  }
  if (hex.length === 4) {
    const r = parseInt(hex[1]! + hex[1]!, 16) / 255;
    const g = parseInt(hex[2]! + hex[2]!, 16) / 255;
    const b = parseInt(hex[3]! + hex[3]!, 16) / 255;
    return Number.isFinite(r + g + b) ? [r, g, b] : [1.0, 0.78, 0.44];
  }
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return Number.isFinite(r + g + b) ? [r, g, b] : [1.0, 0.78, 0.44];
}

export interface TorchFlickerSample {
  scale: number;
  radiusScale: number;
  jitterX: number;
  jitterY: number;
}

/** Deterministic multi-sine torch flicker; returns static neutral values under reduced motion. */
export function computeTorchFlicker(timeSec: number, reducedMotion = false): TorchFlickerSample {
  if (reducedMotion || !Number.isFinite(timeSec)) {
    return { scale: 1, radiusScale: 1, jitterX: 0, jitterY: 0 };
  }
  const wave =
    0.55 * Math.sin(timeSec * 5.3) +
    0.3 * Math.sin(timeSec * 11.7 + 1.1) +
    0.15 * Math.sin(timeSec * 19.1 + 2.4);
  return {
    scale: 1 + 0.085 * wave,
    radiusScale: 1 + 0.055 * wave,
    jitterX: 0.03 * Math.sin(timeSec * 7.1),
    jitterY: 0.025 * Math.cos(timeSec * 9.3),
  };
}

function hashPhase(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 6283) / 1000;
}

export function collectPointLights(
  doc: AstrolabeDocument,
  refPos: Vec3,
  lightingMode: LightingMode,
  flickerOpts?: { timeSec: number; reducedMotion?: boolean; boostIntensity?: number },
): { count: number; posArr: Float32Array; colArr: Float32Array } {
  const candidates: Array<{ distSq: number; pos: Vec3; radius: number; rgb: [number, number, number]; intensity: number }> = [];
  const flickerActive = lightingMode === 'torchlight' && Boolean(flickerOpts) && !flickerOpts?.reducedMotion;
  for (const n of listAllNodes(doc)) {
    if (n.visible === false) continue;
    const lc = n.components.find((c) => c.kind === 'light') as LightComponent | undefined;
    if (!lc) continue;
    const dx = n.t[0] - refPos[0];
    const dy = n.t[1] - refPos[1];
    const dz = n.t[2] - refPos[2];
    const baseRadius = Math.max(1.5, Math.min(36, lc.radius || 8));
    const baseIntensity = flickerOpts?.boostIntensity ?? (lightingMode === 'torchlight' ? 1.25 : 0.72);
    const fl = flickerActive ? computeTorchFlicker((flickerOpts?.timeSec ?? 0) + hashPhase(n.id), false) : null;
    candidates.push({
      distSq: dx * dx + dy * dy + dz * dz,
      pos: n.t,
      radius: fl ? baseRadius * fl.radiusScale : baseRadius,
      rgb: parseHexColorRgb(lc.color),
      intensity: fl ? baseIntensity * fl.scale : baseIntensity,
    });
  }
  candidates.sort((a, b) => a.distSq - b.distSq);
  const count = Math.min(16, candidates.length);
  const posArr = new Float32Array(16 * 4);
  const colArr = new Float32Array(16 * 4);
  for (let i = 0; i < count; i++) {
    const c = candidates[i]!;
    posArr[i * 4 + 0] = c.pos[0];
    posArr[i * 4 + 1] = c.pos[1];
    posArr[i * 4 + 2] = c.pos[2];
    posArr[i * 4 + 3] = c.radius;
    colArr[i * 4 + 0] = c.rgb[0];
    colArr[i * 4 + 1] = c.rgb[1];
    colArr[i * 4 + 2] = c.rgb[2];
    colArr[i * 4 + 3] = c.intensity;
  }
  return { count, posArr, colArr };
}
