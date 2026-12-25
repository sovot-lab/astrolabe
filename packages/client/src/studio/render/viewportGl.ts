import { el } from '../app/dom.ts';
import type { AssetSource } from '../assetSource.ts';
import { createBlueprintGhostCache, type BlueprintGhostCache } from './blueprintGhost.ts';
import { ViewportGizmoPass } from './gizmoPass.ts';
import { queryBillboardUniforms, queryMeshUniforms, type BillboardUniforms, type MeshUniforms } from './gpuResources.ts';
import { SceneGpuCache } from './sceneCache.ts';
import { FS_BILLBOARD, FS_LINE, FS_MESH, linkProgram, VS_BILLBOARD, VS_LINE, VS_MESH } from './shaders.ts';
import { SkyPassRenderer } from './skyPass.ts';

/** Everything the viewport holds on the GPU. A restored context needs all of it built again. */
export interface ViewportGl {
  gl: WebGL2RenderingContext;
  meshProg: WebGLProgram;
  uLoc: MeshUniforms;
  bbProg: WebGLProgram;
  bbLoc: BillboardUniforms;
  lineProg: WebGLProgram;
  lineVpLoc: WebGLUniformLocation | null;
  lineVao: WebGLVertexArrayObject;
  lineVbo: WebGLBuffer;
  scene: SceneGpuCache;
  skyPass: SkyPassRenderer;
  gizmoPass: ViewportGizmoPass | null;
  blueprintCache: BlueprintGhostCache;
}

export function createViewportGl(gl: WebGL2RenderingContext, assets: AssetSource, onTextureReady: () => void): ViewportGl {
  const meshProg = linkProgram(gl, VS_MESH, FS_MESH);
  const bbProg = linkProgram(gl, VS_BILLBOARD, FS_BILLBOARD);
  const lineProg = linkProgram(gl, VS_LINE, FS_LINE);
  return {
    gl,
    meshProg,
    uLoc: queryMeshUniforms(gl, meshProg),
    bbProg,
    bbLoc: queryBillboardUniforms(gl, bbProg),
    lineProg,
    lineVpLoc: gl.getUniformLocation(lineProg, 'uViewProj'),
    lineVao: gl.createVertexArray()!,
    lineVbo: gl.createBuffer()!,
    scene: new SceneGpuCache(gl, assets, onTextureReady),
    skyPass: new SkyPassRenderer(gl),
    gizmoPass: ViewportGizmoPass.tryCreate(gl),
    blueprintCache: createBlueprintGhostCache(),
  };
}

export function disposeViewportGl(res: ViewportGl): void {
  const { gl } = res;
  res.scene.dispose();
  res.skyPass.dispose(gl);
  res.gizmoPass?.dispose();
  gl.deleteVertexArray(res.lineVao);
  gl.deleteBuffer(res.lineVbo);
  gl.deleteProgram(res.meshProg);
  gl.deleteProgram(res.bbProg);
  gl.deleteProgram(res.lineProg);
}

export function rendererName(gl: WebGL2RenderingContext): string {
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

/** Reports context loss and restore. Without `preventDefault` the browser never restores the context. */
export function watchContextLoss(canvas: HTMLCanvasElement, onLost: () => void, onRestored: () => void): () => void {
  const lost = (e: Event) => {
    e.preventDefault();
    onLost();
  };
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  return () => {
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', onRestored);
  };
}

function appendNotice(host: HTMLElement, className: string, message: string): void {
  const notice = el('div', className, message);
  notice.setAttribute('role', 'alert');
  notice.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font:600 14px "Segoe UI", system-ui, -apple-system, sans-serif;color:#f1e6cf;background:#14110d;';
  host.appendChild(notice);
}

export function showWebGL2Required(canvas: HTMLCanvasElement): void {
  const host = canvas.parentElement;
  if (!host || host.querySelector('.webgl2-required')) return;
  canvas.style.visibility = 'hidden';
  appendNotice(host, 'webgl2-required', 'WebGL2 required: Astrolabe cannot draw the 3D view on this device. Update your graphics driver or browser and restart Astrolabe.');
}

/** Replaces the context-loss notice with `message`, or removes it when `message` is null. */
export function setContextNotice(canvas: HTMLCanvasElement, message: string | null): void {
  const host = canvas.parentElement;
  if (!host) return;
  host.querySelector('.webgl-context-lost')?.remove();
  if (message) appendNotice(host, 'webgl-context-lost', message);
}
