import { describe, expect, it } from 'vitest';
import { parseGlbToPoim, parseObjToPoim } from '@astrolabe/spatial';

describe('C-P2-09 OBJ negative indices', () => {
  it('resolves relative indices per face', () => {
    const obj = ['v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'f -3 -2 -1', 'v 5 0 0', 'v 6 0 0', 'v 5 1 0', 'f -3 -2 -1'].join('\n');
    const mesh = parseObjToPoim(obj);
    expect(mesh.positions.length / 3).toBe(6);
    expect([...mesh.indices]).toEqual([0, 2, 1, 3, 5, 4]);
  });
});

describe('C-P2-10 GLB accessor component types', () => {
  function glb(uv: number[]): Uint8Array {
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const uvs = new Uint16Array(uv);
    const bin = new Uint8Array(36 + 12);
    bin.set(new Uint8Array(pos.buffer), 0);
    bin.set(new Uint8Array(uvs.buffer), 36);
    const json = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ byteLength: bin.length }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 12 }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, normalized: true, count: 3, type: 'VEC2' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 } }] }],
      nodes: [{ mesh: 0 }],
    });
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

  it('reads normalized UNSIGNED_SHORT texture coordinates', () => {
    const mesh = parseGlbToPoim(glb([0, 0, 65535, 0, 0, 32768]));
    expect(mesh.uvs[2]).toBeCloseTo(1, 5);
    expect(mesh.uvs[5]).toBeCloseTo(32768 / 65535, 5);
  });
});
