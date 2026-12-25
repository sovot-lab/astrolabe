import type { AstrolabeDocument, Vec3, WaypointPathComponent } from '@astrolabe/core';
import type { CompileResult } from '@astrolabe/targets';
import type { SocketHitPoint } from '../render/blueprintGhost.ts';
import type { GizmoHitPoint } from '../render/overlayHud.ts';
import { gizmoScreenAxis, type GizmoScreenAxis } from './gizmoDrag.ts';
import {
  altCameraCursorForMode,
  applyOrbitCameraDragDelta,
  computeOrbitBasis,
  DRAG_SLOP_PX,
  focusCameraOnPoint,
  MAX_ORBIT_PITCH_RAD,
  MIN_ORBIT_DIST_M,
  MIN_ORBIT_PITCH_RAD,
  normalizeWheelNotches,
  resolveAltCameraDragMode,
  TAU_DRAG_PAN,
  TAU_DRAG_SPHERE,
  TAU_WHEEL,
  type OrbitCameraRig,
} from './orbitCameraRig.ts';
import { VIEW_FOV_DEG, WALK_FOV_DEG, type CameraState, type SculptBrushState, type SubSelectMode, type ToolMode, type ViewportCallbacks, type WaypointHitPoint, type WaypointRef } from './types.ts';

export const WAYPOINT_HIT_RADIUS_PX = 11;

