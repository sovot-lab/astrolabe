import {
  listAllNodes,
  STAGE_KIND_RULES,
  type AstrolabeDocument,
  type AuthoringStageKind,
  type DocNode,
  type StageEnvironment,
  type Vec3,
} from '@astrolabe/core';
import { sampleWaypointPatrol } from '@astrolabe/simulation';
import { parentBlockOf, SpatialWorld, type FloorLevelBookmark, type WorldOpenSocket } from '@astrolabe/spatial';
import type { CompileResult } from '@astrolabe/targets';
import type { AssetSource } from './assetSource.ts';
import { ActionPreviewController, collectActionPreviewTransforms, type ActionPreviewTransforms } from './render/actionPreview.ts';
import { resolveHiddenBlockIds } from './render/borderBlocks.ts';
import type { BlueprintGhostState, SocketHitPoint } from './render/blueprintGhost.ts';
import { renderViewportFrame } from './render/frameGraph.ts';
import { EMPTY_OVERLAY_STATS, OverlayAnimLoop, type OverlayStats } from './render/overlayAnimLoop.ts';
import {
  computeStageFarPlane,
  DEFAULT_OVERLAY_FILTERS,
  lookAtLH,
  mulMat4,
  perspectiveLH,
  type GizmoHitPoint,
  type OverlayFilters,
} from './render/overlayHud.ts';
import { projectPoint, type ScreenRect } from './render/hudPrimitives.ts';
import { createDefaultReadability, type ReadabilityState } from './render/readability.ts';
import type { SceneGpuCache } from './render/sceneCache.ts';
import type { LightingMode } from './render/shaders.ts';
import { createViewportGl, disposeViewportGl, rendererName, setContextNotice, showWebGL2Required, watchContextLoss, type ViewportGl } from './render/viewportGl.ts';
import { clearAreaCentreOffset, computeFramingBounds, fitOrbitDistance, hudMarginsFromRects } from './render/viewFraming.ts';
import { DEFAULT_SNAP_STEP_M } from './render/worldGrid.ts';
import { VIEW_FOV_DEG, WALK_FOV_DEG, type CameraState, type SculptBrushState, type SubSelectMode, type ToolMode, type ViewportCallbacks, type WaypointHitPoint, type WaypointRef } from './viewport/types.ts';
import { DEFAULT_CAMERA_PITCH, DEFAULT_CAMERA_YAW, MIN_ORBIT_DIST_M, OrbitCameraRig, TAU_RESET, type OrbitArrowKey, type OrbitCameraMods } from './viewport/orbitCameraRig.ts';
import { bindViewportInput, computeOrbitEye, computeScreenRay, type DragState } from './viewport/inputController.ts';
import { WalkPlaytestRuntime } from './walkPlaytest.ts';

export type { LightingMode } from './render/shaders.ts';
export type { OverlayFilters } from './render/overlayHud.ts';

export type { ReadabilityState } from './render/readability.ts';

export interface ViewportDiagnostics {
  isWebGL2: boolean;
  glRenderer: string;
  drawCalls: number;
  meshCount: number;
}

export interface PickHit {
  nodeId: string;
  faceIndex: number;
  distance: number;
  point: Vec3;
}

export class WebGL2DungeonViewport {
  readonly canvas: HTMLCanvasElement;
  private readonly overlay: HTMLCanvasElement;
  private readonly overlayCtx: CanvasRenderingContext2D;
  private readonly assets: AssetSource;
  readonly cb: ViewportCallbacks;
  private res: ViewportGl | null = null;
  private scene: SceneGpuCache | null = null;
  private contextLost = false;
  private unwatchContext: (() => void) | null = null;
  readonly overlayAnim = new OverlayAnimLoop({ render: () => this.lastDoc && this.render(this.lastDoc, this.lastCompile) });
  overlayStats: OverlayStats = EMPTY_OVERLAY_STATS;
  stageKind: AuthoringStageKind = 'dungeon';
  stageId = '';
  stageEnv: StageEnvironment | null = null;

