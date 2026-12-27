import type { AstrolabeDocument, AuthoringStageKind, StageEnvironment, Vec3 } from '@astrolabe/core';
import { evaluateAmbientZones } from '@astrolabe/simulation';
import type { WorldOpenSocket } from '@astrolabe/spatial';
import type { CompileResult } from '@astrolabe/targets';
import type { AssetSource } from '../assetSource.ts';
import {
  VIEW_FOV_DEG,
  WALK_FOV_DEG,
  type SculptBrushState,
  type SubSelectMode,
  type ToolMode,
  type WaypointHitPoint,
  type WaypointRef,
} from '../viewport/types.ts';
import { eulerRadToMat3, IDENTITY_MAT3, isNonZeroVec3, type ActionPreviewGhost } from './actionPreview.ts';
import { hiddenBlockIndices } from './borderBlocks.ts';
import {
  appendBlueprintOverlayLines,
  drawBlueprintGhostMesh,
  drawBlueprintSocketsHud,
  type BlueprintGhostCache,
  type BlueprintGhostState,
  type SocketHitPoint,
} from './blueprintGhost.ts';
import { createOcclusionTester } from './editorMarkers.ts';
import type { OverlayOcclusion, ViewportGizmoPass } from './gizmoPass.ts';
import type { MarkerPalette, MarkerStyle } from './markerThemes.ts';
import {
  collectPointLights,
  computeTorchFlicker,
  lightingModeInt,
  packBillboardInstances,
  type BillboardUniforms,
  type DynamicGpuBatch,
  type MeshUniforms,
  type StaticGpuChunk,
} from './gpuResources.ts';
import {
  drawViewportOverlayHud,
  lookAtLH,
  mulMat4,
  perspectiveLH,
  type GizmoHitPoint,
  type OverlayClip,
  type OverlayFilters,
} from './overlayHud.ts';
import { type ScreenRect } from './hudPrimitives.ts';
import type { OverlayStats } from './overlayAnimLoop.ts';
import { buildOverlayGizmoScene } from './overlayGeometry.ts';
import { collectOverlayLineVerts } from './overlayLines.ts';
import type { SceneGpuCache } from './sceneCache.ts';
import type { LightingMode } from './shaders.ts';
import { computeAtmosphereVisuals, skyboxFromWorldClimate, type SkyPassRenderer } from './skyPass.ts';
import { appendWorldGridLines, worldGridY } from './worldGrid.ts';

export interface FrameReadability {
  sliceEnabled: boolean;
  sliceY: number;
  sliceMinY: number;
  isolateLevel: boolean;
  minY: number;
  maxY: number;
  cutaway: boolean;
  soloBlock: boolean;
  showBorders?: boolean;
  overworldSurroundings?: boolean;
  playabilityOverlay: boolean;
  overlayFilters: OverlayFilters;
  /** Occluded overlays: faint x-ray (default) or fully hidden behind geometry. */
  overlayOcclusion?: OverlayOcclusion;
  lightingMode: LightingMode;
  markerStyle?: MarkerStyle;
  markerPalette?: MarkerPalette;
  highContrast?: boolean;
  reducedMotion?: boolean;
  alwaysShowAxisLabels?: boolean;
}

