import { layoutTransformGizmo, type GizmoAxis } from '../../src/studio/render/gizmoOverlay.ts';
import { lookAtLH, mulMat4, perspectiveLH } from '../../src/studio/render/overlayHud.ts';
import { projectPoint } from '../../src/studio/render/hudPrimitives.ts';
import { bindViewportInput, computeOrbitEye } from '../../src/studio/viewport/inputController.ts';
import type { WebGL2DungeonViewport } from '../../src/studio/webglViewport.ts';
import type { AstrolabeV2Shell } from '../../src/studio/app/shell.ts';
import { makeShell } from './shellHarness.ts';

export const VIEW_W = 1280;
export const VIEW_H = 720;
const FOV = (48 * Math.PI) / 180;

export type PointerEmit = (type: string, x: number, y: number, extra?: Record<string, unknown>) => void;

/** A real shell with real viewport input. There is no GL context, so only drawing is absent. */
export async function makeInputShell(): Promise<{
  shell: AstrolabeV2Shell;
  vp: WebGL2DungeonViewport;
  emit: PointerEmit;
  matrix: () => Float32Array;
  screenOf: (p: readonly [number, number, number]) => [number, number];
  gizmo: (nodeId: string, axis: GizmoAxis) => { x: number; y: number; originX: number; originY: number };
}> {
  const shell = await makeShell();
  const vp = (shell as unknown as { renderer: WebGL2DungeonViewport }).renderer;
  const canvas = vp.canvas;
  Object.defineProperty(canvas, 'clientWidth', { value: VIEW_W });
  Object.defineProperty(canvas, 'clientHeight', { value: VIEW_H });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: VIEW_W, height: VIEW_H, right: VIEW_W, bottom: VIEW_H }) as DOMRect;
  canvas.setPointerCapture = () => undefined;
  bindViewportInput(vp);
  vp.lastDoc = shell.store.activeDoc;
  vp.frameDocument(shell.store.activeDoc);
  const emit: PointerEmit = (type, x, y, extra = {}) => {
    const e = new Event(type, { cancelable: true });
    Object.assign(e, { pointerId: 1, button: 0, buttons: 1, altKey: false, ctrlKey: false, shiftKey: false, clientX: x, clientY: y, ...extra });
    canvas.dispatchEvent(e);
  };
  const matrix = () => {
    const c = computeOrbitEye(vp.camera, false);
    return mulMat4(perspectiveLH(FOV, VIEW_W / VIEW_H, 0.25, vp.farClipM), lookAtLH(c.eye, c.right, c.up, c.forward));
  };
  const screenOf = (p: readonly [number, number, number]): [number, number] => {
    const s = projectPoint([p[0], p[1], p[2]], matrix(), VIEW_W, VIEW_H)!;
    return [s[0], s[1]];
  };
  const gizmo = (nodeId: string, axis: GizmoAxis) => {
    const layout = layoutTransformGizmo(shell.store.activeDoc.nodes[nodeId]!, vp.tool, matrix(), VIEW_W, VIEW_H, FOV)!;
    vp.gizmoHits = layout.handles;
    const h = layout.handles.find((g) => g.axis === axis)!;
    return { x: h.x, y: h.y, originX: layout.origin[0], originY: layout.origin[1] };
  };
  return { shell, vp, emit, matrix, screenOf, gizmo };
}