  private glRendererName = 'Software 2D Fallback';
  private lastDrawCalls = 0;
  private pickedFaceTri: [Vec3, Vec3, Vec3] | null = null;
  readonly walkRuntime = new WalkPlaytestRuntime();
  readonly actionPreview = new ActionPreviewController();
  readonly cameraRig = new OrbitCameraRig();
  private lastPreviewTransforms: ActionPreviewTransforms | null = null;
  private walkRafId: number | null = null;
  private lastWalkTickMs = 0;
  hoveredAxis: 'x' | 'y' | 'z' | null = null;
  hoveredWaypoint: WaypointRef | null = null;
  hoveredNodeId: string | null = null;
  sculptBrush: SculptBrushState | null = null;
  sculptHoverPos: Vec3 | null = null;
  sampleLandHeight?: (worldX: number, worldZ: number) => number | null;
  private blobProvider: ((hash: string) => Uint8Array | undefined) | null = null;
  ghostPreview: { pos: Vec3; label: string } | null = null;
  blueprintGhost: BlueprintGhostState | null = null;
  openSockets: WorldOpenSocket[] = [];
  activeSocketId: string | null = null;
  socketHits: SocketHitPoint[] = [];

  camera: CameraState = {
    yaw: -0.78,
    pitch: 0.48,
    dist: 26.5,
    target: [25.6, 1.2, 12.8],
    walkPos: [15.5, 1.65, 12.8],
    walkYaw: 0.0,
    walkPitch: -0.04,
  };

  farClipM = 450;
  maxOrbitDistM = 160;
  readability: ReadabilityState = createDefaultReadability();
  private framedDocKey = '';

  tool: ToolMode = 'select';
  subSelect: SubSelectMode = 'whole';
  selectedNodeId: string | null = null;
  selectedNodeIds = new Set<string>();
  recentAgentNodeIds = new Set<string>();
  patrolPreview = false;
  private patrolPreviewTimeSec = 0;
  private patrolPreviewOffsets = new Map<string, Vec3>();
  private previewRafId: number | null = null;
  selectedFaceIndex = 0;
  walkMode = false;
  snapStepM = DEFAULT_SNAP_STEP_M;
  snapAngleDeg = 15;