export interface FrameRenderContext {
  gl: WebGL2RenderingContext;
  meshProg: WebGLProgram;
  uLoc: MeshUniforms;
  bbProg: WebGLProgram;
  bbLoc: BillboardUniforms;
  lineProg: WebGLProgram;
  lineVpLoc: WebGLUniformLocation | null;
  lineVao: WebGLVertexArrayObject;
  lineVbo: WebGLBuffer;
  overlayCtx: CanvasRenderingContext2D;
  scene: SceneGpuCache;
  assets: AssetSource;
  blueprintCache: BlueprintGhostCache;
  skyPass?: SkyPassRenderer | null;
  stageKind?: AuthoringStageKind;
  stageEnv?: StageEnvironment | null;
  doc: AstrolabeDocument;
  compile: CompileResult | null;
  width: number;
  height: number;
  farClipM: number;
  cam: { eye: Vec3; right: Vec3; up: Vec3; forward: Vec3 };
  target: Vec3;
  walkPos: Vec3;
  walkMode: boolean;
  tool: ToolMode;
  subSelect: SubSelectMode;
  selectedNodeId: string | null;
  selectedNodeIds: ReadonlySet<string>;
  recentAgentNodeIds: ReadonlySet<string>;
  hoveredAxis: 'x' | 'y' | 'z' | null;
  hoveredNodeId?: string | null;
  draggingAxis: 'x' | 'y' | 'z' | null;
  hoveredWaypoint?: WaypointRef | null;
  draggingWaypoint?: WaypointRef | null;
  selectedFaceIndex?: number;
  pickedFaceTri: [Vec3, Vec3, Vec3] | null;
  ghostPreview: { pos: Vec3; label: string } | null;
  blueprintGhost: BlueprintGhostState | null;
  openSockets: readonly WorldOpenSocket[];
  activeSocketId: string | null;
  patrolPreview: boolean;
  walkAnimOffsets: ReadonlyMap<string, Vec3>;
  walkAnimRotations?: ReadonlyMap<string, Vec3>;
  actionPreviewOffsets?: ReadonlyMap<string, Vec3>;
  actionPreviewRotations?: ReadonlyMap<string, Vec3>;
  actionPreviewGhosts?: ReadonlyMap<string, ActionPreviewGhost>;
  patrolPreviewOffsets: ReadonlyMap<string, Vec3>;
  hiddenEncounterIds?: ReadonlySet<string>;
  readability: FrameReadability;
  soloParentBlockId: string | null;
  /** Root block ids culled from the orbit view (hidden `B*.RDB` border caps). */
  hiddenBlockIds?: ReadonlySet<string>;
  occludedRects?: readonly ScreenRect[];
  /** Screen-width overlay pass; without it every overlay falls back to the 1px line path. */
  gizmoPass?: ViewportGizmoPass | null;
  /** Overlay chevron clock in seconds. */
  overlayTimeSec?: number;
  torchTimeSec?: number;
  sculptBrush?: SculptBrushState | null;
  sculptHoverPos?: Vec3 | null;
  sampleLandHeight?: (worldX: number, worldZ: number) => number | null;
}

export interface FrameRenderOutput {
  drawCalls: number;
  gizmoHits: GizmoHitPoint[];
  socketHits: SocketHitPoint[];
  waypointHits: WaypointHitPoint[];
  overlayStats: OverlayStats;
}

/** Centre of the full-brightness floor band: the isolated level, the slice floor, or the orbit target. */
export function computeFocusY(r: Pick<FrameReadability, 'sliceEnabled' | 'sliceY' | 'sliceMinY' | 'isolateLevel'>, target: Vec3): number {
  if (!r.sliceEnabled) return target[1];
  if (r.isolateLevel && r.sliceMinY > -9000) return (r.sliceMinY + r.sliceY) * 0.5;
  return r.sliceY - 1.6;
}

/** Overlay clip mirroring the shader: slice band, isolated level floor, solo block, and hidden border caps. */
export function buildOverlayClip(ctx: Pick<FrameRenderContext, 'walkMode' | 'readability' | 'soloParentBlockId' | 'hiddenBlockIds'>): OverlayClip {
  const r = ctx.readability;
  const sliceOn = !ctx.walkMode && r.sliceEnabled;
  return {
    sliceY: sliceOn ? r.sliceY : Infinity,
    sliceMinY: sliceOn && r.isolateLevel ? r.sliceMinY : -Infinity,
    soloParentBlockId: ctx.walkMode ? null : ctx.soloParentBlockId,
    hiddenBlockIds: ctx.walkMode ? undefined : ctx.hiddenBlockIds,
  };
}

