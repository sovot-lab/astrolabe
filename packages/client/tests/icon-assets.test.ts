import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(__dirname, '../../..');
const buildDir = path.join(repoRoot, 'packages/desktop/build');

describe('Astrolabe hybrid icon, packaging, and favicon integrity', () => {
  it('stores detail and small LOD groups in icon.svg without legacy clashing colors', () => {
    const svg = fs.readFileSync(path.join(buildDir, 'icon.svg'), 'utf8');
    expect(svg).toContain('class="detail"');
    expect(svg).toContain('class="small"');
    expect(svg).not.toContain('#ff8c44');
    expect(svg).not.toContain('#55d4ff');
  });

  it('ships a 512x512 icon.png matching PNG IHDR header dimensions', () => {
    const png = fs.readFileSync(path.join(buildDir, 'icon.png'));
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(512);
    expect(png.readUInt32BE(20)).toBe(512);
  });

  it('ships icon.ico containing all nine expected Windows scaling frames', () => {
    const ico = fs.readFileSync(path.join(buildDir, 'icon.ico'));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    expect(count).toBe(9);
    const sizes: number[] = [];
    for (let i = 0; i < count; i++) {
      const offset = 6 + i * 16;
      const w = ico.readUInt8(offset);
      const h = ico.readUInt8(offset + 1);
      expect(w).toBe(h);
      sizes.push(w === 0 ? 256 : w);
    }
    expect(sizes).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256]);
  });

  it('bundles and unpacks icon.ico and icon.png in electron-builder config', () => {
    const cfg = require(path.join(repoRoot, 'packages/desktop/electron-builder.config.cjs'));
    expect(cfg.files).toContain('build/icon.ico');
    expect(cfg.files).toContain('build/icon.png');
    expect(cfg.asarUnpack).toContain('build/icon.ico');
    expect(cfg.asarUnpack).toContain('build/icon.png');
  });

  it('keeps proto.html inline favicon URL-encoded with the hybrid studio colors', () => {
    const html = fs.readFileSync(path.join(repoRoot, 'packages/client/proto.html'), 'utf8');
    const match = html.match(/href="(data:image\/svg\+xml,[^"]+)"/);
    expect(match).not.toBeNull();
    const uri = match![1]!;
    expect(uri).not.toContain('#');
    expect(uri).toContain('%23f3bc62');
    expect(uri).toContain('%2362d6ce');
  });
});
