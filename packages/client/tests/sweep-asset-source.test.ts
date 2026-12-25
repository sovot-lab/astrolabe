// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parsePakMap, REGION_NAMES, regionAtPixel, terrainClimateAt } from '@astrolabe/core';
import { DESKTOP_BRIDGE_NAME } from '../src/platform/types.ts';
import { AssetSource } from '../src/studio/assetSource.ts';

const ARENA2 = process.env.ASTROLABE_ARENA2 ?? '';
const win = window as unknown as Record<string, unknown>;

/** A desktop bridge over an ARENA2 folder that holds two empty archives and one texture file. */
function bridge(readTexture: () => Uint8Array): void {
  const emptyBsa = new Uint8Array([0, 0, 0, 1]);
  win[DESKTOP_BRIDGE_NAME] = {
    kind: 'desktop',
    detectArena2: async () => ({ id: 'a', name: 'ARENA2' }),
    listFolder: async () => ['BLOCKS.BSA', 'ARCH3D.BSA', 'TEXTURE.120'].map((name) => ({ name, kind: 'file' })),
    readFolderFile: async (_id: string, name: string) => (name === 'TEXTURE.120' ? readTexture() : emptyBsa),
    readSettings: async () => ({}),
    writeSettings: async () => undefined,
  };
}

afterEach(() => {
  delete win[DESKTOP_BRIDGE_NAME];
});

describe('asset source', () => {
  it('reports a missing model again after the list is cleared', async () => {
    bridge(() => new Uint8Array(0));
    const assets = new AssetSource();
    expect(await assets.connectAuto()).toBe(true);
    assets.getArch3dMesh(99998);
    assets.clearMissingAssets();
    assets.getArch3dMesh(99998);
    expect(assets.getMissingAssets()).toEqual(['ARCH3D:99998']);
  });

  it('retries a texture archive after a failed read', async () => {
    let reads = 0;
    bridge(() => {
      if (++reads === 1) throw new Error('EIO');
      return new Uint8Array(64);
    });
    const assets = new AssetSource();
    await assets.connectAuto();
    await assets.getTextureRgba(120, 0, 'arena2');
    await assets.getTextureRgba(120, 0, 'arena2');
    expect(reads).toBe(2);
  });

  it('labels the swamp outpost preset with the region that holds its pixel', () => {
    const slot = new AssetSource().listNotableOverworldSlots().find((s) => s.pixelX === 566)!;
    expect(slot.label.startsWith(REGION_NAMES[slot.regionIndex]!)).toBe(true);
    expect(slot.regionIndex).toBe(48);
  });

  it.skipIf(!ARENA2)('matches every overworld preset to the region and climate maps', () => {
    const read = (name: string) => parsePakMap(new Uint8Array(fs.readFileSync(path.join(ARENA2, name))));
    const politic = read('POLITIC.PAK');
    const climate = read('CLIMATE.PAK');
    for (const s of new AssetSource().listNotableOverworldSlots()) {
      expect([s.id, regionAtPixel(politic, s.pixelX, s.pixelY), terrainClimateAt(climate, s.pixelX, s.pixelY)])
        .toEqual([s.id, s.regionIndex, s.worldClimate]);
    }
  });
});
