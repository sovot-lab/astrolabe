import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyTerrainBrush,
  createFlatTerrainData,
  decodeTextureRecordRgba,
  parsePalette,
  sampleTerrainHeight,
} from '@astrolabe/core';
import {
  applyTerrainSplatBrush,
  DEFAULT_SPLAT_PALETTE,
  extractGlbTextures,
  generateScatterPlacements,
  NATURE_SCATTER_PRESETS,
} from '../src/index.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';

function padTo4(bytes: Uint8Array, padByte: number): Uint8Array {
  const rem = bytes.byteLength % 4;
  if (rem === 0) return bytes;
  const out = new Uint8Array(bytes.byteLength + (4 - rem));
  out.set(bytes);
  out.fill(padByte, bytes.byteLength);
  return out;
}

function buildSyntheticGlb(json: Record<string, unknown>, binPayload?: Uint8Array): Uint8Array {
  const jsonBytes = padTo4(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const binBytes = binPayload ? padTo4(binPayload, 0x00) : null;
  const totalLength = 12 + 8 + jsonBytes.byteLength + (binBytes ? 8 + binBytes.byteLength : 0);
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);

  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);

  let offset = 12;
  view.setUint32(offset, jsonBytes.byteLength, true);
  view.setUint32(offset + 4, 0x4e4f534a, true); // 'JSON'
  out.set(jsonBytes, offset + 8);
  offset += 8 + jsonBytes.byteLength;

  if (binBytes) {
    view.setUint32(offset, binBytes.byteLength, true);
    view.setUint32(offset + 4, 0x004e4942, true); // 'BIN\0'
    out.set(binBytes, offset + 8);
  }
  return out;
}

