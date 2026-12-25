import { describe, expect, it } from 'vitest';
import type { PoimMeshData } from '@astrolabe/core';
import { parseGlbToPoim, parseObjToPoim } from '@astrolabe/spatial';

/** Right-handed source triangle facing +Z, with its long side toward +X. */
const TRI = [0, 0, 0, 2, 0, 0, 0, 3, 0];

function glb(nodes: unknown[], extra: Record<string, unknown> = {}, withNormals = true): Uint8Array {
  const bin = new Uint8Array(36 + 36 + 8);
  bin.set(new Uint8Array(new Float32Array(TRI).buffer), 0);
  bin.set(new Uint8Array(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]).buffer), 36);
  bin.set(new Uint8Array(new Uint16Array([0, 1, 2]).buffer), 72);
  const json = JSON.stringify({
    asset: { version: '2.0' },
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 36 }, { buffer: 0, byteOffset: 72, byteLength: 6 }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [{ primitives: [{ attributes: withNormals ? { POSITION: 0, NORMAL: 1 } : { POSITION: 0 }, indices: 2 }] }],
    nodes,
    ...extra,
  });
  const text = new TextEncoder().encode(json + ' '.repeat((4 - (json.length % 4)) % 4));
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, text.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  v.setUint32(20 + text.length, bin.length, true);
  v.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}

const rounded = (values: ArrayLike<number>) => Array.from(values, (x) => Math.round(x * 1000) / 1000 + 0);

/** The renderer treats a face as front-facing when its edge cross product points along the outward normal. */
function facing(mesh: PoimMeshData): number[] {
  const [a, b, c] = [...mesh.indices].slice(0, 3).map((i) => [...mesh.positions.slice(i * 3, i * 3 + 3)]) as [number[], number[], number[]];
  const u = b.map((x, k) => x - a[k]!);
  const w = c.map((x, k) => x - a[k]!);
  const cross = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
  const len = Math.hypot(...cross);
  return rounded(cross.map((x) => x / len));
}

describe('mesh import handedness', () => {
  it('mirrors X for OBJ and keeps faces outward', () => {
    const mesh = parseObjToPoim('v 0 0 0\nv 2 0 0\nv 0 3 0\nvn 0 0 1\nf 1//1 2//1 3//1');
    expect(rounded(mesh.positions)).toEqual([0, 0, 0, -2, 0, 0, 0, 3, 0]);
    expect(facing(mesh)).toEqual([0, 0, 1]);
    expect(rounded(mesh.normals.slice(0, 3))).toEqual([0, 0, 1]);
  });

  it('mirrors X for GLB and keeps faces outward', () => {
    const mesh = parseGlbToPoim(glb([{ mesh: 0 }]));
    expect(rounded(mesh.positions)).toEqual([0, 0, 0, -2, 0, 0, 0, 3, 0]);
    expect(facing(mesh)).toEqual([0, 0, 1]);
    expect(rounded(mesh.normals.slice(0, 3))).toEqual([0, 0, 1]);
  });

  it('computes outward normals when the file has none', () => {
    const mesh = parseGlbToPoim(glb([{ mesh: 0 }], {}, false));
    expect(rounded(mesh.normals.slice(0, 3))).toEqual([0, 0, 1]);
  });
});

describe('GLB node transforms', () => {
  const h = Math.SQRT1_2;

  it('applies node rotation to positions and normals', () => {
    const mesh = parseGlbToPoim(glb([{ mesh: 0, rotation: [-h, 0, 0, h] }]));
    expect(rounded(mesh.positions)).toEqual([0, 0, 0, -2, 0, 0, 0, 0, -3]);
    expect(rounded(mesh.normals.slice(0, 3))).toEqual([0, 1, 0]);
    expect(facing(mesh)).toEqual([0, 1, 0]);
  });

  it('applies a node matrix', () => {
    const mesh = parseGlbToPoim(glb([{ mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 100, 0, 0, 1] }]));
    expect(rounded(mesh.positions.slice(0, 3))).toEqual([-100, 0, 0]);
  });

  it('composes parent transforms in the active scene', () => {
    const nodes = [{ translation: [10, 0, 0], scale: [2, 2, 2], children: [1] }, { mesh: 0, translation: [1, 0, 0] }, { mesh: 0 }];
    const mesh = parseGlbToPoim(glb(nodes, { scene: 0, scenes: [{ nodes: [0] }] }));
    expect(mesh.positions.length).toBe(9);
    expect(rounded(mesh.positions)).toEqual([-12, 0, 0, -16, 0, 0, -12, 6, 0]);
  });

  it('keeps faces outward under a mirroring node', () => {
    const mesh = parseGlbToPoim(glb([{ mesh: 0, scale: [-1, 1, 1] }]));
    expect(rounded(mesh.positions)).toEqual([0, 0, 0, 2, 0, 0, 0, 3, 0]);
    expect(facing(mesh)).toEqual([0, 0, 1]);
    expect(rounded(mesh.normals.slice(0, 3))).toEqual([0, 0, 1]);
  });

  it('rejects a cyclic or very deep hierarchy', () => {
    const cyclic = [{ mesh: 0, children: [1] }, { children: [0] }];
    expect(() => parseGlbToPoim(glb(cyclic, { scenes: [{ nodes: [0] }] }))).toThrow(/cyclic or too deep/);
    const deep = Array.from({ length: 20_000 }, (_, i) => (i === 19_999 ? { mesh: 0 } : { children: [i + 1] }));
    expect(() => parseGlbToPoim(glb(deep, { scenes: [{ nodes: [0] }] }))).toThrow(/cyclic or too deep/);
  });
});
