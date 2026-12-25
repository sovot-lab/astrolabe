import { describe, expect, it, vi } from 'vitest';
import {
  createTwoRoomCryptFixture,
  ProjectStore,
  type DocNode,
  type Vec3,
  type WaypointPathComponent,
} from '@astrolabe/core';
import { drawViewportOverlayHud, lookAtLH, mulMat4, perspectiveLH } from '../src/studio/render/overlayHud.ts';
import { projectPoint } from '../src/studio/render/hudPrimitives.ts';
import {
  bindViewportInput,
  computeOrbitEye,
  computeScreenRay,
  findWaypointHit,
  projectRayToHorizontalPlane,
  WAYPOINT_HIT_RADIUS_PX,
  type DragState,
  type ViewportInputHost,
} from '../src/studio/viewport/inputController.ts';
import type { CameraState, WaypointHitPoint } from '../src/studio/viewport/types.ts';
import { OrbitCameraRig } from '../src/studio/viewport/orbitCameraRig.ts';

function makeWaypointNode(id: string, points: Vec3[], visible = true): DocNode {
  return {
    id,
    parentId: null,
    name: `Patrol ${id}`,
    kind: 'waypoint',
    visible,
    t: [...points[0]!],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'waypointPath',
        points: points.map((p) => [p[0], p[1], p[2]] as Vec3),
        loop: true,
        waitSec: 0.5,
        speed: 2.2,
      },
    ],
  };
}

function makeMockCtx() {
  const fillTexts: string[] = [];
  const arcRadii: number[] = [];
  const strokes: string[] = [];
  const ctx = {
    canvas: { width: 1280, height: 720 },
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn((_x: number, _y: number, r: number) => {
      arcRadii.push(r);
    }),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(() => {
      strokes.push(String(ctx.strokeStyle));
    }),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    measureText: vi.fn((txt: string) => ({ width: txt.length * 7 })),
    fillText: vi.fn((txt: string) => {
      fillTexts.push(txt);
    }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fillTexts, arcRadii, strokes };
}

function makeCamera(overrides?: Partial<CameraState>): CameraState {
  return {
    yaw: Math.PI * 0.5,
    pitch: 0.55,
    dist: 22,
    target: [0, 0, 0],
    walkPos: [0, 1.65, 0],
    walkYaw: Math.PI * 0.5,
    walkPitch: 0,
    ...overrides,
  };
}

function makeFakeCanvas(w = 1280, h = 720) {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const classes = new Set<string>();
  const canvas = {
    clientWidth: w,
    clientHeight: h,
    style: { cursor: '' },
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c),
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }),
    setPointerCapture: vi.fn(),
    requestPointerLock: vi.fn(),
    addEventListener: (type: string, fn: (e: unknown) => void) => {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    emit: (type: string, event: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault: vi.fn(), ...event });
      }
    },
  };
  return { canvas, classes };
}