/** Executes the WebGL2 scene passes and 2D HUD overlay using Bunnyfall left-handed projection + CW winding. */
export function renderViewportFrame(ctx: FrameRenderContext): FrameRenderOutput {
  const { gl, uLoc: u, bbLoc: bLoc, doc, scene, readability, cam } = ctx;
  const effectiveEnv: StageEnvironment | null | undefined =
    ctx.stageKind === 'dungeon' && readability.overworldSurroundings && ctx.stageEnv
      ? {
          ...ctx.stageEnv,
          atmosphere: {
            ...ctx.stageEnv.atmosphere,
            skybox: skyboxFromWorldClimate(doc.stage.worldClimate),
            weather: 'sunny',
            timeOfDayHours: 12,
          },
        }
      : ctx.stageEnv;
  const atmo = computeAtmosphereVisuals(effectiveEnv);
  let zoneFogBlendWeight = 0;
  let zoneAmbMult = 1;
  let zoneSunMult = 1;
  if (ctx.walkMode) {
    const zoneState = evaluateAmbientZones(ctx.stageEnv?.atmosphere.ambientZones ?? [], cam.eye);
    const fo = zoneState.fogOverride;
    if (fo && fo.mode !== 'off' && zoneState.weight > 0) {
      const w = Math.max(0, Math.min(1, zoneState.weight));
      zoneFogBlendWeight = w;
      const targetDensity = fo.density > 0 ? fo.density : fo.mode === 'linear' ? 0.035 : 0;
      if (atmo.fogDensity <= 0) {
        atmo.fogColor = [...fo.color] as Vec3;
        atmo.fogDensity = targetDensity * w;
      } else {
        atmo.fogColor = [
          atmo.fogColor[0] + (fo.color[0] - atmo.fogColor[0]) * w,
          atmo.fogColor[1] + (fo.color[1] - atmo.fogColor[1]) * w,
          atmo.fogColor[2] + (fo.color[2] - atmo.fogColor[2]) * w,
        ];
        atmo.fogDensity = atmo.fogDensity + (targetDensity - atmo.fogDensity) * w;
      }
    }
    const lo = zoneState.lightOverride;
    const lw = Math.max(0, Math.min(1, zoneState.lightWeight ?? 0));
    if (lo && lw > 0) {
      zoneAmbMult = 1 + (lo.ambientScale - 1) * lw;
      zoneSunMult = 1 + (lo.sunScale - 1) * lw;
    }
  }

  let clearR: number;
  let clearG: number;
  let clearB: number;
  if (atmo.drawSky) {
    [clearR, clearG, clearB] = atmo.clearColor;
  } else if (readability.lightingMode === 'torchlight') {
    clearR = 0.045;
    clearG = 0.041;
    clearB = 0.037;
  } else {
    clearR = 0.102;
    clearG = 0.094;
    clearB = 0.086;
  }
  if (ctx.walkMode && !atmo.drawSky && zoneFogBlendWeight > 0 && atmo.fogDensity > 0.0001) {
    const voidScale = 0.88;
    const mistBlend = zoneFogBlendWeight * Math.min(1, atmo.fogDensity * 14 + 0.35);
    clearR += (atmo.fogColor[0] * voidScale - clearR) * mistBlend;
    clearG += (atmo.fogColor[1] * voidScale - clearG) * mistBlend;
    clearB += (atmo.fogColor[2] * voidScale - clearB) * mistBlend;
  }
  gl.clearColor(clearR, clearG, clearB, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  // Left-handed world space mapped into right-handed WebGL NDC yields CW front faces.
  gl.frontFace(gl.CW);
  gl.cullFace(gl.BACK);

  const fovRad = ((ctx.walkMode ? WALK_FOV_DEG : VIEW_FOV_DEG) * Math.PI) / 180;
  const aspect = ctx.width / Math.max(1, ctx.height);
  if (atmo.drawSky && ctx.skyPass) {
    ctx.skyPass.render(gl, cam, fovRad, aspect, atmo);
  }

  const setMeshCulling = () => {
    if (ctx.walkMode || readability.cutaway) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
    } else {
      gl.disable(gl.CULL_FACE);
    }
  };
  setMeshCulling();

  const proj = perspectiveLH(fovRad, aspect, 0.25, ctx.farClipM);
  const view = lookAtLH(cam.eye, cam.right, cam.up, cam.forward);
  const vp = mulMat4(proj, view);

  const soloIdx = ctx.soloParentBlockId ? (scene.blockIndexById.get(ctx.soloParentBlockId) ?? -1) : -1;
  const hiddenIdx = hiddenBlockIndices(ctx.walkMode ? new Set<string>() : (ctx.hiddenBlockIds ?? new Set<string>()), scene.blockIndexById);
  const orbitFocus = ctx.walkMode ? 0 : 1;
  const focusY = computeFocusY(readability, ctx.target);
  const lModeInt = lightingModeInt(readability.lightingMode);
  const refPos = ctx.walkMode ? ctx.walkPos : ctx.target;
  const torchFlicker = ctx.walkMode && readability.lightingMode === 'torchlight'
    ? computeTorchFlicker(ctx.torchTimeSec ?? 0, Boolean(readability.reducedMotion))
    : { scale: 1, radiusScale: 1, jitterX: 0, jitterY: 0 };
  const ptLights = collectPointLights(
    doc,
    refPos,
    readability.lightingMode,
    ctx.walkMode && (readability.lightingMode === 'torchlight' || zoneAmbMult < 0.6)
      ? {
          timeSec: ctx.torchTimeSec ?? 0,
          reducedMotion: Boolean(readability.reducedMotion),
          ...(zoneAmbMult < 0.6 ? { boostIntensity: 1.35 } : {}),
        }
      : undefined,
  );

  let draws = atmo.drawSky && ctx.skyPass ? 1 : 0;
  gl.useProgram(ctx.meshProg);
  gl.uniformMatrix4fv(u.uViewProj, false, vp);
  gl.uniform3f(u.uSunDir, atmo.sunDir[0], atmo.sunDir[1], atmo.sunDir[2]);
  gl.uniform3f(u.uLightPos, refPos[0] + torchFlicker.jitterX, refPos[1] + (ctx.walkMode ? 0.15 : 2.2) + torchFlicker.jitterY, refPos[2]);
  gl.uniform3f(u.uFogColor, atmo.fogColor[0], atmo.fogColor[1], atmo.fogColor[2]);
  gl.uniform1f(u.uFogDensity, readability.lightingMode === 'fullbright' ? 0 : atmo.fogDensity);
  gl.uniform3f(u.uCamPos, cam.eye[0], cam.eye[1], cam.eye[2]);
  gl.uniform1f(u.uSliceEnabled, !ctx.walkMode && readability.sliceEnabled ? 1 : 0);
  gl.uniform1f(u.uSliceY, readability.sliceY);
  gl.uniform1f(u.uSliceMinY, !ctx.walkMode && readability.isolateLevel ? readability.sliceMinY : -9999.0);
  gl.uniform1f(u.uCutaway, !ctx.walkMode && readability.cutaway ? 1 : 0);
  gl.uniform1f(u.uMinY, readability.minY);
  gl.uniform1f(u.uHeightSpan, Math.max(2, readability.maxY - readability.minY));
  gl.uniform1f(u.uSoloBlockIdx, soloIdx);
  gl.uniform1i(u.uLightingMode, lModeInt);
  gl.uniform1f(u.uTorchFlicker, torchFlicker.scale);
  gl.uniform1i(u.uPointLightCount, ptLights.count);
  gl.uniform4fv(u.uPointLightsPos, ptLights.posArr);
  gl.uniform4fv(u.uPointLightsCol, ptLights.colArr);
  gl.uniform1f(u.uFocusY, focusY);
  gl.uniform1f(u.uOrbitFocus, orbitFocus);
  gl.uniform1f(u.uZoneAmbMult, zoneAmbMult);
  gl.uniform1f(u.uZoneSunMult, zoneSunMult);

  const opaqueStatic: StaticGpuChunk[] = [];
  const transStatic: StaticGpuChunk[] = [];
  for (const c of scene.staticChunks) {
    if ((c.data.editorOnly && ctx.walkMode) || (c.data.walkOnly && !ctx.walkMode)) continue;
    if (c.data.blockIdx !== undefined && hiddenIdx.has(c.data.blockIdx)) continue;
    const isSoloGhost = soloIdx >= 0 && c.data.blockIdx !== undefined && Math.abs(c.data.blockIdx - soloIdx) > 0.5;
    if (c.data.alpha >= 0.99 && !isSoloGhost) opaqueStatic.push(c);
    else transStatic.push(c);
  }
  const opaqueDyn: DynamicGpuBatch[] = [];
  const transDyn: DynamicGpuBatch[] = [];
  for (const d of scene.dynamicBatches) {
    if ((d.data.editorOnly && ctx.walkMode) || (d.data.walkOnly && !ctx.walkMode)) continue;
    if (hiddenIdx.has(d.data.blockIdx)) continue;
    const isSoloGhost = soloIdx >= 0 && Math.abs(d.data.blockIdx - soloIdx) > 0.5;
    if (d.data.alpha >= 0.99 && !isSoloGhost) opaqueDyn.push(d);
    else transDyn.push(d);
  }

  const drawStaticList = (list: StaticGpuChunk[]) => {
    for (const c of list) {
      const tex = scene.glTextures.get(c.data.textureKey);
      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
      }
      gl.uniform3f(u.uNodeOffset, 0, 0, 0);
      gl.uniform3f(u.uNodePivot, 0, 0, 0);
      gl.uniformMatrix3fv(u.uNodeRot, false, IDENTITY_MAT3);
      gl.uniform3f(u.uTint, 1, 1, 1);
      gl.uniform1f(u.uAlpha, c.data.alpha);
      gl.uniform1f(u.uEmissive, c.data.emissive);
      gl.uniform1f(u.uTexelUv, c.data.texelUv ? 1 : 0);
      gl.bindVertexArray(c.vao);
      gl.drawElements(gl.TRIANGLES, c.indexCount, gl.UNSIGNED_INT, 0);
      draws++;
    }
  };

  const drawDynList = (list: DynamicGpuBatch[]) => {
    for (const d of list) {
      const isSel = !ctx.walkMode && (ctx.selectedNodeId === d.data.nodeId || ctx.selectedNodeIds.has(d.data.nodeId));
      const off = ctx.walkMode
        ? (ctx.walkAnimOffsets.get(d.data.nodeId) ?? [0, 0, 0])
        : (ctx.actionPreviewOffsets?.get(d.data.nodeId)
          ?? (ctx.patrolPreview ? ctx.patrolPreviewOffsets.get(d.data.nodeId) : undefined)
          ?? [0, 0, 0]);
      const rot = ctx.walkMode
        ? ctx.walkAnimRotations?.get(d.data.nodeId)
        : ctx.actionPreviewRotations?.get(d.data.nodeId);
      const pivot = isNonZeroVec3(rot) ? (doc.nodes[d.data.nodeId]?.t ?? [0, 0, 0]) : [0, 0, 0];
      const tex = scene.glTextures.get(d.data.textureKey);
      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
      }
      gl.uniform3f(u.uNodeOffset, off[0], off[1], off[2]);
      gl.uniform3f(u.uNodePivot, pivot[0], pivot[1], pivot[2]);
      gl.uniformMatrix3fv(u.uNodeRot, false, isNonZeroVec3(rot) ? eulerRadToMat3(rot) : IDENTITY_MAT3);
      gl.uniform3f(u.uTint, isSel ? 1.28 : 1, isSel ? 1.16 : 1, 1);
      gl.uniform1f(u.uAlpha, d.data.alpha);
      gl.uniform1f(u.uEmissive, isSel ? Math.max(d.data.emissive, 0.28) : d.data.emissive);
      gl.uniform1f(u.uTexelUv, d.data.texelUv ? 1 : 0);
      gl.bindVertexArray(d.vao);
      gl.drawElements(gl.TRIANGLES, d.indexCount, gl.UNSIGNED_INT, 0);
      draws++;
    }
  };

  drawStaticList(opaqueStatic);
  drawDynList(opaqueDyn);

  if (!ctx.walkMode && ctx.actionPreviewGhosts && ctx.actionPreviewGhosts.size > 0) {
    gl.depthMask(false);
    for (const d of scene.dynamicBatches) {
      const ghost = ctx.actionPreviewGhosts.get(d.data.nodeId);
      if (!ghost || d.data.walkOnly) continue;
      if (hiddenIdx.has(d.data.blockIdx)) continue;
      const tex = scene.glTextures.get(d.data.textureKey);
      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
      }
      gl.uniform3f(u.uNodeOffset, ghost.offset[0], ghost.offset[1], ghost.offset[2]);
      gl.uniform3f(u.uNodePivot, ghost.pivot[0], ghost.pivot[1], ghost.pivot[2]);
      gl.uniformMatrix3fv(u.uNodeRot, false, isNonZeroVec3(ghost.rotationRad) ? eulerRadToMat3(ghost.rotationRad) : IDENTITY_MAT3);
      gl.uniform3f(u.uTint, 0.43, 0.78, 0.68);
      gl.uniform1f(u.uAlpha, 0.28);
      gl.uniform1f(u.uEmissive, 0.35);
      gl.uniform1f(u.uTexelUv, d.data.texelUv ? 1 : 0);
      gl.bindVertexArray(d.vao);
      gl.drawElements(gl.TRIANGLES, d.indexCount, gl.UNSIGNED_INT, 0);
      draws++;
    }
    gl.depthMask(true);
  }

  const drawBillboardPass = (pass: 'all' | 'solo' | 'ghost') => {
    if (scene.billboardGroups.length === 0) return;
    gl.disable(gl.CULL_FACE);
    gl.useProgram(ctx.bbProg);
    gl.uniformMatrix4fv(bLoc.uViewProj, false, vp);
    gl.uniform3f(bLoc.uCamRight, cam.right[0], cam.right[1], cam.right[2]);
    gl.uniform3f(bLoc.uSunDir, atmo.sunDir[0], atmo.sunDir[1], atmo.sunDir[2]);
    gl.uniform3f(bLoc.uLightPos, refPos[0] + torchFlicker.jitterX, refPos[1] + (ctx.walkMode ? 0.15 : 2.2) + torchFlicker.jitterY, refPos[2]);
    gl.uniform3f(bLoc.uFogColor, atmo.fogColor[0], atmo.fogColor[1], atmo.fogColor[2]);
    gl.uniform1f(bLoc.uFogDensity, readability.lightingMode === 'fullbright' ? 0 : atmo.fogDensity);
    gl.uniform3f(bLoc.uCamPos, cam.eye[0], cam.eye[1], cam.eye[2]);
    gl.uniform1f(bLoc.uSliceEnabled, !ctx.walkMode && readability.sliceEnabled ? 1 : 0);
    gl.uniform1f(bLoc.uSliceY, readability.sliceY);
    gl.uniform1f(bLoc.uSliceMinY, !ctx.walkMode && readability.isolateLevel ? readability.sliceMinY : -9999.0);
    gl.uniform1f(bLoc.uMinY, readability.minY);
    gl.uniform1f(bLoc.uHeightSpan, Math.max(2, readability.maxY - readability.minY));
    gl.uniform1f(bLoc.uSoloBlockIdx, soloIdx);
    gl.uniform1i(bLoc.uLightingMode, lModeInt);
    gl.uniform1f(bLoc.uTorchFlicker, torchFlicker.scale);
    gl.uniform1i(bLoc.uPointLightCount, ptLights.count);
    gl.uniform4fv(bLoc.uPointLightsPos, ptLights.posArr);
    gl.uniform4fv(bLoc.uPointLightsCol, ptLights.colArr);
    gl.uniform1f(bLoc.uFocusY, focusY);
    gl.uniform1f(bLoc.uOrbitFocus, orbitFocus);
    gl.uniform1f(bLoc.uZoneAmbMult, zoneAmbMult);
    gl.uniform1f(bLoc.uZoneSunMult, zoneSunMult);

    const patrol = ctx.patrolPreview ? ctx.patrolPreviewOffsets : undefined;
    // Sprites take the same offsets as dynamic meshes: the action preview wins over the patrol preview.
    const offsets = ctx.walkMode
      ? ctx.walkAnimOffsets
      : ctx.actionPreviewOffsets?.size
        ? new Map([...(patrol ?? []), ...ctx.actionPreviewOffsets])
        : patrol;
    const hiddenIds = ctx.walkMode ? ctx.hiddenEncounterIds : undefined;
    const isDyn = Boolean((offsets && offsets.size > 0) || (hiddenIds && hiddenIds.size > 0) || hiddenIdx.size > 0 || pass !== 'all');
    for (const g of scene.billboardGroups) {
      if (g.data.editorOnly && ctx.walkMode) continue;
      if (g.data.isEditorMarker && !readability.overlayFilters.classic199) continue;
      let count = g.instanceCount;
      if (isDyn || g.wasDynamic) {
        const instArr = packBillboardInstances(g.data, scene.loadedSpriteSizes, {
          offsets,
          hiddenIds,
          hiddenBlockIdxs: hiddenIdx,
          soloBlockIdx: pass === 'all' ? undefined : soloIdx,
          soloPass: pass === 'all' ? undefined : pass,
        });
        count = instArr.length / 11;
        gl.bindBuffer(gl.ARRAY_BUFFER, g.instanceVbo);
        gl.bufferData(gl.ARRAY_BUFFER, instArr, gl.DYNAMIC_DRAW);
        g.wasDynamic = isDyn;
      }
      if (count <= 0) continue;
      const tex = scene.glTextures.get(g.data.textureKey);
      if (tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
      }
      gl.bindVertexArray(g.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, count);
      draws++;
    }
  };

  drawBillboardPass(soloIdx >= 0 ? 'solo' : 'all');

  gl.useProgram(ctx.meshProg);
  setMeshCulling();
  gl.depthMask(false);
  drawStaticList(transStatic);
  drawDynList(transDyn);
  if (soloIdx >= 0) drawBillboardPass('ghost');
  gl.depthMask(true);

  if (!ctx.walkMode && ctx.blueprintGhost) {
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    const drawn = drawBlueprintGhostMesh(
      gl,
      u,
      ctx.blueprintCache,
      ctx.assets,
      ctx.blueprintGhost,
      (arch, rec) => scene.ensureGlTexture(arch, rec, doc.assetMode),
      doc.assetMode,
    );
    if (drawn) draws++;
  }
  gl.bindVertexArray(null);

  const clip = buildOverlayClip(ctx);
  const occlusion: OverlayOcclusion = readability.overlayOcclusion ?? 'xray';
  const timeSec = ctx.overlayTimeSec ?? 0;
  const overlayStats: OverlayStats = { lineCount: 0, ribbonCount: 0, triCount: 0, arrowCount: 0, hasAnimation: false, occlusion, timeSec };
  const bpVerts: number[] = [];
  if (!ctx.walkMode && (ctx.blueprintGhost || ctx.openSockets.length > 0)) {
    appendBlueprintOverlayLines(bpVerts, ctx.blueprintGhost, ctx.openSockets, ctx.activeSocketId, readability.markerPalette);
  }
  const overlayOpts = {
    target: ctx.target,
    clip,
    playabilityOverlay: readability.playabilityOverlay,
    overlayFilters: readability.overlayFilters,
    markerPalette: readability.markerPalette,
    highContrast: readability.highContrast,
    subSelect: ctx.subSelect,
    selectedFaceIndex: ctx.selectedFaceIndex,
    pickedFaceTri: ctx.pickedFaceTri,
    tool: ctx.tool,
    ghostPreview: ctx.ghostPreview,
    walkMode: ctx.walkMode,
    selectedNodeId: ctx.selectedNodeId,
    hoveredNodeId: ctx.hoveredNodeId,
    recentAgentNodeIds: ctx.recentAgentNodeIds,
    slotInfo: scene.overworldSlotInfo,
    editableBounds: scene.editableBoundsInfo,
    stageEnv: ctx.stageEnv,
    sculptBrush: ctx.sculptBrush,
    sculptHoverPos: ctx.sculptHoverPos,
    sampleLandHeight: ctx.sampleLandHeight,
  };
  const selectedNodeBounds = !ctx.walkMode && ctx.selectedNodeId ? (scene.spatialWorld?.nodeBounds(ctx.selectedNodeId) ?? null) : null;
  const gizmoOpts = { ...overlayOpts, selectedNodeIds: ctx.selectedNodeIds, selectedNodeBounds, extraLineVerts: bpVerts };
  // The recessive world grid stays on 1px gl.LINES; everything else uses the screen-width gizmo pass when present.
  let lineVerts: Float32Array;
  if (ctx.gizmoPass) {
    const grid: number[] = [];
    if (!ctx.walkMode && readability.overlayFilters.grid) appendWorldGridLines(grid, ctx.target, worldGridY(clip.sliceY));
    lineVerts = new Float32Array(grid);
  } else {
    lineVerts = collectOverlayLineVerts(doc, gizmoOpts);
  }
  if (lineVerts.length > 0) {
    gl.useProgram(ctx.lineProg);
    gl.uniformMatrix4fv(ctx.lineVpLoc, false, vp);
    gl.bindVertexArray(ctx.lineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, ctx.lineVbo);
    gl.bufferData(gl.ARRAY_BUFFER, lineVerts, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.drawArrays(gl.LINES, 0, lineVerts.length / 7);
    gl.bindVertexArray(null);
    draws++;
  }
  if (ctx.gizmoPass) {
    const giz = buildOverlayGizmoScene(doc, gizmoOpts);
    const res = ctx.gizmoPass.draw(giz, {
      vp,
      eye: cam.eye,
      right: cam.right,
      up: cam.up,
      forward: cam.forward,
      viewport: [ctx.width, ctx.height],
      focal: (ctx.height * 0.5) / Math.tan(fovRad * 0.5),
      timeSec,
      occlusion,
    });
    draws += res.drawCalls;
    overlayStats.lineCount = giz.lines.length;
    overlayStats.ribbonCount = giz.ribbons.length;
    overlayStats.triCount = giz.tris.length;
    overlayStats.arrowCount = res.arrows;
    overlayStats.hasAnimation = giz.hasAnimation;
  }

  const isOccluded = !ctx.walkMode && scene.spatialWorld
    ? createOcclusionTester(cam.eye, scene.spatialWorld, {
        sliceEnabled: readability.sliceEnabled,
        sliceY: readability.sliceY,
        sliceMinY: readability.sliceMinY,
        isolateLevel: readability.isolateLevel,
        cullBackfaces: readability.cutaway,
        soloParentBlockId: ctx.soloParentBlockId,
        hiddenParentBlockIds: ctx.hiddenBlockIds,
      })
    : undefined;
  const { gizmoHits, waypointHits } = drawViewportOverlayHud(ctx.overlayCtx, doc, ctx.compile, vp, ctx.width, ctx.height, ctx.overlayCtx.canvas.width / Math.max(1, ctx.width), {
    playabilityOverlay: readability.playabilityOverlay,
    overlayFilters: readability.overlayFilters,
    tool: ctx.tool,
    ghostPreview: ctx.ghostPreview,
    walkMode: ctx.walkMode,
    selectedNodeId: ctx.selectedNodeId,
    hoveredAxis: ctx.hoveredAxis,
    draggingAxis: ctx.draggingAxis,
    hoveredWaypoint: ctx.hoveredWaypoint,
    draggingWaypoint: ctx.draggingWaypoint,
    slotInfo: scene.overworldSlotInfo,
    editableBounds: scene.editableBoundsInfo,
    stageEnv: ctx.stageEnv,
    occludedRects: ctx.occludedRects,
    clip,
    fovYRad: fovRad,
    hoveredNodeId: ctx.hoveredNodeId,
    occlusion,
    isOccluded,
    markerStyle: readability.markerStyle,
    markerPalette: readability.markerPalette,
    highContrast: readability.highContrast,
    alwaysShowAxisLabels: readability.alwaysShowAxisLabels,
    cameraEye: cam.eye,
  });
  const socketHits = !ctx.walkMode && (ctx.openSockets.length > 0 || ctx.blueprintGhost)
    ? drawBlueprintSocketsHud(ctx.overlayCtx, vp, ctx.width, ctx.height, ctx.openSockets, ctx.activeSocketId, ctx.blueprintGhost, readability.markerPalette, readability.highContrast)
    : [];

  return { drawCalls: draws, gizmoHits, socketHits, waypointHits, overlayStats };
}
