import { describe, expect, it } from 'vitest';
import { bytesRangeSource, TEXTURE_FORMAT, UnityTextureBundle } from '../src/formats/unityBundle/index.ts';
import { buildUnityFsBundle } from './support/unityFsFixture.ts';

/** MSB-first writer. */
class Bits {
  private readonly bits: number[] = [];
  put(value: number, count: number): this {
    for (let i = count - 1; i >= 0; i--) this.bits.push((value >> i) & 1);
    return this;
  }
  /** A Huffman model whose only symbol is 0, with a one-bit code. */
  model(): this {
    this.put(1, 14).put(19, 5);
    for (let i = 0; i < 19; i++) this.put(i === 18 ? 1 : 0, 3);
    return this.put(0, 1);
  }
  bytes(length = Math.ceil(this.bits.length / 8)): Uint8Array {
    const out = new Uint8Array(length);
    this.bits.forEach((bit, i) => {
      if (bit) out[i >> 3]! |= 0x80 >> (i & 7);
    });
    return out;
  }
}

/** A DXT1 CRN stream with one color endpoint and one selector, and `levelBytes` zero bytes of block data. */
function crn(width: number, height: number, faces: number, levelBytes: number): Uint8Array {
  const tables = new Bits().model().model().model().bytes();
  const endpoints = new Bits().model().model().put(0, 6).bytes();
  const selectors = new Bits().model().put(0, 16).bytes();
  const head = 74;
  const out = new Uint8Array(head + tables.length + endpoints.length + selectors.length + levelBytes);
  const be = (at: number, value: number, count: number) => {
    for (let i = 0; i < count; i++) out[at + i] = Math.floor(value / 256 ** (count - 1 - i)) & 255;
  };
  be(0, 0x4878, 2);
  be(12, width, 2);
  be(14, height, 2);
  out[16] = 1;
  out[17] = faces;
  let at = head;
  out.set(tables, at);
  be(65, tables.length, 2);
  be(67, at, 3);
  at += tables.length;
  out.set(endpoints, at);
  be(33, at, 3);
  be(36, endpoints.length, 3);
  be(39, 1, 2);
  at += endpoints.length;
  out.set(selectors, at);
  be(41, at, 3);
  be(44, selectors.length, 3);
  be(47, 1, 2);
  at += selectors.length;
  be(70, at, 4);
  return out;
}

async function decode(width: number, height: number, data: Uint8Array) {
  const bundle = buildUnityFsBundle({ compression: 'none', textures: [{ name: '002_0-0', format: TEXTURE_FORMAT.DXT1Crunched, width, height, data }] });
  return (await UnityTextureBundle.open(bytesRangeSource(bundle))).getDfuTexture(2, 0);
}

describe('crunched textures', () => {
  it('decodes a stream that matches its Texture2D', async () => {
    const out = await decode(16, 16, crn(16, 16, 1, 8));
    expect([out!.width, out!.height, out!.rgba.length]).toEqual([16, 16, 1024]);
  });

  it('rejects a header that disagrees with the Texture2D size', async () => {
    await expect(decode(4, 4, crn(16, 16, 1, 8))).rejects.toThrow(/16x16/);
  });

  it('rejects dimensions above the cap', async () => {
    await expect(decode(16384, 16384, crn(16384, 16384, 1, 8))).rejects.toThrow(/too large/);
  });

  it('stops when the level data runs out', async () => {
    await expect(decode(1024, 1024, crn(1024, 1024, 1, 8))).rejects.toThrow(/truncated/);
  });

  it('leaves faces after the first unread', async () => {
    const out = await decode(16, 16, crn(16, 16, 255, 8));
    expect(out!.rgba.length).toBe(1024);
  });
});
