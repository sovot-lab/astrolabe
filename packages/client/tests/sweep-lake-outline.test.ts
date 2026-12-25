import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decodeRiversAsync, sampleRiverPixelEffect } from '../src/formats/forkGround.ts';

/** RIV1 with no reaches or falls and one lake: a 20-sample square inside a circle of radius 30. */
function lakeBin(gx: number, gy: number): Uint8Array {
  const outline = [gx - 10, gy - 10, gx + 10, gy - 10, gx + 10, gy + 10, gx - 10, gy + 10];
  const raw = new DataView(new ArrayBuffer(12 + 20 + outline.length * 4 + 4));
  raw.setUint32(8, 1, true);
  [gx, gy, 30, 50].forEach((v, i) => raw.setFloat32(12 + i * 4, v, true));
  raw.setUint32(28, outline.length / 2, true);
  outline.forEach((v, i) => raw.setFloat32(32 + i * 4, v, true));
  const body = deflateRawSync(new Uint8Array(raw.buffer));
  const out = new Uint8Array(8 + body.length);
  out.set(new TextEncoder().encode('RIV1'));
  new DataView(out.buffer).setUint32(4, raw.byteLength, true);
  out.set(body, 8);
  return out;
}

describe('fallback lake preview', () => {
  it('fills the lake outline and not its bounding circle', async () => {
    const net = (await decodeRiversAsync(lakeBin(207 * 128 + 64, (499 - 213) * 128 + 64)))!;
    const at = (lx: number, ly: number) => sampleRiverPixelEffect(net, 207, 213 + 1, lx, ly);
    expect(at(64, 64).water).toBe(true);
    expect(at(73, 73).water).toBe(true);
    expect(at(84, 64)).toMatchObject({ water: false, bankWeight: 0 });
    expect(at(76, 64).water).toBe(false);
    expect(at(76, 64).bankWeight).toBeGreaterThan(0);
  });
});