describe('Wave A: 3D waypoint hit points, plane drag math, and coalesced undo', () => {
  it('collects projected WaypointHitPoint entries, skips hidden nodes and Walk Mode, and highlights hovered or dragged handles', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes = {};
    doc.rootOrder = [];
    const visNode = makeWaypointNode('wp-vis', [[0, 0, 0], [4, 0, 2]]);
    const hidNode = makeWaypointNode('wp-hid', [[-3, 0, 0]], false);
    doc.nodes[visNode.id] = visNode;
    doc.nodes[hidNode.id] = hidNode;
    doc.rootOrder.push(visNode.id, hidNode.id);

    const w = 1280;
    const h = 720;
    const cam = makeCamera();
    const basis = computeOrbitEye(cam, false);
    const vp = mulMat4(perspectiveLH((48 * Math.PI) / 180, w / h, 0.25, 450), lookAtLH(basis.eye, basis.right, basis.up, basis.forward));

    const normalDraw = makeMockCtx();
    const res = drawViewportOverlayHud(normalDraw.ctx, doc, null, vp, w, h, 1, {
      playabilityOverlay: true,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(res.waypointHits).toHaveLength(2);
    expect(res.waypointHits.every((hp) => hp.nodeId === 'wp-vis')).toBe(true);
    const expectedP0 = projectPoint([0, 1.25, 0], vp, w, h)!;
    expect(res.waypointHits[0]!.pointIndex).toBe(0);
    expect(res.waypointHits[0]!.x).toBeCloseTo(expectedP0[0], 4);
    expect(res.waypointHits[0]!.y).toBeCloseTo(expectedP0[1], 4);
    expect(normalDraw.fillTexts).not.toContain('WP 2');

    // Hovered and dragged handles render outer highlight rings and WP labels.
    const hoverDraw = makeMockCtx();
    drawViewportOverlayHud(hoverDraw.ctx, doc, null, vp, w, h, 1, {
      playabilityOverlay: false,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: 'wp-vis',
      hoveredAxis: null,
      draggingAxis: null,
      hoveredWaypoint: { nodeId: 'wp-vis', pointIndex: 1 },
    });
    expect(hoverDraw.arcRadii).toContain(13.5);
    expect(hoverDraw.fillTexts).toContain('WP 2');

    const dragDraw = makeMockCtx();
    drawViewportOverlayHud(dragDraw.ctx, doc, null, vp, w, h, 1, {
      playabilityOverlay: true,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: 'wp-vis',
      hoveredAxis: null,
      draggingAxis: null,
      draggingWaypoint: { nodeId: 'wp-vis', pointIndex: 0 },
    });
    expect(dragDraw.arcRadii).toContain(15);
    expect(dragDraw.strokes).toContain('#B5654A');
    expect(dragDraw.fillTexts).toContain('WP 1');

    // Walk Mode never collects waypoint hits.
    const walkDraw = makeMockCtx();
    const walkRes = drawViewportOverlayHud(walkDraw.ctx, doc, null, vp, w, h, 1, {
      playabilityOverlay: true,
      tool: 'walk',
      ghostPreview: null,
      walkMode: true,
      selectedNodeId: 'wp-vis',
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(walkRes.waypointHits).toHaveLength(0);
  });

  it('projects rays onto horizontal planes with safe fallbacks and optional grid snapping', () => {
    const fallback: Vec3 = [2, 1.5, -3];

    // Exact intersection with plane y = 1.5.
    const exact = projectRayToHorizontalPlane([0, 5.5, 0], [0.5, -1, -0.25], 1.5, fallback, 0);
    expect(exact).toEqual([2, 1.5, -1]);

    // Snapped intersection with 0.5m grid step.
    const snapped = projectRayToHorizontalPlane([0, 3, 0], [0.43, -1, 0.29], 1.0, fallback, 0.5);
    // At t = 2: raw x = 0.86 -> 1.0, raw z = 0.58 -> 0.5.
    expect(snapped).toEqual([1, 1, 0.5]);

    // Near-parallel ray falls back safely without NaN or Infinity.
    expect(projectRayToHorizontalPlane([0, 2, 0], [1, 1e-6, 0], 1.5, fallback, 0.25)).toEqual(fallback);

    // Ray pointing away from plane falls back safely.
    expect(projectRayToHorizontalPlane([0, 2, 0], [0, 1, 0], 1.5, fallback, 0.25)).toEqual(fallback);

    // Intersection beyond maxDistM falls back safely.
    expect(projectRayToHorizontalPlane([0, 50, 0], [0, -0.05, 0], 1.5, fallback, 0, 100)).toEqual(fallback);

    // Hit-radius check respects WAYPOINT_HIT_RADIUS_PX (11px) and chooses closest handle.
    const hits: WaypointHitPoint[] = [
      { nodeId: 'wp-a', pointIndex: 0, x: 100, y: 100 },
      { nodeId: 'wp-a', pointIndex: 1, x: 105, y: 100 },
    ];
    expect(WAYPOINT_HIT_RADIUS_PX).toBe(11);
    expect(findWaypointHit(hits, 100, 111)?.pointIndex).toBe(0);
    expect(findWaypointHit(hits, 100, 112)).toBeNull();
    expect(findWaypointHit(hits, 104, 100)?.pointIndex).toBe(1);
  });

  it('handles hover cursor, blocked modes, ray-plane dragging, and coalesced single-step undo', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const wpNode = makeWaypointNode('wp-drag', [[0, 1, 0], [6, 1, 0]]);
    store.addNode(wpNode);
    const originalPoint: Vec3 = [0, 1, 0];

    const w = 1280;
    const h = 720;
    const camera = makeCamera();
    const basis = computeOrbitEye(camera, false);
    const vp = mulMat4(perspectiveLH((48 * Math.PI) / 180, w / h, 0.25, 450), lookAtLH(basis.eye, basis.right, basis.up, basis.forward));
    const p0Screen = projectPoint([0, 1, 0], vp, w, h)!;
    const targetScreen = projectPoint([3.12, 1, 1.88], vp, w, h)!;

    const moves: Array<{ nodeId: string; pointIndex: number; worldPos: Vec3; finished: boolean }> = [];
    let targetPickActive = false;
    let activeGesture = false;
    const pickAt = vi.fn();
    const fake = makeFakeCanvas(w, h);

    const host: ViewportInputHost = {
      canvas: fake.canvas as unknown as HTMLCanvasElement,
      cb: {
        onSelect: vi.fn(),
        onDragDelta: vi.fn(),
        isTargetPickActive: () => targetPickActive,
        onWaypointMove: (nodeId, pointIndex, worldPos, finished) => {
          moves.push({ nodeId, pointIndex, worldPos, finished });
          if (!finished && !activeGesture) {
            activeGesture = true;
            store.beginGesture(`Move waypoint ${pointIndex + 1}`);
          }
          const cur = store.activeDoc.nodes[nodeId]!;
          const comp = cur.components[0] as WaypointPathComponent;
          const nextPts = comp.points.map((pt, idx) => (idx === pointIndex ? worldPos : pt));
          store.updateNodeCoalesced(nodeId, { components: [{ ...comp, points: nextPts }] }, `Move waypoint ${pointIndex + 1}`);
          if (finished && activeGesture) {
            activeGesture = false;
            store.commitGesture();
          }
        },
      },
      camera,
      walkMode: false,
      tool: 'select',
      subSelect: 'whole',
      selectedNodeId: null,
      selectedNodeIds: new Set(),
      hoveredAxis: null,
      hoveredWaypoint: null,
      snapStepM: 0.5,
      snapAngleDeg: 15,
      maxOrbitDistM: 160,
      ghostPreview: null,
      gizmoHits: [],
      waypointHits: [{ nodeId: 'wp-drag', pointIndex: 0, x: p0Screen[0], y: p0Screen[1] }],
      socketHits: [],
      dragging: null,
      movedOnDrag: false,
      lastDoc: store.activeDoc,
      lastCompile: null,
      walkStep: vi.fn(),
      cameraRig: new OrbitCameraRig(),
      raycastPlacementPoint: () => null,
      pickAt,
      render: vi.fn(),
    };

    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      pointerLockElement: null,
      addEventListener: vi.fn(),
    };
    try {
      bindViewportInput(host);

      // Hover sets grab cursor and leaving clears it cleanly.
      fake.canvas.emit('pointermove', { clientX: p0Screen[0] + 4, clientY: p0Screen[1] });
      expect(host.hoveredWaypoint).toEqual({ nodeId: 'wp-drag', pointIndex: 0 });
      expect(fake.canvas.style.cursor).toBe('grab');
      fake.canvas.emit('pointermove', { clientX: p0Screen[0] + 30, clientY: p0Screen[1] });
      expect(host.hoveredWaypoint).toBeNull();
      expect(fake.canvas.style.cursor).toBe('');

      // Target-pick mode blocks starting a waypoint drag and allows normal picking.
      targetPickActive = true;
      fake.canvas.emit('pointerdown', { button: 0, pointerId: 1, clientX: p0Screen[0], clientY: p0Screen[1] });
      expect((host.dragging as DragState)?.kind).not.toBe('waypoint');
      fake.canvas.emit('pointerup', { button: 0, clientX: p0Screen[0], clientY: p0Screen[1] });
      expect(pickAt).toHaveBeenCalledTimes(1);
      pickAt.mockClear();
      targetPickActive = false;

      // Placement mode blocks starting a waypoint drag.
      host.tool = 'place';
      fake.canvas.emit('pointerdown', { button: 0, pointerId: 1, clientX: p0Screen[0], clientY: p0Screen[1] });
      expect(host.dragging).toBeNull();
      host.tool = 'select';

      // Walk Mode blocks starting a waypoint drag.
      host.walkMode = true;
      fake.canvas.emit('pointerdown', { button: 0, pointerId: 1, clientX: p0Screen[0], clientY: p0Screen[1] });
      expect((host.dragging as DragState)?.kind).toBe('orbit');
      host.dragging = null;
      host.walkMode = false;

      // Left-click drag on waypoint emits snapped intermediate and final updates as one undo step.
      fake.canvas.emit('pointerdown', { button: 0, pointerId: 1, clientX: p0Screen[0], clientY: p0Screen[1] });
      expect((host.dragging as DragState)?.kind).toBe('waypoint');
      expect(fake.canvas.style.cursor).toBe('grabbing');

      const midX = (p0Screen[0] + targetScreen[0]) * 0.5;
      const midY = (p0Screen[1] + targetScreen[1]) * 0.5;
      fake.canvas.emit('pointermove', { clientX: midX, clientY: midY });
      fake.canvas.emit('pointermove', { clientX: targetScreen[0], clientY: targetScreen[1] });
      fake.canvas.emit('pointerup', { button: 0, clientX: targetScreen[0], clientY: targetScreen[1] });

      expect(host.dragging).toBeNull();
      expect(pickAt).not.toHaveBeenCalled();
      expect(moves).toHaveLength(3);
      expect(moves[0]!.finished).toBe(false);
      expect(moves[1]!.finished).toBe(false);
      expect(moves[2]!.finished).toBe(true);

      const expectedRay = computeScreenRay(camera, false, targetScreen[0], targetScreen[1], w, h);
      const expectedSnapped = projectRayToHorizontalPlane(expectedRay.eye, expectedRay.dir, 1, originalPoint, 0.5);
      expect(moves[2]!.worldPos).toEqual(expectedSnapped);
      expect(expectedSnapped).toEqual([3, 1, 2]);

      const afterDrag = store.activeDoc.nodes['wp-drag']!.components[0] as WaypointPathComponent;
      expect(afterDrag.points[0]).toEqual([3, 1, 2]);

      // A single undo reverts the entire multi-move drag back to the original point.
      expect(store.undo()).toBe(true);
      const afterUndo = store.activeDoc.nodes['wp-drag']!.components[0] as WaypointPathComponent;
      expect(afterUndo.points[0]).toEqual(originalPoint);
    } finally {
      if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});
