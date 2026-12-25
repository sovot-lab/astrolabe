import { describe, expect, it } from 'vitest';
import { parseGlbToPoim, parseObjToPoim } from '@astrolabe/spatial';

interface Prim {
  mode?: number;
  indices?: number;
  attributes: { POSITION: number };
}

function glb(primitives: Prim[], indices: number[], patch?: (json: { bufferViews: object[]; accessors: Array<{ count: number }> }) => void): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
  const idx = new Uint16Array(indices);
  const bin = new Uint8Array(pos.byteLength + Math.ceil(idx.byteLength / 4) * 4);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const doc = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 48 }, { buffer: 0, byteOffset: 48, byteLength: idx.byteLength }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
    meshes: [{ primitives }],
    nodes: [{ mesh: 0 }],
  };
  patch?.(doc);
  const json = JSON.stringify(doc);
  const jsonBytes = new TextEncoder().encode(json + ' '.repeat((4 - (json.length % 4)) % 4));
  const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, jsonBytes.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  const o = 20 + jsonBytes.length;
  v.setUint32(o, bin.length, true);
  v.setUint32(o + 4, 0x004e4942, true);
  out.set(bin, o + 8);
  return out;
}

const prim = (mode?: number): Prim => ({ ...(mode === undefined ? {} : { mode }), indices: 1, attributes: { POSITION: 0 } });

/** Each triangle as its sorted source vertices, which ignores winding. */
const triangles = (indices: Uint32Array) => {
  const out: string[] = [];
  for (let i = 0; i < indices.length; i += 3) out.push([...indices.slice(i, i + 3)].sort().join(''));
  return out;
};

describe('OBJ texture coordinates', () => {
  it('flips v so the bottom of the image stays at the bottom', () => {
    const mesh = parseObjToPoim('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 0 0.25\nvt 1 0\nf 1/1 2/2 3/3');
    expect([...mesh.uvs]).toEqual([0, 1, 0, 0.75, 1, 1]);
  });
});

describe('OBJ faces without normals', () => {
  it('computes normals for those vertices and keeps the authored ones', () => {
    const mesh = parseObjToPoim('v 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 5\nv 1 0 5\nv 0 1 5\nvn 1 0 0\nf 1//1 2//1 3//1\nf 4 5 6');
    expect(mesh.normals[0]).toBeCloseTo(-1, 5);
    expect([...mesh.normals.slice(9, 12)].map((n) => Math.round(n) + 0)).toEqual([0, 0, 1]);
  });
});

describe('GLB primitive modes', () => {
  it('expands triangle strips and fans into triangle lists', () => {
    expect(triangles(parseGlbToPoim(glb([prim(5)], [0, 1, 2, 3])).indices)).toEqual(['012', '123']);
    expect(triangles(parseGlbToPoim(glb([prim(6)], [0, 1, 3, 2])).indices)).toEqual(['013', '023']);
  });

  it('winds strip triangles the same way as the equal list', () => {
    const strip = parseGlbToPoim(glb([prim(5)], [0, 1, 2, 3]));
    expect([...strip.normals.filter((_, i) => i % 3 === 2)].map(Math.sign)).toEqual([1, 1, 1, 1]);
  });

  it('skips points and lines, and says so when nothing else is left', () => {
    expect(parseGlbToPoim(glb([prim(1), prim()], [0, 1, 2])).positions.length).toBe(12);
    expect(() => parseGlbToPoim(glb([prim(1)], [0, 1]))).toThrow(/points and lines/);
  });
});

describe('GLB accessor bounds', () => {
  it('rejects a byteStride smaller than the element', () => {
    const bytes = glb([prim()], [0, 1, 2], (doc) => {
      Object.assign(doc.bufferViews[1]!, { byteStride: 0 });
      doc.accessors[1]!.count = 3_000_000;
    });
    expect(() => parseGlbToPoim(bytes)).toThrow(/byteStride/);
  });

  it('caps the merged index count', () => {
    const many = Array.from({ length: 6 }, () => prim());
    expect(() => parseGlbToPoim(glb(many, new Array<number>(600_000).fill(0)))).toThrow(/index limit/);
  });
});
