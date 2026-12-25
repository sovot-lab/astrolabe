import { describe, expect, it } from 'vitest';
import { decodeTextureRecordRgba } from '@astrolabe/core';
import { CLASSIC_ARCH3D_PROPS } from '../src/studio/assetCatalog.ts';

function buildSyntheticRleTextureArchive(rowOffset: number, row0RunLength: number): Uint8Array {
  // Record starts at byte 64; RLE row table starts at record+28 (offset 28).
  const width = 4;
  const height = 2;
  const recStart = 64;
  const dataOffset = 28;
  const row0Start = recStart + rowOffset;
  const row1Start = row0Start + 16;
  const totalSize = Math.max(row1Start + 16, recStart + dataOffset + 16);
  const bytes = new Uint8Array(totalSize);
  const view = new DataView(bytes.buffer);

  view.setInt16(0, 1, true); // count = 1
  view.setInt32(26 + 2, recStart, true); // record[0].position = recStart

  view.setInt16(recStart + 4, width, true);
  view.setInt16(recStart + 6, height, true);
  view.setInt16(recStart + 8, 0x1108, true); // RECORD_RLE
  view.setUint32(recStart + 14, dataOffset, true);
  view.setUint16(recStart + 20, 1, true); // frameCount = 1

  // Row header 0: high unsigned offset (> 0x8000 if placed far, or exact parameterized u16) + 0x8000 RLE flag
  const rowHeaders = recStart + dataOffset;
  view.setUint16(rowHeaders + 0, rowOffset, true);
  view.setUint16(rowHeaders + 2, 0x8000, true);
  view.setUint16(rowHeaders + 4, rowOffset + 16, true);
  view.setUint16(rowHeaders + 6, 0x8000, true);

  // Row 0: short RLE width (< image width) repeating palette index 7
  view.setUint16(row0Start, row0RunLength, true);
  view.setInt16(row0Start + 2, -row0RunLength, true);
  bytes[row0Start + 4] = 7;

  // Row 1: full 4-pixel run of palette index 9 (must start at row 1 col 0, never shifted by short row 0)
  view.setUint16(row1Start, width, true);
  view.setInt16(row1Start + 2, -width, true);
  bytes[row1Start + 4] = 9;

  return bytes;
}

describe('Wave 1 client checks: RLE u16 decoding and audited classic catalog', () => {
  it('decodes RLE rowOffsets >= 0x8000 without signed wrap and starts each scanline at y * width', () => {
    const archive = buildSyntheticRleTextureArchive(0x8100, 2);
    const decoded = decodeTextureRecordRgba(archive, 0, { archive: 210, transparentZero: true });
    expect(decoded.width).toBe(4);
    expect(decoded.height).toBe(2);

    // Row 0 pixels: [7, 7, 0(transparent), 0(transparent)]
    expect(decoded.rgba[0]).toBe(7);
    expect(decoded.rgba[4]).toBe(7);
    expect(decoded.rgba[8 + 3]).toBe(0);
    expect(decoded.rgba[12 + 3]).toBe(0);

    // Row 1 pixels start cleanly at y = 1 (byte offset 4 * 4 = 16): [9, 9, 9, 9]
    expect(decoded.rgba[16]).toBe(9);
    expect(decoded.rgba[20]).toBe(9);
    expect(decoded.rgba[24]).toBe(9);
    expect(decoded.rgba[28]).toBe(9);
  });

  it('provides verified semantic labels for audited classic ARCH3D catalog entries', () => {
    const byId = new Map(CLASSIC_ARCH3D_PROPS.map((p) => [p.modelId, p]));
    expect(byId.get(41120)?.label).toBe('Pipe Organ');
    expect(byId.get(41100)?.label).toBe('Wooden Chair');
    expect(byId.get(41110)?.label).toBe('Dining Table');
    expect(byId.get(41309)?.label).toBe('Black Stone Altar');
    expect(byId.get(70300)?.label).toBe('Dungeon Exit Door');
  });
});
