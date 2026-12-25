import { createBlankDungeonDocument, type AstrolabeDocument, type DocNode } from '@astrolabe/core';
import { AssetSource } from '../../src/studio/assetSource.ts';
import type { ViewportCallbacks } from '../../src/studio/viewport/types.ts';
import { WebGL2DungeonViewport } from '../../src/studio/webglViewport.ts';

export interface FakeDraw {
  kind: 'arrays' | 'elements' | 'instanced';
  count: number;
  uniforms: Record<string, unknown>;
  /** Ids of the program, vertex array, and texture bound for this draw. */
  objects: number[];
}

export interface FakeGlState {
  draws: FakeDraw[];
  bufferDataCalls: number;
  liveBuffers: Set<unknown>;
  liveVaos: Set<unknown>;
  /** Current contents of each live buffer. */
  data: Map<unknown, ArrayLike<number>>;
  /** Bytes sent from client memory by `bufferData` and `bufferSubData`. */
  uploadedBytes: number;
  /** Highest object id handed out so far. */
  lastId: number;
  /** Makes every later program link report failure. */
  linkFails: boolean;
  /** Width of each image uploaded with `texImage2D`. */
  texWidths: number[];
}

/** A WebGL2 context that records uniforms, draws, and buffer traffic and draws nothing. */
export function makeFakeGl(): { gl: WebGL2RenderingContext; state: FakeGlState } {
  const state: FakeGlState = { draws: [], bufferDataCalls: 0, liveBuffers: new Set(), liveVaos: new Set(), data: new Map(), uploadedBytes: 0, lastId: 0, linkFails: false, texWidths: [] };
  const uniforms: Record<string, unknown> = {};
  const consts = new Map<string, number>();
  let bound: unknown = null;
  let id = 1;
  const next = () => (state.lastId = id++);
  const current: Record<string, { id?: number } | undefined> = {};
  const set = (loc: string, ...v: unknown[]) => {
    if (loc) uniforms[loc] = v.length === 1 ? v[0] : v;
  };
  const copy = (loc: string, v: ArrayLike<number>) => set(loc, Array.from(v));
  const draw = (kind: FakeDraw['kind'], count: number) => state.draws.push({ kind, count, uniforms: { ...uniforms }, objects: Object.values(current).flatMap((o) => (o?.id ? [o.id] : [])) });
  const fns: Record<string, unknown> = {
    getExtension: () => null,
    getParameter: () => 'fake',
    getShaderParameter: () => true,
    getProgramParameter: () => !state.linkFails,
    getUniformLocation: (_p: unknown, name: string) => name,
    getAttribLocation: () => 0,
    createShader: () => ({}),
    createProgram: () => ({ id: next() }),
    createTexture: () => ({ id: next() }),
    createBuffer: () => {
      const b = { id: next() };
      state.liveBuffers.add(b);
      return b;
    },
    deleteBuffer: (b: unknown) => {
      state.liveBuffers.delete(b);
      state.data.delete(b);
    },
    createVertexArray: () => {
      const v = { id: next() };
      state.liveVaos.add(v);
      return v;
    },
    deleteVertexArray: (v: unknown) => state.liveVaos.delete(v),
    texImage2D: (...args: unknown[]) => void state.texWidths.push(args[3] as number),
    useProgram: (p: { id: number }) => void (current.program = p),
    bindVertexArray: (v: { id: number } | null) => void (current.vao = v ?? undefined),
    bindTexture: (_t: unknown, t: { id: number }) => void (current.texture = t),
    bindBuffer: (_t: unknown, b: unknown) => {
      bound = b;
    },
    bufferData: (_t: unknown, d: (ArrayLike<number> & ArrayBufferView) | number) => {
      state.bufferDataCalls++;
      if (typeof d !== 'number') state.uploadedBytes += d.byteLength;
      if (bound) state.data.set(bound, typeof d === 'number' ? new Float32Array(d / 4) : d);
    },
    bufferSubData: (_t: unknown, offset: number, d: Float32Array, start: number, length: number) => {
      state.uploadedBytes += length * 4;
      const next = Float32Array.from(state.data.get(bound) ?? []);
      next.set(d.subarray(start, start + length), offset / 4);
      state.data.set(bound, next);
    },
    uniform1f: set,
    uniform1i: set,
    uniform2f: set,
    uniform3f: set,
    uniform4f: set,
    uniform3fv: copy,
    uniform4fv: copy,
    uniformMatrix3fv: (loc: string, _t: unknown, v: ArrayLike<number>) => copy(loc, v),
    uniformMatrix4fv: (loc: string, _t: unknown, v: ArrayLike<number>) => copy(loc, v),
    drawArrays: (_m: unknown, _f: unknown, count: number) => draw('arrays', count),
    drawElements: (_m: unknown, count: number) => draw('elements', count),
    drawElementsInstanced: (_m: unknown, _c: unknown, _t: unknown, _o: unknown, n: number) => draw('instanced', n),
  };
  const gl = new Proxy({}, {
    get: (_t, k) => {
      const name = String(k);
      if (name in fns) return fns[name];
      if (/^[A-Z0-9_]+$/.test(name)) {
        if (!consts.has(name)) consts.set(name, 1000 + consts.size);
        return consts.get(name);
      }
      return () => undefined;
    },
  });
  return { gl: gl as WebGL2RenderingContext, state };
}

function make2d(): CanvasRenderingContext2D {
  const base: Record<string | symbol, unknown> = {
    canvas: { width: 1280, height: 720 },
    measureText: (t: string) => ({ width: t.length * 6 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    globalAlpha: 1,
  };
  return new Proxy(base, {
    get: (t, k) => (k in t ? t[k] : () => undefined),
    set: (t, k, v) => {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

/** A real viewport drawing into the fake context. */
export function makeGlViewport(assets = new AssetSource(), cb: Partial<ViewportCallbacks> = {}) {
  const { gl, state } = makeFakeGl();
  const make = (ctx: unknown) => {
    const el = document.createElement('canvas');
    Object.defineProperty(el, 'clientWidth', { value: 1280 });
    Object.defineProperty(el, 'clientHeight', { value: 720 });
    el.getContext = (() => ctx) as typeof el.getContext;
    el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 }) as DOMRect;
    el.setPointerCapture = () => undefined;
    return el;
  };
  const parent = document.createElement('div');
  const canvas = make(gl);
  const overlay = make(make2d());
  parent.append(canvas, overlay);
  document.body.append(parent);
  const vp = new WebGL2DungeonViewport(canvas, overlay, assets, { onSelect() {}, onDragDelta() {}, ...cb });
  return { vp, gl, state, canvas };
}

export function testNode(id: string, kind: string, t: [number, number, number], components: unknown[]): DocNode {
  return { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components } as unknown as DocNode;
}

export function boxPrim(size: [number, number, number] = [1, 2, 0.2]): unknown {
  return { kind: 'prim', shape: 'box', size, textureArchive: 74, textureRecord: 0 };
}

export function testDoc(nodes: DocNode[], assetMode: 'fallback' | 'arena2' = 'fallback'): AstrolabeDocument {
  const doc = createBlankDungeonDocument({ title: 'Probe' });
  doc.assetMode = assetMode;
  doc.nodes = {};
  doc.rootOrder = [];
  doc.children = {};
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}
