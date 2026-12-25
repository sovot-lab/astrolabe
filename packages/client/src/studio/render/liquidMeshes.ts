import type { AssetMode, LiquidKind } from '@astrolabe/core';
import type { StaticChunkData } from './chunkBatcher.ts';
import type { RenderLiquidPlane } from './classicWaterPlanes.ts';

interface LiquidStylePreset {
  rgb: [number, number, number];
  alpha: number;
  emissive: number;
  archive: number;
  record: number;
}

export const LIQUID_STYLE_PRESETS: Readonly<Record<LiquidKind, LiquidStylePreset>> = {
  water: { rgb: [0.16, 0.56, 0.86], alpha: 0.62, emissive: 0.06, archive: 74, record: 1 },
  lava: { rgb: [1.0, 0.34, 0.08], alpha: 0.86, emissive: 0.78, archive: 74, record: 1 },
  acid: { rgb: [0.36, 0.96, 0.22], alpha: 0.74, emissive: 0.62, archive: 74, record: 1 },
  swamp: { rgb: [0.28, 0.44, 0.24], alpha: 0.78, emissive: 0.04, archive: 74, record: 1 },
};

const LIQUID_TILE_METRES = 4.0;
const UNDERSIDE_OFFSET_M = 0.005;

function clampChannel(v: number, fallback: number, maxVal = 1.5): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(maxVal, v)) : fallback;
}

/** Builds translucent WebGL2 slab chunks for stage liquids with outward +Y CW front-facing winding. */
export function buildStageLiquidChunks(
  liquids: readonly RenderLiquidPlane[],
  assetMode: AssetMode = 'fallback',
  blockIndexById: ReadonlyMap<string, number> = new Map(),
): StaticChunkData[] {
  const chunks: StaticChunkData[] = [];
  for (let li = 0; li < liquids.length; li++) {
    const liq = liquids[li]!;
    const preset = LIQUID_STYLE_PRESETS[liq.kind] ?? LIQUID_STYLE_PRESETS.water;
    const hw = Math.max(0.5, (Number.isFinite(liq.size[0]) ? Math.abs(liq.size[0]) : 8) * 0.5);
    const hd = Math.max(0.5, (Number.isFinite(liq.size[1]) ? Math.abs(liq.size[1]) : 8) * 0.5);
    const cx = Number.isFinite(liq.t[0]) ? liq.t[0] : 0;
    const y = Number.isFinite(liq.t[1]) ? liq.t[1] : 0;
    const cz = Number.isFinite(liq.t[2]) ? liq.t[2] : 0;

    const r = liq.color ? clampChannel(liq.color[0], preset.rgb[0]) : preset.rgb[0];
    const g = liq.color ? clampChannel(liq.color[1], preset.rgb[1]) : preset.rgb[1];
    const b = liq.color ? clampChannel(liq.color[2], preset.rgb[2]) : preset.rgb[2];
    const rawAlpha = liq.color && Number.isFinite(liq.color[3]) ? liq.color[3] : preset.alpha;
    const alpha = Math.max(0.12, Math.min(0.95, rawAlpha));

    const uSpan = Math.max(1, (hw * 2) / LIQUID_TILE_METRES);
    const vSpan = Math.max(1, (hd * 2) / LIQUID_TILE_METRES);

    // Top corners: [0,0], [1,0], [1,1], [0,1]. Underside faces down for submerged Walk Mode views.
    const positions = new Float32Array([
      cx - hw, y, cz - hd,
      cx + hw, y, cz - hd,
      cx + hw, y, cz + hd,
      cx - hw, y, cz + hd,
      cx - hw, y - UNDERSIDE_OFFSET_M, cz - hd,
      cx + hw, y - UNDERSIDE_OFFSET_M, cz - hd,
      cx + hw, y - UNDERSIDE_OFFSET_M, cz + hd,
      cx - hw, y - UNDERSIDE_OFFSET_M, cz + hd,
    ]);
    const normals = new Float32Array([
      0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
      0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
    ]);
    const uvs = new Float32Array([
      0, 0, uSpan, 0, uSpan, vSpan, 0, vSpan,
      0, 0, uSpan, 0, uSpan, vSpan, 0, vSpan,
    ]);
    const blockIdx = liq.blockId === undefined ? undefined : blockIndexById.get(liq.blockId);
    const blockIndices = new Float32Array(8).fill(blockIdx ?? 0);
    const ur = r * 0.78;
    const ug = g * 0.78;
    const ub = b * 0.78;
    const tints = new Float32Array([
      r, g, b, r, g, b, r, g, b, r, g, b,
      ur, ug, ub, ur, ug, ub, ur, ug, ub, ur, ug, ub,
    ]);
    // Outward +Y CW front-facing winding on top slab; reversed winding on underside.
    const indices = new Uint32Array([
      0, 2, 1, 0, 3, 2,
      4, 5, 6, 4, 6, 7,
    ]);

    const textureKey = `${assetMode}:${preset.archive}:${preset.record}`;
    chunks.push({
      key: `liquid:${liq.key || li}:${liq.kind}`,
      textureKey,
      archive: preset.archive,
      record: preset.record,
      texelUv: false,
      alpha,
      emissive: preset.emissive,
      isShellOrCeiling: false,
      editorOnly: false,
      walkOnly: false,
      blockIdx,
      positions,
      normals,
      uvs,
      blockIndices,
      tints,
      indices,
    });
  }
  return chunks;
}