  gizmoHits: GizmoHitPoint[] = [];
  waypointHits: WaypointHitPoint[] = [];
  dragging: DragState = null;
  movedOnDrag = false;
  lastDoc: AstrolabeDocument | null = null;
  lastCompile: CompileResult | null = null;

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, assets: AssetSource, callbacks: ViewportCallbacks) {
    this.canvas = canvas;
    this.overlay = overlay;
    const octx = overlay.getContext('2d');
    if (!octx) throw new Error('Overlay 2D context unavailable');
    this.overlayCtx = octx;
    this.assets = assets;
    this.cb = callbacks;

    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true });
    if (gl) {
      this.glRendererName = rendererName(gl);
      this.adoptGl(this.createGl(gl));
      this.unwatchContext = watchContextLoss(canvas, () => this.onContextLost(), () => this.onContextRestored(gl));
      bindViewportInput(this);
    } else {
      showWebGL2Required(canvas);
    }
  }

  private createGl(gl: WebGL2RenderingContext): ViewportGl {
    return createViewportGl(gl, this.assets, () => {
      if (this.lastDoc) this.render(this.lastDoc, this.lastCompile);
    });
  }

  private adoptGl(res: ViewportGl): void {
    this.res = res;
    this.scene = res.scene;
    this.scene.setBlobProvider(this.blobProvider);
  }

  private onContextLost(): void {
    this.contextLost = true;
    // The dead handles are dropped now; the pick world stays for input until the rebuild.
    this.scene?.dispose();
    this.overlayAnim.sync({ walkMode: this.walkMode, patrolPreview: this.patrolPreview, hasAnimation: false });
    this.overlayCtx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    setContextNotice(this.canvas, 'Graphics context lost. Astrolabe is restoring the 3D view. Your project is unchanged.');
  }

  private onContextRestored(gl: WebGL2RenderingContext): void {
    try {
      this.adoptGl(this.createGl(gl));
    } catch (err) {
      console.error('Could not rebuild the 3D view after a graphics context loss.', err);
      setContextNotice(this.canvas, 'The 3D view could not be restored. Save your project and restart Astrolabe.');
      return;
    }
    this.contextLost = false;
    setContextNotice(this.canvas, null);
    if (this.lastDoc) this.render(this.lastDoc, this.lastCompile);
  }

  get reducedMotion(): boolean { return Boolean(this.readability.reducedMotion); }
  get spatialWorld(): SpatialWorld { return this.scene ? this.scene.spatialWorld : new SpatialWorld(); }

  get diagnostics(): ViewportDiagnostics {
    return {
      isWebGL2: this.res !== null,
      glRenderer: this.glRendererName,
      drawCalls: this.lastDrawCalls,
      meshCount: this.scene?.lastMeshCount ?? 0,
    };
  }

  invalidateScene(): void {
    this.scene?.invalidate();
  }

  setBlobProvider(fn: ((hash: string) => Uint8Array | undefined) | null): void {
    this.blobProvider = fn;
    this.scene?.setBlobProvider(fn);
  }

  getEditableBoundsInfo() {
    return this.scene?.editableBoundsInfo ?? null;
  }

  getFloorBookmarks(doc: AstrolabeDocument): FloorLevelBookmark[] {
    return this.scene ? this.scene.getFloorBookmarks(doc) : [];
  }

  dispose(): void {
    this.stopWalkLoop();
    this.cameraRig.dispose();
    this.overlayAnim.dispose();
    this.unwatchContext?.();
    if (this.res) disposeViewportGl(this.res);
  }

  enterWalkMode(doc: AstrolabeDocument, compile: CompileResult | null, preferStartingSpawn = true): void {
    this.stopWalkLoop();
    this.actionPreview.clear();
    const eyeInfo = computeOrbitEye(this.camera, false);
    this.ensureSceneCurrent(doc, compile);
    this.walkRuntime.reset();
    this.walkRuntime.dropFromOrbitEye(
      eyeInfo.eye,
      this.camera.yaw,
      -this.camera.pitch,
      this.spatialWorld,
      doc,
      this.camera.target,
      { sliceEnabled: this.readability.sliceEnabled, sliceY: this.readability.sliceY },
      this.camera,
      preferStartingSpawn,
    );
    this.walkMode = true;
    this.tool = 'walk';
    this.pickedFaceTri = null;
    this.startWalkLoop();
  }

  exitWalkMode(): void {
    this.stopWalkLoop();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.walkRuntime.reset();
    this.walkMode = false;
    this.tool = 'select';
    if (this.lastDoc) this.render(this.lastDoc, this.lastCompile);
  }

  private startWalkLoop(): void {
    this.lastWalkTickMs = performance.now();
    const tick = (now: number) => {
      if (!this.walkMode) {
        this.walkRafId = null;
        return;
      }
      const dt = (now - this.lastWalkTickMs) / 1000;
      this.lastWalkTickMs = now;
      if (this.lastDoc && !this.contextLost) {
        this.walkRuntime.step(dt, this.spatialWorld, this.lastDoc, this.camera);
        this.render(this.lastDoc, this.lastCompile);
        this.cb.onWalkHudChange?.();
      }
      this.walkRafId = requestAnimationFrame(tick);
    };
    this.walkRafId = requestAnimationFrame(tick);
  }

  private stopWalkLoop(): void {
    if (this.walkRafId !== null) {
      cancelAnimationFrame(this.walkRafId);
      this.walkRafId = null;
    }
  }

  /**
   * Fits the orbit camera to the visible mesh vertices (hidden border caps excluded) inside the area
   * left clear by docked HUD panels. A user-set slice survives re-framing the same document; loading a
   * different document or stage, or `resetSlice`, restores the default slice height.
   */
  frameDocument(doc: AstrolabeDocument, opts?: { resetSlice?: boolean }): void {
    const hidden = resolveHiddenBlockIds(doc, this.readability.showBorders);
    if (this.res) this.ensureSceneCurrent(doc, this.lastCompile);
    const b = computeFramingBounds(doc, this.scene ? this.scene.spatialWorld : null, hidden);
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 676;
    const margins = hudMarginsFromRects(this.collectHudOccludedRects(), w, h);
    const fov = (VIEW_FOV_DEG * Math.PI) / 180;
    const span = Math.max(18, b.max[0] - b.min[0], b.max[2] - b.min[2]);
    const fit = Math.max(12, fitOrbitDistance(b, fov, w, h, this.camera.pitch, margins));
    const exterior = this.stageKind === 'classic_exterior' || this.stageKind === 'outdoor_parcel';
    this.farClipM = Math.max(computeStageFarPlane(span), Math.ceil(fit * 2 + span));
    this.maxOrbitDistM = Math.min(3200, Math.max(exterior ? 320 : 220, span * 2.2, fit * 1.6));
    this.camera.dist = Math.min(this.maxOrbitDistM, fit);
    this.cameraRig?.recordFramedDefault(this.camera.dist);
    const center: Vec3 = [(b.min[0] + b.max[0]) * 0.5, (b.min[1] + b.max[1]) * 0.5, (b.min[2] + b.max[2]) * 0.5];
    this.camera.target = center;
    const { right, up } = computeOrbitEye(this.camera, false);
    const off = clearAreaCentreOffset(margins);
    const wpp = (2 * this.camera.dist * Math.tan(fov / 2)) / Math.max(1, h);
    this.camera.target = [
      center[0] - right[0] * off.dx * wpp + up[0] * off.dy * wpp,
      center[1] - right[1] * off.dx * wpp + up[1] * off.dy * wpp,
      center[2] - right[2] * off.dx * wpp + up[2] * off.dy * wpp,
    ];
    this.cameraRig?.syncFromCamera(this.camera);
    this.camera.walkPos = [b.min[0] + 3, b.min[1] + 1.65, center[2]];
    const r = this.readability;
    r.minY = Math.floor(b.min[1] - 1);
    r.maxY = Math.ceil(b.max[1] + 1);
    const docKey = `${doc.id}:${this.stageId}`;
    const newDoc = docKey !== this.framedDocKey;
    this.framedDocKey = docKey;
    if (newDoc || opts?.resetSlice || !r.sliceEnabled) {
      r.sliceY = Number(((r.minY + r.maxY) * 0.6).toFixed(1));
    } else {
      r.sliceY = Math.max(r.minY, Math.min(r.maxY, r.sliceY));
    }
  }

  setCameraView(yaw: number, pitch: number): void {
    this.camera.yaw = yaw; this.camera.pitch = pitch;
    this.cameraRig.syncFromCamera(this.camera);
    if (this.lastDoc) this.render(this.lastDoc, this.lastCompile);
  }

  resetCameraView(): void {
    if (!this.lastDoc) return;
    this.camera.yaw = DEFAULT_CAMERA_YAW; this.camera.pitch = DEFAULT_CAMERA_PITCH;
    this.frameDocument(this.lastDoc); this.render(this.lastDoc, this.lastCompile);
  }

  resetCameraZoom(): void {
    const next = this.cameraRig.getGoalClone(this.camera);
    next.dist = Math.max(MIN_ORBIT_DIST_M, Math.min(this.maxOrbitDistM, this.cameraRig.defaultFramedDist));
    this.cameraRig.setGoal(next, this.camera, this.reducedMotion, () => { if (this.lastDoc) this.render(this.lastDoc, this.lastCompile); }, TAU_RESET);
  }

  setOrbitCameraArrow(key: OrbitArrowKey, pressed: boolean, mods: OrbitCameraMods): void {
    this.cameraRig.setArrowKeyState(key, pressed, mods, this.camera, this.maxOrbitDistM, this.reducedMotion, () => { if (this.lastDoc) this.render(this.lastDoc, this.lastCompile); });
  }

  clearOrbitCameraArrows(): void { this.cameraRig.clearArrowKeys(); }

  raycastCameraFocusPoint(px: number, py: number): Vec3 | null {
    const { eye, dir } = computeScreenRay(this.camera, false, px, py, this.canvas.clientWidth || 1280, this.canvas.clientHeight || 676);
    return this.spatialWorld.raycast(eye, dir, { ...this.clipRaycastOpts(), includeShell: true, includeBillboards: true })?.point ?? null;
  }

  setPatrolPreview(enabled: boolean): void {
    this.patrolPreview = enabled;
    if (!enabled) {
      if (this.previewRafId !== null) {
        cancelAnimationFrame(this.previewRafId);
        this.previewRafId = null;
      }
      this.patrolPreviewOffsets.clear();
      this.patrolPreviewTimeSec = 0;
      if (this.lastDoc) this.render(this.lastDoc, this.lastCompile);
      return;
    }
    let lastMs = performance.now();
    const stepPreview = (now: number) => {
      if (!this.patrolPreview || this.walkMode) {
        this.previewRafId = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastMs) / 1000));
      lastMs = now;
      this.patrolPreviewTimeSec += dt;
      this.patrolPreviewOffsets.clear();
      if (this.lastDoc) {
        for (const n of listAllNodes(this.lastDoc)) {
          const enc = n.components.find((c) => c.kind === 'encounter');
          const flat = n.components.find((c) => c.kind === 'flat');
          const pathId = enc?.kind === 'encounter' ? enc.patrolPathId : flat?.kind === 'flat' ? flat.npcProfile?.routeNodeId : undefined;
          if (!pathId) continue;
          const wpNode = this.lastDoc.nodes[pathId];
          const wp = wpNode?.components.find((c) => c.kind === 'waypointPath');
          if (!wp || wp.kind !== 'waypointPath' || wp.points.length < 2) continue;
          const pt = sampleWaypointPatrol(wp, this.patrolPreviewTimeSec);
          this.patrolPreviewOffsets.set(n.id, [pt[0] - n.t[0], pt[1] - n.t[1], pt[2] - n.t[2]]);
        }
        this.render(this.lastDoc, this.lastCompile);
      }
      this.previewRafId = requestAnimationFrame(stepPreview);
    };
    this.previewRafId = requestAnimationFrame(stepPreview);
  }

  focusOnNode(node: DocNode): void {
    this.camera.target = [node.t[0], node.t[1] + 0.8, node.t[2]];
    this.camera.dist = Math.min(24, Math.max(10, this.camera.dist));
    this.cameraRig.syncFromCamera(this.camera);
  }

  walkStep(forwardDist: number, strafeDist: number): void {
    if (!this.res) return;
    if (this.lastDoc) {
      this.walkRuntime.tryStep(forwardDist, strafeDist, this.spatialWorld, this.lastDoc, this.camera);
      this.cb.onWalkHudChange?.();
      this.render(this.lastDoc, this.lastCompile);
    }
  }

  /** Raycast filters that mirror the shader clip: slice band, isolated level, and solo block. */
  private clipRaycastOpts() {
    const doc = this.lastDoc;
    const selNode = doc && this.selectedNodeId ? doc.nodes[this.selectedNodeId] : undefined;
    return {
      sliceEnabled: !this.walkMode && this.readability.sliceEnabled,
      sliceY: this.readability.sliceY,
      sliceMinY: this.readability.sliceMinY,
      isolateLevel: this.readability.isolateLevel,
      walkMode: this.walkMode,
      cullBackfaces: !this.walkMode && this.readability.cutaway,
      soloParentBlockId:
        !this.walkMode && this.readability.soloBlock && doc && selNode ? parentBlockOf(doc, selNode) : null,
      hiddenParentBlockIds: doc ? resolveHiddenBlockIds(doc, this.readability.showBorders, this.walkMode) : undefined,
    };
  }

  raycastPlacementPoint(px: number, py: number): Vec3 | null {
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 676;
    const { eye, dir } = computeScreenRay(this.camera, this.walkMode, px, py, w, h);
    const hit = this.spatialWorld.raycast(eye, dir, {
      ...this.clipRaycastOpts(),
      includeShell: true,
      includeBillboards: false,
      excludeEditorOnly: true,
    });
    if (hit) {
      const step = this.snapStepM > 0 ? this.snapStepM : 0.05;
      return [
        Number((Math.round(hit.point[0] / step) * step).toFixed(2)),
        Number((Math.round(hit.point[1] / step) * step).toFixed(2)),
        Number((Math.round(hit.point[2] / step) * step).toFixed(2)),
      ];
    }
    const planeY = this.readability.sliceEnabled ? this.readability.sliceY : 0;
    if (Math.abs(dir[1]) > 1e-4) {
      const tPlane = (planeY - eye[1]) / dir[1];
      if (tPlane > 0 && tPlane < Math.max(180, this.farClipM)) {
        const step = this.snapStepM > 0 ? this.snapStepM : 0.25;
        return [
          Number((Math.round((eye[0] + dir[0] * tPlane) / step) * step).toFixed(2)),
          planeY,
          Number((Math.round((eye[2] + dir[2] * tPlane) / step) * step).toFixed(2)),
        ];
      }
    }
    return null;
  }

  /** Side-effect-free pick for hover feedback; honors the same clip as selection picking. */
  hoverNodeAt(px: number, py: number): string | null {
    if (!this.lastDoc || this.walkMode) return null;
    const { eye, dir } = computeScreenRay(this.camera, false, px, py, this.canvas.clientWidth || 1280, this.canvas.clientHeight || 676);
    return this.spatialWorld.raycast(eye, dir, { ...this.clipRaycastOpts(), includeShell: false, includeBillboards: true })?.nodeId ?? null;
  }

  pickAtScreen(px: number, py: number): PickHit | null {
    if (!this.lastDoc) return null;
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 676;
    const { eye, dir } = computeScreenRay(this.camera, this.walkMode, px, py, w, h);
    this.pickedFaceTri = null;

    const hit = this.spatialWorld.raycast(eye, dir, {
      ...this.clipRaycastOpts(),
      includeShell: false,
      includeBillboards: true,
    });
    if (!hit) return null;
    this.pickedFaceTri = hit.tri;
    return { nodeId: hit.nodeId, faceIndex: hit.faceIndex, distance: hit.distance, point: hit.point };
  }

  pickAt(px: number, py: number, additive = false): void {
    const hit = this.pickAtScreen(px, py);
    if (hit) {
      this.selectedNodeId = hit.nodeId;
      this.selectedFaceIndex = hit.faceIndex;
      if (additive) {
        if (this.selectedNodeIds.has(hit.nodeId)) this.selectedNodeIds.delete(hit.nodeId);
        else this.selectedNodeIds.add(hit.nodeId);
      } else {
        this.selectedNodeIds = new Set([hit.nodeId]);
      }
      this.cb.onSelect(hit.nodeId, hit.faceIndex, additive);
    } else if (!additive) {
      this.selectedNodeId = null;
      this.selectedNodeIds.clear();
      this.pickedFaceTri = null;
      this.cb.onSelect(null, 0, false);
    }
  }

  /**
   * Applies a stage's environment. Entering a different stage resets cutaway, surroundings, and the
   * orbit limit to that stage kind's defaults; live edits to the current stage keep the user's choices.
   */
  applyStageEnvironment(kind: AuthoringStageKind, env: StageEnvironment, stageId = ''): void {
    const rule = STAGE_KIND_RULES[kind];
    const enteringStage = kind !== this.stageKind || stageId !== this.stageId || this.stageEnv === null;
    this.stageKind = kind;
    this.stageId = stageId;
    this.stageEnv = env;
    if (enteringStage) {
      this.actionPreview.clear();
      const exterior = kind === 'classic_exterior' || kind === 'outdoor_parcel';
      this.readability.cutaway = rule.defaultCutaway;
      this.readability.overworldSurroundings = exterior;
      this.maxOrbitDistM = exterior ? 320 : 220;
    }
    this.farClipM = Math.max(rule.defaultFarClipM, kind === 'dungeon' && enteringStage ? 640 : this.farClipM);
    this.scene?.invalidate();
  }

  private ensureSceneCurrent(doc: AstrolabeDocument, compile: CompileResult | null): void {
    const preview = this.walkMode ? null : collectActionPreviewTransforms(doc, this.actionPreview.entries(), this.selectedNodeId);
    this.lastPreviewTransforms = preview;
    if (this.contextLost) return;
    this.scene?.ensureSceneCurrent(
      this.walkMode ? this.walkRuntime.sim.revealSpawned(doc) : doc,
      compile,
      this.selectedNodeIds,
      this.walkRuntime.nodeAnimOffsets,
      this.patrolPreviewOffsets,
      this.stageId,
      this.stageEnv,
      this.stageKind,
      this.readability.overworldSurroundings,
      this.blobProvider ?? undefined,
      // Rotating doors and levers have no offset, so Walk Mode names them here to leave the static chunks.
      preview?.dynamicNodeIds ?? new Set(this.walkRuntime.nodeAnimRotations.keys()),
    );
  }

  private collectHudOccludedRects(): ScreenRect[] {
    const parent = this.canvas.parentElement;
    if (!parent) return [];
    const cRect = this.canvas.getBoundingClientRect();
    const out: ScreenRect[] = [];
    const selectors =
      '#lens-card, #library-drawer, #inspector-drawer, #agent-panel, #breadcrumb-bar, #view-cube-widget, #minimap-widget, #bottom-hud-stack, #arena2-onboarding-banner';
    for (const node of parent.querySelectorAll<HTMLElement>(selectors)) {
      if (node.hidden) continue;
      const r = node.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      out.push({ x: r.left - cRect.left, y: r.top - cRect.top, w: r.width, h: r.height });
    }
    return out;
  }

  render(doc: AstrolabeDocument, compile: CompileResult | null): void {
    this.lastDoc = doc;
    this.lastCompile = compile;
    this.cb.onFrame?.();
    const res = this.res;
    if (!res || this.contextLost) return;

    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 676;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    if (this.overlay.width !== Math.round(w * dpr) || this.overlay.height !== Math.round(h * dpr)) {
      this.overlay.width = Math.round(w * dpr);
      this.overlay.height = Math.round(h * dpr);
    }

    this.ensureSceneCurrent(doc, compile);
    res.gl.viewport(0, 0, this.canvas.width, this.canvas.height);

    const selNode = this.selectedNodeId ? doc.nodes[this.selectedNodeId] : undefined;
    const soloParentBlockId = !this.walkMode && this.readability.soloBlock && selNode ? parentBlockOf(doc, selNode) : null;
    const hiddenBlockIds = resolveHiddenBlockIds(doc, this.readability.showBorders, this.walkMode);

    const out = renderViewportFrame({
      ...res,
      overlayCtx: this.overlayCtx,
      assets: this.assets,
      stageKind: this.stageKind,
      stageEnv: this.stageEnv,
      doc,
      compile,
      width: w,
      height: h,
      farClipM: this.farClipM,
      cam: computeOrbitEye(this.camera, this.walkMode),
      target: this.camera.target,
      walkPos: this.camera.walkPos,
      walkMode: this.walkMode,
      tool: this.tool,
      subSelect: this.subSelect,
      selectedNodeId: this.selectedNodeId,
      selectedNodeIds: this.selectedNodeIds,
      recentAgentNodeIds: this.recentAgentNodeIds,
      hoveredAxis: this.hoveredAxis,
      hoveredNodeId: this.hoveredNodeId,
      draggingAxis: this.dragging?.kind === 'gizmo' ? this.dragging.axis : null,
      hoveredWaypoint: this.hoveredWaypoint,
      draggingWaypoint: this.dragging?.kind === 'waypoint' ? { nodeId: this.dragging.nodeId, pointIndex: this.dragging.pointIndex } : null,
      selectedFaceIndex: this.selectedFaceIndex,
      pickedFaceTri: this.pickedFaceTri,
      ghostPreview: this.ghostPreview,
      blueprintGhost: this.blueprintGhost,
      openSockets: this.openSockets,
      activeSocketId: this.activeSocketId,
      patrolPreview: this.patrolPreview,
      walkAnimOffsets: this.walkRuntime.nodeAnimOffsets,
      walkAnimRotations: this.walkRuntime.nodeAnimRotations,
      actionPreviewOffsets: this.lastPreviewTransforms?.offsets,
      actionPreviewRotations: this.lastPreviewTransforms?.rotations,
      actionPreviewGhosts: this.lastPreviewTransforms?.ghosts,
      patrolPreviewOffsets: this.patrolPreviewOffsets,
      hiddenEncounterIds: this.walkMode ? this.walkRuntime.sim.inactiveEncounters(doc) : undefined,
      readability: this.readability,
      soloParentBlockId,
      hiddenBlockIds,
      occludedRects: this.collectHudOccludedRects(),
      overlayTimeSec: this.readability.reducedMotion ? (this.overlayAnim.timeSecOverride ?? 0) : this.overlayAnim.timeSec(),
      torchTimeSec: this.walkMode ? this.walkRuntime.sim.elapsedSec : 0,
      sculptBrush: this.sculptBrush,
      sculptHoverPos: this.sculptHoverPos,
      sampleLandHeight: this.sampleLandHeight ?? this.cb.sampleLandHeight,
    });
    this.lastDrawCalls = out.drawCalls;
    this.gizmoHits = out.gizmoHits;
    this.waypointHits = out.waypointHits;
    this.socketHits = out.socketHits;
    this.overlayStats = out.overlayStats;
    this.overlayAnim.sync({ walkMode: this.walkMode, patrolPreview: this.patrolPreview, hasAnimation: out.overlayStats.hasAnimation, reducedMotion: Boolean(this.readability.reducedMotion) });
  }

  projectWorldToPage(pos: Vec3): { x: number; y: number; visible: boolean } {
    const w = this.canvas.clientWidth || 1280;
    const h = this.canvas.clientHeight || 676;
    const cam = computeOrbitEye(this.camera, this.walkMode);
    const proj = perspectiveLH(((this.walkMode ? WALK_FOV_DEG : VIEW_FOV_DEG) * Math.PI) / 180, w / Math.max(1, h), 0.25, this.farClipM);
    const view = lookAtLH(cam.eye, cam.right, cam.up, cam.forward);
    const vp = mulMat4(proj, view);
    const p = projectPoint(pos, vp, w, h);
    if (!p) return { x: -1, y: -1, visible: false };
    const rect = this.canvas.getBoundingClientRect();
    const x = Number((rect.left + p[0]).toFixed(1));
    const y = Number((rect.top + p[1]).toFixed(1));
    return { x, y, visible: p[0] >= 0 && p[0] <= w && p[1] >= 0 && p[1] <= h };
  }

  captureViewPng(
    doc: AstrolabeDocument,
    compile: CompileResult | null,
    opts?: { lightingMode?: LightingMode; sliceY?: number },
  ): { ok: boolean; mime?: 'image/png'; dataBase64?: string; width?: number; height?: number; drawCalls?: number; error?: string } {
    const prevLighting = this.readability.lightingMode;
    const prevSliceEn = this.readability.sliceEnabled;
    const prevSliceY = this.readability.sliceY;
    if (this.contextLost) return { ok: false, error: 'The graphics context is lost.' };
    try {
      if (opts?.lightingMode) this.readability.lightingMode = opts.lightingMode;
      if (typeof opts?.sliceY === 'number' && Number.isFinite(opts.sliceY)) {
        this.readability.sliceEnabled = true;
        this.readability.sliceY = opts.sliceY;
      }
      this.render(doc, compile);
      const comp = document.createElement('canvas');
      comp.width = this.canvas.width;
      comp.height = this.canvas.height;
      const ctx2d = comp.getContext('2d');
      let dataUrl: string;
      if (ctx2d) {
        ctx2d.drawImage(this.canvas, 0, 0);
        ctx2d.drawImage(this.overlay, 0, 0);
        dataUrl = comp.toDataURL('image/png');
      } else {
        dataUrl = this.canvas.toDataURL('image/png');
      }
      const comma = dataUrl.indexOf(',');
      const dataBase64 = comma >= 0 ? dataUrl.slice(comma + 1) : '';
      return {
        ok: dataBase64.length > 0,
        mime: 'image/png',
        dataBase64,
        width: this.canvas.width,
        height: this.canvas.height,
        drawCalls: this.lastDrawCalls,
      };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    } finally {
      this.readability.lightingMode = prevLighting;
      this.readability.sliceEnabled = prevSliceEn;
      this.readability.sliceY = prevSliceY;
      this.render(doc, compile);
    }
  }
}