export interface CameraBasis {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

export type DragState =
  | { kind: 'orbit'; lastX: number; lastY: number }
  | { kind: 'pan'; lastX: number; lastY: number; startX?: number; startY?: number; rightSelectOnClick?: boolean }
  | {
      kind: 'altCamera';
      lastX: number;
      lastY: number;
      startX: number;
      startY: number;
      pendingFocusPt: Vec3 | null;
      focusApplied: boolean;
      allowSelectOnClick: boolean;
    }
  | { kind: 'gizmo'; axis: 'x' | 'y' | 'z'; lastX: number; lastY: number; nodeId: string; accum: number; screen: GizmoScreenAxis }
  | {
      kind: 'waypoint';
      nodeId: string;
      pointIndex: number;
      startWorldPoint: Vec3;
      currentWorldPoint: Vec3;
      dragPlaneY: number;
      /** X and Z from the cursor's plane hit to the point at pointerdown. */
      grab: [number, number];
      startX: number;
      startY: number;
      lastX: number;
      lastY: number;
    }
  | { kind: 'sculpt'; lastX: number; lastY: number; lastWorldPos: Vec3; lastDabPos: Vec3; lastDabMs: number }
  | null;

export function findWaypointHit(
  hits: readonly WaypointHitPoint[],
  px: number,
  py: number,
  radiusPx = WAYPOINT_HIT_RADIUS_PX,
): WaypointHitPoint | null {
  let best: WaypointHitPoint | null = null;
  let bestDist = radiusPx;
  for (const hit of hits) {
    const d = Math.hypot(px - hit.x, py - hit.y);
    if (d <= bestDist) {
      bestDist = d;
      best = hit;
    }
  }
  return best;
}

/** Intersects a world ray with horizontal plane y = planeY, clamping and optionally snapping X/Z. */
export function projectRayToHorizontalPlane(
  eye: Vec3,
  dir: Vec3,
  planeY: number,
  fallback: Vec3,
  snapStepM = 0,
  maxDistM = 1000,
): Vec3 {
  if (Math.abs(dir[1]) < 1e-4) return [fallback[0], fallback[1], fallback[2]];
  const t = (planeY - eye[1]) / dir[1];
  if (!Number.isFinite(t) || t <= 0 || t > maxDistM) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  let x = eye[0] + dir[0] * t;
  let z = eye[2] + dir[2] * t;
  if (snapStepM > 0) {
    x = Math.round(x / snapStepM) * snapStepM;
    z = Math.round(z / snapStepM) * snapStepM;
  }
  const clampCoord = (v: number) => Math.max(-10000, Math.min(10000, Number(v.toFixed(2))));
  return [clampCoord(x), clampCoord(planeY), clampCoord(z)];
}

/** Refines a ray-ground intersection onto live terrain height with 4 fixed-point iterations. */
export function projectRayToTerrain(
  eye: Vec3,
  dir: Vec3,
  initialPlaneY: number,
  fallback: Vec3,
  sampleLandHeight?: (worldX: number, worldZ: number) => number | null,
  maxDistM = 1000,
): Vec3 {
  let planeY = Number.isFinite(initialPlaneY) ? initialPlaneY : 0;
  let hit = projectRayToHorizontalPlane(eye, dir, planeY, fallback, 0, maxDistM);
  if (!sampleLandHeight) return hit;
  for (let i = 0; i < 4; i++) {
    const sampled = sampleLandHeight(hit[0], hit[2]);
    if (sampled === null || !Number.isFinite(sampled)) break;
    planeY = sampled;
    hit = projectRayToHorizontalPlane(eye, dir, planeY, [hit[0], sampled, hit[2]], 0, maxDistM);
  }
  const finalH = sampleLandHeight(hit[0], hit[2]);
  if (finalH !== null && Number.isFinite(finalH)) {
    hit = [hit[0], Math.max(-10000, Math.min(10000, Number(finalH.toFixed(2)))), hit[2]];
  }
  return hit;
}

/** Spacing and time throttle gate for continuous sculpt brush drag dabs. */
export function shouldEmitSculptDab(
  lastDabPos: Vec3,
  nextPos: Vec3,
  lastDabMs: number,
  nowMs: number,
  radiusM: number,
): boolean {
  const minTravel = Math.max(0.35, Math.max(0.25, radiusM) * 0.22);
  const distMoved = Math.hypot(nextPos[0] - lastDabPos[0], nextPos[2] - lastDabPos[2]);
  return distMoved >= minTravel || nowMs - lastDabMs >= 80;
}

/** Computes left-handed camera basis vectors where `right` points East (+X) when facing North (+Z). */
export function computeOrbitEye(camera: CameraState, walkMode: boolean): CameraBasis {
  if (walkMode) {
    const cy = Math.cos(camera.walkYaw);
    const sy = Math.sin(camera.walkYaw);
    const cp = Math.cos(camera.walkPitch);
    const sp = Math.sin(camera.walkPitch);
    const forward: Vec3 = [cy * cp, sp, sy * cp];
    const right: Vec3 = [sy, 0, -cy];
    const up: Vec3 = [
      forward[1] * right[2] - forward[2] * right[1],
      forward[2] * right[0] - forward[0] * right[2],
      forward[0] * right[1] - forward[1] * right[0],
    ];
    return { eye: camera.walkPos, right, up, forward };
  }
  return computeOrbitBasis(camera);
}

/** Computes world ray through pixel (px, py) aligned with native left-handed projection. */
export function computeScreenRay(
  camera: CameraState,
  walkMode: boolean,
  px: number,
  py: number,
  w: number,
  h: number,
): { eye: Vec3; dir: Vec3 } {
  const cam = computeOrbitEye(camera, walkMode);
  const fovDeg = walkMode ? WALK_FOV_DEG : VIEW_FOV_DEG;
  const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
  const aspect = w / Math.max(1, h);
  const ndcX = (px / w) * 2 - 1;
  const ndcY = 1 - (py / h) * 2;
  const dx = cam.forward[0] + cam.right[0] * (ndcX * tanHalf * aspect) + cam.up[0] * (ndcY * tanHalf);
  const dy = cam.forward[1] + cam.right[1] * (ndcX * tanHalf * aspect) + cam.up[1] * (ndcY * tanHalf);
  const dz = cam.forward[2] + cam.right[2] * (ndcX * tanHalf * aspect) + cam.up[2] * (ndcY * tanHalf);
  const dl = Math.hypot(dx, dy, dz) || 1;
  return { eye: cam.eye, dir: [dx / dl, dy / dl, dz / dl] };
}

export interface ViewportInputHost {
  readonly canvas: HTMLCanvasElement;
  readonly cb: ViewportCallbacks;
  readonly camera: CameraState;
  walkMode: boolean;
  tool: ToolMode;
  subSelect: SubSelectMode;
  selectedNodeId: string | null;
  selectedNodeIds: Set<string>;
  hoveredAxis: 'x' | 'y' | 'z' | null;
  hoveredWaypoint: WaypointRef | null;
  hoveredNodeId?: string | null;
  hoverNodeAt?(px: number, py: number): string | null;
  sculptBrush?: SculptBrushState | null;
  sculptHoverPos?: Vec3 | null;
  sampleLandHeight?: (worldX: number, worldZ: number) => number | null;
  readonly cameraRig: OrbitCameraRig;
  readonly reducedMotion?: boolean;
  raycastCameraFocusPoint?(px: number, py: number): Vec3 | null;
  snapStepM: number;
  snapAngleDeg: number;
  maxOrbitDistM: number;
  ghostPreview: { pos: Vec3; label: string } | null;
  gizmoHits: GizmoHitPoint[];
  waypointHits: WaypointHitPoint[];
  socketHits: SocketHitPoint[];
  dragging: DragState;
  movedOnDrag: boolean;
  lastDoc: AstrolabeDocument | null;
  lastCompile: CompileResult | null;
  walkStep(forwardDist: number, strafeDist: number): void;
  raycastPlacementPoint(px: number, py: number): Vec3 | null;
  pickAt(px: number, py: number, additive?: boolean): void;
  render(doc: AstrolabeDocument, compile: CompileResult | null): void;
}

export function bindViewportInput(host: ViewportInputHost): void {
  const { canvas } = host;
  const canEditWaypoints = () => !host.walkMode && host.tool !== 'place' && !host.sculptBrush?.active && !host.cb.isTargetPickActive?.();
  const sameWp = (a: WaypointRef | null, b: WaypointRef | null) =>
    a === b || Boolean(a && b && a.nodeId === b.nodeId && a.pointIndex === b.pointIndex);
  const projectSculptPoint = (px: number, py: number, fallback: Vec3): Vec3 => {
    const w = canvas.clientWidth || 1280;
    const h = canvas.clientHeight || 676;
    const ray = computeScreenRay(host.camera, false, px, py, w, h);
    const planeY = host.sculptBrush && Number.isFinite(host.sculptBrush.targetHeight) ? host.sculptBrush.targetHeight : 0;
    const sampleH = host.sampleLandHeight ?? host.cb.sampleLandHeight;
    return projectRayToTerrain(ray.eye, ray.dir, planeY, fallback, sampleH, Math.max(400, host.maxOrbitDistM * 2));
  };
  /** Cursor hit on a waypoint drag plane, or the fallback when the ray misses the plane. */
  const waypointPlaneHit = (px: number, py: number, planeY: number, fallback: Vec3): Vec3 => {
    const ray = computeScreenRay(host.camera, false, px, py, canvas.clientWidth || 1280, canvas.clientHeight || 676);
    return projectRayToHorizontalPlane(ray.eye, ray.dir, planeY, fallback, 0, Math.max(200, host.maxOrbitDistM * 2));
  };
  const waypointDragPoint = (px: number, py: number, drag: Extract<DragState, { kind: 'waypoint' }>): Vec3 => {
    const miss: Vec3 = [NaN, NaN, NaN];
    const hit = waypointPlaneHit(px, py, drag.dragPlaneY, miss);
    if (Number.isNaN(hit[0])) return drag.currentWorldPoint;
    const place = (v: number) => {
      const snapped = host.snapStepM > 0 ? Math.round(v / host.snapStepM) * host.snapStepM : v;
      return Math.max(-10000, Math.min(10000, Number(snapped.toFixed(2))));
    };
    return [place(hit[0] + drag.grab[0]), hit[1], place(hit[2] + drag.grab[1])];
  };
  const isTextInput = (target: EventTarget | null) =>
    target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
  const rerender = () => {
    if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
  };
  const updateAltCursor = (altKey: boolean, ctrlKey: boolean, shiftKey: boolean, dragging: boolean) => {
    if (host.walkMode || (!altKey && !dragging)) {
      if (!host.hoveredWaypoint) canvas.style.cursor = '';
      return;
    }
    canvas.style.cursor = altCameraCursorForMode(resolveAltCameraDragMode(true, ctrlKey, shiftKey), dragging);
  };

  const finishSculpt = (drag: Extract<DragState, { kind: 'sculpt' }>, finalPos: Vec3) => {
    host.sculptHoverPos = finalPos;
    const movedSinceDab = Math.hypot(finalPos[0] - drag.lastDabPos[0], finalPos[2] - drag.lastDabPos[2]) > 0.01;
    host.cb.onTerrainSculpt?.(finalPos, true, movedSinceDab ? 0.35 : 0);
    host.cb.onGestureEnd?.();
  };
  /** Ends a drag that gets no pointerup. It keeps the edits, closes the gesture, and never counts as a click. */
  const cancelDrag = () => {
    const drag = host.dragging;
    if (!drag) return;
    const wasMoved = host.movedOnDrag;
    host.dragging = null;
    host.movedOnDrag = true;
    canvas.classList.remove('is-dragging');
    canvas.style.cursor = '';
    if (drag.kind === 'gizmo') host.cb.onGestureEnd?.();
    else if (drag.kind === 'sculpt') finishSculpt(drag, drag.lastWorldPos);
    else if (drag.kind === 'waypoint') {
      host.hoveredWaypoint = null;
      if (wasMoved) host.cb.onWaypointMove?.(drag.nodeId, drag.pointIndex, drag.currentWorldPoint, true);
    }
    rerender();
  };

  const syncArrowMods = (e: KeyboardEvent) =>
    host.cameraRig.setArrowMods({ altKey: e.altKey, ctrlKey: e.ctrlKey || e.metaKey, shiftKey: e.shiftKey });

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', syncArrowMods);
    window.addEventListener('keyup', syncArrowMods);
    window.addEventListener('keydown', (e) => {
      if (host.walkMode || isTextInput(e.target)) return;
      if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey && !e.shiftKey) e.preventDefault();
      if (e.altKey || host.dragging?.kind === 'altCamera') {
        updateAltCursor(e.altKey, e.ctrlKey, e.shiftKey, host.dragging?.kind === 'altCamera');
      }
    });
    window.addEventListener('keyup', (e) => {
      if (host.walkMode || isTextInput(e.target)) return;
      if (e.key === 'Alt') {
        e.preventDefault();
        updateAltCursor(false, e.ctrlKey, e.shiftKey, host.dragging?.kind === 'altCamera');
      } else if (e.altKey || host.dragging?.kind === 'altCamera') {
        updateAltCursor(e.altKey, e.ctrlKey, e.shiftKey, host.dragging?.kind === 'altCamera');
      }
    });
    window.addEventListener('blur', () => {
      cancelDrag();
      host.cameraRig.clearArrowKeys();
      if (!host.dragging && !host.hoveredWaypoint) canvas.style.cursor = '';
    });
  }

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointercancel', cancelDrag);
  canvas.addEventListener('lostpointercapture', cancelDrag);

  document.addEventListener('mousemove', (e) => {
    if (host.walkMode && document.pointerLockElement === canvas) {
      host.camera.walkYaw -= e.movementX * 0.0025;
      host.camera.walkPitch = Math.max(-1.1, Math.min(1.1, host.camera.walkPitch - e.movementY * 0.0025));
    }
  });

  canvas.addEventListener('pointerdown', (e) => {
    // A second touch or pen contact replaces the drag, so the first one is closed here.
    cancelDrag();
    canvas.setPointerCapture(e.pointerId);
    host.movedOnDrag = false;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (host.walkMode) {
      // The other buttons would pan the orbit camera that walk mode hides.
      if (e.button !== 0) return;
      try {
        canvas.requestPointerLock?.();
      } catch {
        // Headless contexts without pointer lock fall back to drag look cleanly.
      }
      host.dragging = { kind: 'orbit', lastX: e.clientX, lastY: e.clientY };
      canvas.classList.add('is-dragging');
      return;
    }

    if (!host.walkMode && e.altKey && (e.button === 0 || e.button === 2)) {
      const pendingFocusPt = e.button === 0 ? (host.raycastCameraFocusPoint?.(px, py) ?? null) : null;
      host.dragging = {
        kind: 'altCamera',
        lastX: e.clientX,
        lastY: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        pendingFocusPt,
        focusApplied: false,
        allowSelectOnClick: false,
      };
      updateAltCursor(true, e.ctrlKey, e.shiftKey, true);
      canvas.classList.add('is-dragging');
      return;
    }

    if (host.tool === 'place') return;

    if (e.button === 0 && !host.walkMode && host.sculptBrush?.active) {
      const worldPos = projectSculptPoint(px, py, host.sculptHoverPos ?? [host.camera.target[0], host.sculptBrush.targetHeight || 0, host.camera.target[2]]);
      const now = performance.now();
      host.sculptHoverPos = worldPos;
      host.dragging = { kind: 'sculpt', lastX: e.clientX, lastY: e.clientY, lastWorldPos: worldPos, lastDabPos: worldPos, lastDabMs: now };
      host.cb.onGestureStart?.(`sculpt ${host.sculptBrush.mode}`);
      host.cb.onTerrainSculpt?.(worldPos, false, 1.0);
      canvas.classList.add('is-dragging');
      if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      return;
    }

    if (e.button === 0 && host.selectedNodeId && (host.tool === 'move' || host.tool === 'rotate' || host.tool === 'scale')) {
      for (const gh of host.gizmoHits) {
        if (Math.hypot(px - gh.x, py - gh.y) <= 16) {
          let dragNodeId = host.selectedNodeId;
          // A shift-drag copy starts where the original is, and may not be in lastDoc yet.
          const nodePos = host.lastDoc?.nodes[dragNodeId]?.t ?? host.camera.target;
          if (e.shiftKey && host.tool === 'move' && host.cb.onDuplicateBeforeDrag) {
            const dupId = host.cb.onDuplicateBeforeDrag(dragNodeId);
            if (dupId) {
              dragNodeId = dupId;
              if (!host.selectedNodeIds.has(dupId)) host.selectedNodeIds = new Set([dupId]);
              host.selectedNodeId = dupId;
            }
          } else if (e.shiftKey) {
            break;
          }
          host.cb.onGestureStart?.(`${host.tool} ${gh.axis.toUpperCase()}`);
          const screen = gizmoScreenAxis(host.camera, nodePos, gh.axis, canvas.clientHeight || 676);
          host.dragging = { kind: 'gizmo', axis: gh.axis, lastX: e.clientX, lastY: e.clientY, nodeId: dragNodeId, accum: 0, screen };
          canvas.classList.add('is-dragging');
          return;
        }
      }
    }

    if (e.button === 0 && canEditWaypoints() && host.waypointHits.length > 0) {
      const wpHit = findWaypointHit(host.waypointHits, px, py);
      if (wpHit) {
        const node = host.lastDoc?.nodes[wpHit.nodeId];
        const wpComp = node?.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent | undefined;
        const pt = wpComp?.points[wpHit.pointIndex];
        if (node && node.visible !== false && pt) {
          const startWorldPoint: Vec3 = [pt[0], pt[1], pt[2]];
          host.hoveredWaypoint = { nodeId: wpHit.nodeId, pointIndex: wpHit.pointIndex };
          const under = waypointPlaneHit(px, py, pt[1], startWorldPoint);
          host.dragging = {
            kind: 'waypoint',
            nodeId: wpHit.nodeId,
            pointIndex: wpHit.pointIndex,
            startWorldPoint,
            currentWorldPoint: [pt[0], pt[1], pt[2]],
            dragPlaneY: pt[1],
            grab: [pt[0] - under[0], pt[2] - under[2]],
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
          };
          canvas.style.cursor = 'grabbing';
          canvas.classList.add('is-dragging');
          if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
          return;
        }
      }
    }

    if (e.button === 0) {
      const pendingFocusPt = host.raycastCameraFocusPoint?.(px, py) ?? null;
      host.dragging = {
        kind: 'altCamera',
        lastX: e.clientX,
        lastY: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        pendingFocusPt,
        focusApplied: false,
        allowSelectOnClick: true,
      };
      updateAltCursor(e.altKey, e.ctrlKey, e.shiftKey, true);
    } else if (e.button === 2) {
      host.dragging = { kind: 'pan', lastX: e.clientX, lastY: e.clientY, startX: e.clientX, startY: e.clientY, rightSelectOnClick: true };
    } else {
      host.dragging = { kind: 'pan', lastX: e.clientX, lastY: e.clientY, startX: e.clientX, startY: e.clientY, rightSelectOnClick: false };
    }
    canvas.classList.add('is-dragging');
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    // The release was lost, for example to a system dialog.
    if (host.dragging && e.buttons === 0) cancelDrag();
    if (!host.dragging) {
      if (!host.walkMode && host.sculptBrush?.active) {
        const nextPos = projectSculptPoint(px, py, host.sculptHoverPos ?? [host.camera.target[0], host.sculptBrush.targetHeight || 0, host.camera.target[2]]);
        host.sculptHoverPos = nextPos;
        if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
        return;
      }
      if (host.tool === 'place' && host.ghostPreview) {
        const hit = host.raycastPlacementPoint(px, py);
        if (hit) {
          host.ghostPreview.pos = hit;
          host.cb.onPlaceHover?.(hit);
          if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
        }
        return;
      }
      let nextHover: 'x' | 'y' | 'z' | null = null;
      if (!host.walkMode && (host.tool === 'move' || host.tool === 'rotate' || host.tool === 'scale')) {
        for (const gh of host.gizmoHits) {
          if (Math.hypot(px - gh.x, py - gh.y) <= 16) {
            nextHover = gh.axis;
            break;
          }
        }
      }
      if (nextHover !== host.hoveredAxis) {
        host.hoveredAxis = nextHover;
        if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      }
      const wpHit = !nextHover && canEditWaypoints() ? findWaypointHit(host.waypointHits, px, py) : null;
      const nextWpHover: WaypointRef | null = wpHit ? { nodeId: wpHit.nodeId, pointIndex: wpHit.pointIndex } : null;
      if (!sameWp(nextWpHover, host.hoveredWaypoint)) {
        host.hoveredWaypoint = nextWpHover;
        canvas.style.cursor = nextWpHover ? 'grab' : '';
        if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      }
      if (host.hoverNodeAt && host.lastDoc) {
        const nextNode = nextHover || nextWpHover ? null : host.hoverNodeAt(px, py);
        const prevNode = host.hoveredNodeId ?? null;
        if (nextNode !== prevNode) {
          host.hoveredNodeId = nextNode;
          // Marker icons and trigger pills expand on hover; skip redraws for plain world geometry.
          const doc = host.lastDoc;
          const isHoverInteractive = (id: string | null) => {
            const node = id ? doc.nodes[id] : undefined;
            if (!node) return false;
            if (node.kind === 'spawn' || node.kind === 'exit' || node.kind === 'light' || node.kind === 'script' || node.kind === 'sound' || node.kind === 'scenario' || node.kind === 'trigger') return true;
            return node.components.some((c) => c.kind === 'trigger' || c.kind === 'ambientSound' || c.kind === 'light' || c.kind === 'scriptRule' || c.kind === 'scenarioBeat' || c.kind === 'spawn' || c.kind === 'exit' || c.kind === 'actionLink' || (c.kind === 'flat' && c.textureArchive === 199));
          };
          if (isHoverInteractive(prevNode) || isHoverInteractive(nextNode)) host.render(doc, host.lastCompile);
        }
      }
      return;
    }

    const dx = e.clientX - host.dragging.lastX;
    const dy = e.clientY - host.dragging.lastY;
    if (host.dragging.kind === 'altCamera' || host.dragging.kind === 'waypoint' || (host.dragging.kind === 'pan' && host.dragging.startX !== undefined && host.dragging.startY !== undefined)) {
      if (Math.hypot(e.clientX - host.dragging.startX!, e.clientY - host.dragging.startY!) > DRAG_SLOP_PX) {
        host.movedOnDrag = true;
      }
    } else if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
      host.movedOnDrag = true;
    }
    host.dragging.lastX = e.clientX;
    host.dragging.lastY = e.clientY;

    if (host.dragging.kind === 'sculpt') {
      const nextPos = projectSculptPoint(px, py, host.dragging.lastWorldPos);
      host.dragging.lastWorldPos = nextPos;
      host.sculptHoverPos = nextPos;
      const now = performance.now();
      const radiusM = host.sculptBrush?.radiusM ?? 4;
      if (shouldEmitSculptDab(host.dragging.lastDabPos, nextPos, host.dragging.lastDabMs, now, radiusM)) {
        host.dragging.lastDabPos = nextPos;
        host.dragging.lastDabMs = now;
        host.cb.onTerrainSculpt?.(nextPos, false, 0.35);
      }
      if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      return;
    }

    if (host.dragging.kind === 'waypoint') {
      if (!host.movedOnDrag) return;
      const nextPos = waypointDragPoint(px, py, host.dragging);
      host.dragging.currentWorldPoint = nextPos;
      host.cb.onWaypointMove?.(host.dragging.nodeId, host.dragging.pointIndex, nextPos, false);
      if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      return;
    }

    if (host.dragging.kind === 'gizmo') {
      if (host.tool === 'rotate' && host.cb.onRotateDelta) {
        host.dragging.accum += dx * 0.6;
        const step = host.snapAngleDeg > 0 ? host.snapAngleDeg : 1;
        if (Math.abs(host.dragging.accum) >= step) {
          const ticks = Math.trunc(host.dragging.accum / step);
          host.dragging.accum -= ticks * step;
          host.cb.onRotateDelta(host.dragging.nodeId, host.dragging.axis, ticks * step);
        }
      } else if (host.tool === 'scale' && host.cb.onScaleDelta) {
        const rawS = (dx * host.dragging.screen.ux + dy * host.dragging.screen.uy) * 0.01;
        host.dragging.accum += rawS;
        if (Math.abs(host.dragging.accum) >= 0.05) {
          const ticks = Math.trunc(host.dragging.accum / 0.05);
          host.dragging.accum -= ticks * 0.05;
          host.cb.onScaleDelta(host.dragging.nodeId, host.dragging.axis, ticks * 0.05);
        }
      } else {
        const { ux, uy, pxPerM } = host.dragging.screen;
        host.dragging.accum += (dx * ux + dy * uy) / pxPerM;
        // Node positions are stored to 0.01 m, so smaller unsnapped moves accumulate.
        const step = host.snapStepM > 0 ? host.snapStepM : 0.01;
        const ticks = Math.trunc(host.dragging.accum / step + Math.sign(host.dragging.accum) * 1e-9);
        if (ticks !== 0) {
          host.dragging.accum -= ticks * step;
          host.cb.onDragDelta(host.dragging.nodeId, host.dragging.axis, ticks * step);
        }
      }
      return;
    }

    if (host.dragging.kind === 'altCamera') {
      const mode = resolveAltCameraDragMode(true, e.ctrlKey, e.shiftKey);
      updateAltCursor(e.altKey, e.ctrlKey, e.shiftKey, true);
      if (!host.movedOnDrag && !host.dragging.focusApplied) return;
      let startPose = host.cameraRig.getGoalClone(host.camera);
      if (!host.dragging.focusApplied) {
        host.dragging.focusApplied = true;
        if (host.dragging.pendingFocusPt && mode !== 'pan') {
          startPose = focusCameraOnPoint(host.camera, host.dragging.pendingFocusPt, host.maxOrbitDistM);
        }
      }
      applyOrbitCameraDragDelta(startPose, mode, dx, dy, host.maxOrbitDistM, canvas.clientHeight || 676);
      host.cameraRig.setGoal(
        startPose,
        host.camera,
        Boolean(host.reducedMotion),
        rerender,
        mode === 'pan' ? TAU_DRAG_PAN : TAU_DRAG_SPHERE,
      );
      return;
    }

    if (host.dragging.kind === 'orbit') {
      if (host.walkMode) {
        host.camera.walkYaw -= dx * 0.006;
        host.camera.walkPitch = Math.max(-0.9, Math.min(0.9, host.camera.walkPitch - dy * 0.005));
      } else {
        host.camera.yaw -= dx * 0.007;
        host.camera.pitch = Math.max(MIN_ORBIT_PITCH_RAD, Math.min(MAX_ORBIT_PITCH_RAD, host.camera.pitch + dy * 0.006));
        host.cameraRig.syncFromCamera(host.camera);
      }
    } else if (host.dragging.kind === 'pan') {
      applyOrbitCameraDragDelta(host.camera, 'pan', dx, dy, host.maxOrbitDistM, canvas.clientHeight || 676);
      host.cameraRig.syncFromCamera(host.camera);
    }
    rerender();
  });

  canvas.addEventListener('pointerup', (e) => {
    const prevDrag = host.dragging;
    const wasMoved = host.movedOnDrag;
    const wasGizmo = prevDrag?.kind === 'gizmo';
    const wasAltCamera = prevDrag?.kind === 'altCamera';
    const wasWaypoint = prevDrag?.kind === 'waypoint';
    host.dragging = null;
    canvas.classList.remove('is-dragging');
    if (wasAltCamera && prevDrag) {
      updateAltCursor(e.altKey, e.ctrlKey, e.shiftKey, false);
      if (!wasMoved) {
        const rect = canvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        if (prevDrag.allowSelectOnClick && !host.walkMode && host.socketHits.length > 0) {
          const hitSock = host.socketHits.find((s) => Math.hypot(px - s.x, py - s.y) <= 18);
          if (hitSock) {
            host.cb.onSelectSocket?.(hitSock.socketId);
            return;
          }
        }
        // Pick before the camera moves: with reduced motion the focus change applies at once.
        if (prevDrag.allowSelectOnClick && !host.walkMode) {
          host.pickAt(px, py, e.shiftKey);
        }
        if (prevDrag.pendingFocusPt) {
          host.cameraRig.glideFocusTo(
            prevDrag.pendingFocusPt,
            host.camera,
            host.maxOrbitDistM,
            Boolean(host.reducedMotion),
            rerender,
          );
        }
      }
      return;
    }
    if (prevDrag?.kind === 'pan' && prevDrag.rightSelectOnClick && !wasMoved && !host.walkMode) {
      const rect = canvas.getBoundingClientRect();
      host.pickAt(e.clientX - rect.left, e.clientY - rect.top, e.shiftKey);
      return;
    }
    if (wasGizmo) host.cb.onGestureEnd?.();
    if (prevDrag?.kind === 'sculpt') {
      const rect = canvas.getBoundingClientRect();
      const finalPos = projectSculptPoint(e.clientX - rect.left, e.clientY - rect.top, prevDrag.lastWorldPos);
      finishSculpt(prevDrag, finalPos);
      if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      return;
    }
    if (wasWaypoint && prevDrag) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (wasMoved) host.cb.onWaypointMove?.(prevDrag.nodeId, prevDrag.pointIndex, waypointDragPoint(px, py, prevDrag), true);
      const stillHover = canEditWaypoints() ? findWaypointHit(host.waypointHits, px, py) : null;
      host.hoveredWaypoint = stillHover ? { nodeId: stillHover.nodeId, pointIndex: stillHover.pointIndex } : null;
      canvas.style.cursor = stillHover ? 'grab' : '';
      if (host.lastDoc) host.render(host.lastDoc, host.lastCompile);
      return;
    }
    if (!wasMoved && !wasGizmo && e.button === 0) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      if (host.tool === 'place' && host.ghostPreview) {
        const hitPt = host.raycastPlacementPoint(px, py) ?? host.ghostPreview.pos;
        host.cb.onPlaceAtPoint?.(hitPt, e.shiftKey);
        return;
      }
      if (!host.walkMode && host.socketHits.length > 0) {
        const hitSock = host.socketHits.find((s) => Math.hypot(px - s.x, py - s.y) <= 18);
        if (hitSock) {
          host.cb.onSelectSocket?.(hitSock.socketId);
          return;
        }
      }
      if (!host.walkMode) host.pickAt(px, py, e.shiftKey);
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
    if (host.walkMode) {
      host.walkStep(e.deltaY < 0 ? 0.9 : -0.9, 0);
      rerender();
    } else {
      const notches = normalizeWheelNotches(e.deltaY, e.deltaMode);
      const factor = Math.exp(notches * 0.14);
      const nextGoal = host.cameraRig.getGoalClone(host.camera);
      nextGoal.dist = Math.max(MIN_ORBIT_DIST_M, Math.min(host.maxOrbitDistM, nextGoal.dist * factor));
      host.cameraRig.setGoal(nextGoal, host.camera, Boolean(host.reducedMotion), rerender, TAU_WHEEL);
    }
    },
    { passive: false },
  );
}