describe('Wave E terrain tools and GLB texture extraction', () => {
  it('exposes six unique authentic ARENA2 ground splat presets', () => {
    expect(DEFAULT_SPLAT_PALETTE).toHaveLength(6);
    expect(DEFAULT_SPLAT_PALETTE.map((entry) => entry.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(DEFAULT_SPLAT_PALETTE.map((entry) => entry.name)).toEqual([
      'Grass',
      'Dirt',
      'Road',
      'Rock',
      'Snow',
      'Sand',
    ]);

    const palFile = ARENA2_DIR ? path.join(ARENA2_DIR, 'ART_PAL.COL') : '';
    const palette = palFile && fs.existsSync(palFile) ? parsePalette(new Uint8Array(fs.readFileSync(palFile))) : null;

    const texKeys = new Set<string>();
    for (const entry of DEFAULT_SPLAT_PALETTE) {
      const [archive, record] = entry.dfTexture;
      expect(record).toBeGreaterThanOrEqual(0);
      expect(record).toBeLessThanOrEqual(55);
      expect(entry.tileMeters).toBeGreaterThan(0);
      for (const ch of entry.fallbackColor) {
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(255);
      }
      texKeys.add(`${archive}:${record}`);

      const archiveFile = ARENA2_DIR ? path.join(ARENA2_DIR, `TEXTURE.${String(archive).padStart(3, '0')}`) : '';
      if (archiveFile && fs.existsSync(archiveFile) && palette) {
        const bytes = new Uint8Array(fs.readFileSync(archiveFile));
        const frame = decodeTextureRecordRgba(bytes, record, {
          archive,
          palette,
          transparentZero: false,
        });
        expect(frame.width).toBe(64);
        expect(frame.height).toBe(64);

        // Verify dry terrain splats contain no blue water/puddle pixels.
        const pixelCount = frame.width * frame.height;
        let bluePuddle = 0;
        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        for (let i = 0; i < pixelCount; i++) {
          const r = frame.rgba[i * 4]!;
          const g = frame.rgba[i * 4 + 1]!;
          const b = frame.rgba[i * 4 + 2]!;
          rSum += r;
          gSum += g;
          bSum += b;
          if (b > r + 20 && b > g + 10) bluePuddle++;
        }
        const maxBluePct = entry.name === 'Snow' ? 0.01 : 0;
        expect(bluePuddle / pixelCount).toBeLessThanOrEqual(maxBluePct);
        expect(Math.abs(Math.round(rSum / pixelCount) - entry.fallbackColor[0])).toBeLessThanOrEqual(2);
        expect(Math.abs(Math.round(gSum / pixelCount) - entry.fallbackColor[1])).toBeLessThanOrEqual(2);
        expect(Math.abs(Math.round(bSum / pixelCount) - entry.fallbackColor[2])).toBeLessThanOrEqual(2);
      }
    }
    expect(texKeys.size).toBe(6);
  });

  it('exposes trees, bushes, and rocks scatter presets referencing non-empty TEXTURE.504 records', () => {
    expect(NATURE_SCATTER_PRESETS.map((preset) => preset.id)).toEqual(['trees', 'bushes', 'rocks']);
    const archive504 = ARENA2_DIR ? path.join(ARENA2_DIR, 'TEXTURE.504') : '';
    const buf504 = archive504 && fs.existsSync(archive504) ? fs.readFileSync(archive504) : null;
    const count504 = buf504 ? buf504.readUInt16LE(0) : 32;

    for (const preset of NATURE_SCATTER_PRESETS) {
      expect(preset.textureArchive).toBe(504);
      expect(preset.textureRecords.length).toBeGreaterThan(0);
      expect(new Set(preset.textureRecords).size).toBe(preset.textureRecords.length);
      expect(preset.scaleRange[0]).toBeGreaterThan(0);
      expect(preset.scaleRange[1]).toBeGreaterThanOrEqual(preset.scaleRange[0]);
      expect(preset.minSpacingM).toBeGreaterThan(0);

      for (const rec of preset.textureRecords) {
        expect(rec).toBeGreaterThan(0);
        expect(rec).toBeLessThan(count504);
        if (buf504) {
          const recPos = buf504.readUInt32LE(26 + rec * 20 + 2);
          const w = buf504.readUInt16LE(recPos + 4);
          const h = buf504.readUInt16LE(recPos + 6);
          expect(w).toBeGreaterThan(2);
          expect(h).toBeGreaterThan(2);
        }
      }
    }
  });

  it('paints splat cells immutably with clamping and accurate modifiedCells count', () => {
    const base = createFlatTerrainData(9, 9, 2, 0);
    const origin: [number, number] = [-8, -8];

    // Radius 2.1m at center (0,0) on 2m grid hits (0,0) plus 4 cardinal neighbors = 5 cells.
    const painted = applyTerrainSplatBrush(base, 0, 0, origin, { splatIndex: 3, radiusM: 2.1 });
    expect(painted.modifiedCells).toBe(5);
    expect(painted.data.splats[4 * 9 + 4]).toBe(3);
    expect(base.splats[4 * 9 + 4]).toBe(0);
    expect(painted.data.splats).not.toBe(base.splats);
    expect(painted.data.heights).not.toBe(base.heights);

    // Repainting the same index modifies zero cells.
    const repainted = applyTerrainSplatBrush(painted.data, 0, 0, origin, { splatIndex: 3, radiusM: 2.1 });
    expect(repainted.modifiedCells).toBe(0);

    // Clamps high, negative, and non-finite splat indices into 0..15.
    const high = applyTerrainSplatBrush(base, 0, 0, origin, { splatIndex: 42, radiusM: 0.5 });
    expect(high.modifiedCells).toBe(1);
    expect(high.data.splats[4 * 9 + 4]).toBe(15);

    const low = applyTerrainSplatBrush(high.data, 0, 0, origin, { splatIndex: -7, radiusM: 0.5 });
    expect(low.modifiedCells).toBe(1);
    expect(low.data.splats[4 * 9 + 4]).toBe(0);

    const nonFinite = applyTerrainSplatBrush(high.data, 0, 0, origin, { splatIndex: Number.NaN, radiusM: 0.5 });
    expect(nonFinite.modifiedCells).toBe(1);
    expect(nonFinite.data.splats[4 * 9 + 4]).toBe(0);
  });

  it('generates deterministic, spaced, bounded, and height-snapped scatter placements', () => {
    const flat = createFlatTerrainData(21, 21, 2, 0);
    const origin: [number, number] = [-20, -20];
    const mound = applyTerrainBrush(flat, 0, 0, origin, {
      mode: 'raise',
      radiusM: 12,
      strength: 3.5,
    }).data;

    const opts = {
      preset: 'trees' as const,
      radiusM: 14,
      count: 10,
      minSpacingM: 4,
      seed: 90210,
    };
    const first = generateScatterPlacements(mound, origin, 0, 0, opts);
    const second = generateScatterPlacements(mound, origin, 0, 0, opts);
    const differentSeed = generateScatterPlacements(mound, origin, 0, 0, { ...opts, seed: 12345 });

    expect(first).toEqual(second);
    expect(first.length).toBe(10);
    expect(first.map((p) => p.position)).not.toEqual(differentSeed.map((p) => p.position));

    let maxY = 0;
    for (let i = 0; i < first.length; i++) {
      const a = first[i]!;
      const [x, y, z] = a.position;
      expect(y).toBeCloseTo(sampleTerrainHeight(mound, x, z, origin), 5);
      maxY = Math.max(maxY, y);
      expect(a.textureArchive).toBe(504);
      expect(a.yawDeg).toBeGreaterThanOrEqual(0);
      expect(a.yawDeg).toBeLessThan(360);
      for (let j = i + 1; j < first.length; j++) {
        const b = first[j]!;
        expect(Math.hypot(x - b.position[0], z - b.position[2])).toBeGreaterThanOrEqual(4 - 1e-6);
      }
    }
    expect(maxY).toBeGreaterThan(0.5);

    // Clamps points centered outside the terrain edge to [origin, origin + (grid - 1) * cellSize].
    const clamped = generateScatterPlacements(mound, origin, 20, 20, {
      preset: 'rocks',
      radiusM: 12,
      count: 8,
      minSpacingM: 1.5,
      seed: 77,
      textureArchive: 506,
      textureRecords: [3, 4],
    });
    expect(clamped.length).toBeGreaterThan(0);
    for (const p of clamped) {
      expect(p.position[0]).toBeGreaterThanOrEqual(-20);
      expect(p.position[0]).toBeLessThanOrEqual(20);
      expect(p.position[2]).toBeGreaterThanOrEqual(-20);
      expect(p.position[2]).toBeLessThanOrEqual(20);
      expect(p.textureArchive).toBe(506);
      expect([3, 4]).toContain(p.textureRecord);
    }
  });

  it('extracts embedded base-color PNG slices from a synthetic GLB and copies bytes out', () => {
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ]);
    const unsupportedBytes = new Uint8Array([0x42, 0x4d, 0x00, 0x00]);
    const bin = new Uint8Array(pngBytes.byteLength + unsupportedBytes.byteLength);
    bin.set(pngBytes, 0);
    bin.set(unsupportedBytes, pngBytes.byteLength);

    const glb = buildSyntheticGlb(
      {
        asset: { version: '2.0' },
        materials: [
          {
            name: 'WallMat',
            pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
          },
          {
            name: 'BmpMat',
            pbrMetallicRoughness: { baseColorTexture: { index: 1 } },
          },
          {
            name: 'OutOfBoundsMat',
            pbrMetallicRoughness: { baseColorTexture: { index: 2 } },
          },
        ],
        textures: [{ source: 0 }, { source: 1 }, { source: 2 }],
        images: [
          { bufferView: 0, mimeType: 'image/png', name: 'wall-albedo' },
          { bufferView: 1, mimeType: 'image/bmp' },
          { bufferView: 2, mimeType: 'image/jpeg' },
        ],
        bufferViews: [
          { buffer: 0, byteOffset: 0, byteLength: pngBytes.byteLength },
          { buffer: 0, byteOffset: pngBytes.byteLength, byteLength: unsupportedBytes.byteLength },
          { buffer: 0, byteOffset: 0, byteLength: 9999 },
        ],
      },
      bin,
    );

    const extracted = extractGlbTextures(glb);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]!.materialIndex).toBe(0);
    expect(extracted[0]!.mime).toBe('image/png');
    expect(extracted[0]!.name).toBe('wall-albedo');
    expect(Array.from(extracted[0]!.bytes)).toEqual(Array.from(pngBytes));

    // Returned slice must be an independent copy, not a view aliasing the input GLB.
    glb.fill(0xff);
    expect(Array.from(extracted[0]!.bytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  it('returns empty arrays gracefully for non-GLB, truncated, or untextured inputs', () => {
    expect(extractGlbTextures(new Uint8Array())).toEqual([]);
    expect(extractGlbTextures(new Uint8Array([1, 2, 3, 4]))).toEqual([]);
    expect(extractGlbTextures(new TextEncoder().encode('not a glb binary file at all'))).toEqual([]);

    const untextured = buildSyntheticGlb({
      asset: { version: '2.0' },
      materials: [{ name: 'Plain' }],
    });
    expect(extractGlbTextures(untextured)).toEqual([]);

    // Valid header claiming a longer length than buffer.
    const truncated = new Uint8Array(24);
    const tv = new DataView(truncated.buffer);
    tv.setUint32(0, 0x46546c67, true);
    tv.setUint32(4, 2, true);
    tv.setUint32(8, 256, true);
    expect(extractGlbTextures(truncated)).toEqual([]);

    // Embedded bufferView image with no materials referencing baseColorTexture returns [].
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const unreferenced = buildSyntheticGlb(
      {
        asset: { version: '2.0' },
        images: [{ bufferView: 0, mimeType: 'image/png' }],
        bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: png.byteLength }],
      },
      png,
    );
    expect(extractGlbTextures(unreferenced)).toEqual([]);
  });
});
