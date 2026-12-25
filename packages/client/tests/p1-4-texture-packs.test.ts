// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { ForkTexturePackSpec } from '@astrolabe/targets';
import {
  TEXTURE_FORMAT,
  UnityBundleError,
  UnityTextureBundle,
  bytesRangeSource,
  textureNameCandidates,
  type RangeSource,
} from '../src/formats/unityBundle/index.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { renderTexturePackMenu, setTexturePackMenuOpen } from '../src/studio/panels/texturePackMenu.ts';
import {
  TexturePackManager,
  createTexturePackDebugApi,
  type TexturePackForkContext,
  type TexturePackIo,
} from '../src/studio/texturePackManager.ts';
import type { AppSettings } from '../src/platform/types.ts';
import { buildUnityFsBundle } from './support/unityFsFixture.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

/** In-memory IO: files keyed `folderId:relativePath`; decoded "pixels" are the file bytes, so tests read the tag back. */
function memoryIo(files: Record<string, string>, settings: AppSettings = {}) {
  const reads: string[] = [];
  const writes: AppSettings[] = [];
  let store: AppSettings = settings;
  const io: TexturePackIo = {
    readFile: async (folderId, rel) => {
      reads.push(`${folderId}:${rel}`);
      const hit = files[`${folderId}:${rel}`];
      return hit === undefined ? null : enc(hit);
    },
    statFile: async () => null,
    readRange: async () => new Uint8Array(0),
    decodePng: async (bytes) => ({ width: 1, height: 1, rgba: bytes }),
    readSettings: async () => store,
    writeSettings: async (s) => {
      store = s;
      writes.push(s);
    },
    openFolder: async () => ({ id: 'picked-dir', name: 'Picked Pack', path: null }),
    openDfmod: async () => null,
    forgetFile: async () => true,
  };
  return { io, reads, writes };
}

const BF_PACKS: ForkTexturePackSpec[] = [
  { id: 'base', label: 'Base', kind: 'index-json', path: 'art/ve/base', indexPath: 'vendor/ve.index.json', subDir: 'base', enabledByDefault: true, priority: 10, source: 'fork' },
  { id: 'snow', label: 'Snow', kind: 'loose-dir', path: 'art/snow', enabledByDefault: true, priority: 30, source: 'fork' },
  { id: 'roads', label: 'Roads', kind: 'loose-dir', path: 'art/roads', enabledByDefault: false, priority: 40, source: 'fork' },
];

const VE_INDEX = JSON.stringify({
  Pack: 'vanilla-enhanced',
  Mods: [
    { key: 'base', dir: 'base', index: { v: 1, title: 'Base', textures: [['002_0-0', 64, 64], ['002_3-0', 64, 64]] } },
    { key: 'masked-roads', dir: 'masked-roads', index: { v: 1, title: 'Roads', textures: [['002_1-0', 64, 64]] } },
  ],
});

const BF_FILES: Record<string, string> = {
  'bf:vendor/ve.index.json': VE_INDEX,
  'bf:art/ve/base/002_0-0.png': 'base-0',
  'bf:art/ve/base/002_3-0.png': 'base-3',
  'bf:art/ve/base/002_1-0.png': 'base-1-unlisted',
  'bf:art/snow/002_0-0.png': 'snow-0',
  'bf:art/snow/2_5-0.png': 'snow-5-unpadded',
  'bf:art/roads/002_0-0.png': 'roads-0',
  'picked-dir:2_7.png': 'user-7-no-frame',
  'picked-dir:002_0-0.png': 'user-0',
};

function bfContext(): TexturePackForkContext {
  return { targetId: 'bunnyfall', label: 'Bunnyfall', folderId: 'bf', folderRevision: 1, packs: BF_PACKS };
}

async function tagOf(m: TexturePackManager, archive: number, record: number): Promise<string | null> {
  const img = await m.lookup(archive, record);
  return img ? dec(img.rgba) : null;
}

describe('P1.4 TexturePackManager layering, naming, and scope keys', () => {
  it('layers fork packs by priority and honors per-pack toggles and modes', async () => {
    const { io } = memoryIo(BF_FILES);
    const m = new TexturePackManager(bfContext, io);
    await m.load();
    expect(m.getMode()).toBe('fork-default');
    expect(m.getState().activePackIds).toEqual(['snow', 'base']);
    expect(await tagOf(m, 2, 0)).toBe('snow-0');
    expect(await tagOf(m, 2, 3)).toBe('base-3');

    m.togglePack('snow', false);
    expect(m.getMode()).toBe('custom');
    expect(await tagOf(m, 2, 0)).toBe('base-0');

    m.togglePack('roads', true);
    expect(m.getState().activePackIds).toEqual(['roads', 'base']);
    expect(await tagOf(m, 2, 0)).toBe('roads-0');

    m.setMode('classic');
    expect(m.getState().activePackIds).toEqual([]);
    expect(await tagOf(m, 2, 0)).toBeNull();

    m.setMode('fork-default');
    expect(await tagOf(m, 2, 0)).toBe('snow-0');
  });

  it('uses the pack index to skip files the mod does not list', async () => {
    const { io, reads } = memoryIo(BF_FILES);
    const m = new TexturePackManager(bfContext, io);
    m.setMode('custom');
    m.togglePack('snow', false);
    expect(await tagOf(m, 2, 1)).toBeNull();
    expect(reads.filter((r) => r.startsWith('bf:art/ve/base/'))).toEqual([]);
  });

  it('matches padded and unpadded archive names, with and without the frame suffix', async () => {
    expect(textureNameCandidates(2, 5)).toEqual(['002_5-0', '2_5-0', '002_5', '2_5']);
    const { io } = memoryIo(BF_FILES);
    const m = new TexturePackManager(bfContext, io);
    expect(await tagOf(m, 2, 5)).toBe('snow-5-unpadded');
    await m.addUserFolder();
    expect(await tagOf(m, 2, 7)).toBe('user-7-no-frame');
  });

  it('puts user packs above fork packs and persists only ids and labels', async () => {
    const { io, writes } = memoryIo(BF_FILES);
    const m = new TexturePackManager(bfContext, io);
    await m.load();
    const pack = await m.addUserFolder();
    expect(pack?.id).toBe('user-picked-pack');
    expect(m.getMode()).toBe('custom');
    expect(m.getState().activePackIds[0]).toBe('user-picked-pack');
    expect(await tagOf(m, 2, 0)).toBe('user-0');
    await new Promise((r) => setTimeout(r, 0));
    const saved = writes.at(-1)?.texturePacks as { userPacks: Array<Record<string, unknown>> };
    expect(saved.userPacks).toEqual([{ id: 'user-picked-pack', label: 'Picked Pack', kind: 'loose-dir', folderId: 'picked-dir', priority: 1000 }]);

    const restored = new TexturePackManager(bfContext, memoryIo(BF_FILES, { texturePacks: saved }).io);
    await restored.load();
    expect(restored.getState().packs.find((p) => p.id === 'user-picked-pack')?.source).toBe('user');
    expect(await restored.removeUserPack('user-picked-pack')).toBe(true);
    expect(restored.getState().packs.some((p) => p.source === 'user')).toBe(false);
  });

  it('changes the texture scope key on every mode and pack switch', async () => {
    let ctx = bfContext();
    const { io } = memoryIo(BF_FILES);
    const m = new TexturePackManager(() => ctx, io);
    const keys = [m.getScopeKey()];
    const record = () => {
      const k = m.getScopeKey();
      expect(keys).not.toContain(k);
      keys.push(k);
    };
    m.setMode('custom');
    record();
    m.togglePack('roads', true);
    record();
    m.togglePack('roads', false);
    record();
    m.setMode('classic');
    record();
    m.setMode('fork-default');
    record();
    await m.addUserFolder();
    record();
    await m.removeUserPack('user-picked-pack');
    record();
    ctx = { ...ctx, folderRevision: 2 };
    record();
    ctx = { ...ctx, targetId: 'dfu', folderId: 'dfu-dir' };
    record();
  });

  it('applies overrides to sprites and keeps the ARENA2 world size', async () => {
    const assets = new AssetSource();
    const a = assets as unknown as Record<string, unknown>;
    a.folder = { id: 'arena2', name: 'ARENA2', path: null };
    a.blocksBsa = {};
    a.arch3dBsa = {};
    // One TEXTURE record, 40 x 80 texels, no scale: 1.0 m x 2.0 m in the world.
    const tex = new Uint8Array(128);
    const v = new DataView(tex.buffer);
    v.setInt16(0, 1, true);
    v.setInt32(28, 64, true);
    v.setInt16(64 + 4, 40, true);
    v.setInt16(64 + 6, 80, true);
    a.loadTextureArchive = async () => tex;
    const hiRes = { width: 128, height: 256, rgba: new Uint8Array(128 * 256 * 4).fill(77) };
    (assets.texturePacks as unknown as { io: TexturePackIo }).io = {
      ...memoryIo({}).io,
      readFile: async (folderId, rel) => (folderId === 'dfu-dir' && rel === 'Tex/210_0-0.png' ? new Uint8Array([1]) : null),
      decodePng: async () => hiRes,
    };
    assets.forkGround.attachGrantedFolder(
      'dfu',
      { id: 'dfu-dir', name: 'DFU', path: null },
      {
        targetId: 'dfu', valid: true, hasErosion: false, hasRivers: false, hasLandforms: false, hasTerrainGen: false,
        hasTextures: true, erosionRelDir: null, riversRelPath: null, texturesRelDir: 'Tex', summary: 'Textures',
        texturePacks: [{ id: 'streaming-textures', label: 'Textures', kind: 'loose-dir', path: 'Tex', priority: 100, source: 'fork' }],
      },
      'dfu',
    );
    assets.activeTargetId = 'dfu';
    const before = assets.getTextureScopeKey();
    const sprite = await assets.getTextureRgba(210, 0, 'arena2', true, 'flat');
    expect(sprite.width).toBe(128);
    expect(sprite.rgba[0]).toBe(77);
    expect(sprite.worldWidthM).toBeCloseTo(1.0);
    expect(sprite.worldHeightM).toBeCloseTo(2.0);

    assets.texturePacks.setMode('classic');
    expect(assets.getTextureScopeKey()).not.toBe(before);
    assets.activeTargetId = 'bunnyfall';
    const classicKey = assets.getTextureScopeKey();
    assets.activeTargetId = 'dfu';
    expect(assets.getTextureScopeKey()).not.toBe(classicKey);
  });

  it('exposes getState, setMode, and togglePack through the debug API', () => {
    const m = new TexturePackManager(bfContext, memoryIo(BF_FILES).io);
    const api = createTexturePackDebugApi(m);
    expect(api.setMode('classic').mode).toBe('classic');
    const s = api.togglePack('roads', true);
    expect(s.mode).toBe('custom');
    expect(s.packs.find((p) => p.id === 'roads')?.enabled).toBe(true);
    expect(() => api.togglePack('nope', true)).toThrow(/Unknown texture pack/);
    expect(api.getState().scopeKey).toBe(m.getScopeKey());
  });
});

// Texel helpers: Unity stores rows bottom-up; decoded output is top row first.
function rgbaRows(bottom: number[], top: number[]): Uint8Array {
  return Uint8Array.from([...bottom, ...bottom, ...top, ...top]);
}
function dxt1Red4x4(): Uint8Array {
  const b = new Uint8Array(8);
  const v = new DataView(b.buffer);
  v.setUint16(0, 0xf800, true);
  v.setUint16(2, 0x001f, true);
  return b;
}
function dxt5Green4x4(): Uint8Array {
  const b = new Uint8Array(16);
  b[0] = 128;
  b[1] = 128;
  const v = new DataView(b.buffer);
  v.setUint16(8, 0x07e0, true);
  v.setUint16(10, 0x0000, true);
  return b;
}

function countingSource(bytes: Uint8Array): RangeSource & { reads: number; bytesRead: number } {
  const base = bytesRangeSource(bytes);
  const src = {
    size: base.size,
    reads: 0,
    bytesRead: 0,
    async read(offset: number, length: number) {
      src.reads++;
      const out = await base.read(offset, length);
      src.bytesRead += out.length;
      return out;
    },
  };
  return src;
}

function fixtureBundle(compression: 'none' | 'lz4' | 'lz4hc', extra: { resourcePadding?: number } = {}): Uint8Array {
  return buildUnityFsBundle({
    compression,
    blockSize: 1024,
    resourcePadding: extra.resourcePadding,
    textures: [
      { name: '002_0-0', format: TEXTURE_FORMAT.RGBA32, width: 2, height: 2, data: rgbaRows([255, 0, 0, 255], [0, 0, 255, 255]) },
      { name: '2_1-0', format: TEXTURE_FORMAT.DXT1, width: 4, height: 4, data: dxt1Red4x4() },
      { name: '002_2-0', format: TEXTURE_FORMAT.DXT5, width: 4, height: 4, data: dxt5Green4x4(), stream: true },
    ],
    arrays: [
      // Four 2x2 RGBA32 layers; layer n is filled with value 10 + n.
      { name: '002-TexArray', graphicsFormat: 8, width: 2, height: 2, depth: 4, data: Uint8Array.from({ length: 64 }, (_, i) => 10 + (i >> 4)) },
    ],
  });
}

describe('P1.4 UnityFS reader over range reads', () => {
  for (const compression of ['none', 'lz4', 'lz4hc'] as const) {
    it(`lists and decodes textures from a ${compression} bundle by DFU name`, async () => {
      const bundle = await UnityTextureBundle.open(countingSource(fixtureBundle(compression)));
      expect(bundle.listTextureNames().sort()).toEqual(['002_0-0', '002_2-0', '2_1-0']);
      expect(bundle.findTextureName(2, 1)).toBe('2_1-0');
      expect(bundle.hasTexture(2, 9)).toBe(false);

      const rgba = await bundle.getDfuTexture(2, 0);
      expect(rgba?.width).toBe(2);
      expect(Array.from(rgba!.rgba.subarray(0, 4))).toEqual([0, 0, 255, 255]);
      expect(Array.from(rgba!.rgba.subarray(8, 12))).toEqual([255, 0, 0, 255]);

      const dxt1 = await bundle.getTextureByName('002_1-0.png');
      expect(Array.from(dxt1!.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);

      const dxt5 = await bundle.getDfuTexture(2, 2);
      expect(Array.from(dxt5!.rgba.subarray(0, 4))).toEqual([0, 255, 0, 128]);

      const layer = await bundle.getDfuTexture(2, 3);
      expect(layer?.rgba[0]).toBe(13);
      expect(await bundle.getDfuTexture(2, 4)).toBeNull();
    });
  }

  it('reads only the directory and object headers when opening', async () => {
    const bytes = fixtureBundle('none', { resourcePadding: 64 * 1024 });
    const src = countingSource(bytes);
    const bundle = await UnityTextureBundle.open(src);
    expect(bundle.listTextureNames()).toHaveLength(3);
    expect(src.reads).toBeGreaterThan(1);
    expect(src.bytesRead).toBeLessThan(bytes.length / 2);
  });

  it('rejects LZMA bundles with a clear message', async () => {
    for (const flags of [{ lzmaInfo: true }, { lzmaBlocks: true }]) {
      const bytes = buildUnityFsBundle({ textures: [{ name: '002_0-0', format: TEXTURE_FORMAT.RGBA32, width: 1, height: 1, data: new Uint8Array(4) }], ...flags });
      const err = await UnityTextureBundle.open(bytesRangeSource(bytes)).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnityBundleError);
      expect((err as Error).message).toMatch(/LZMA-compressed bundles are not supported/);
    }
  });

  it('serves .dfmod packs through the manager with ranged reads', async () => {
    const bytes = fixtureBundle('lz4');
    const ranges: Array<[number, number]> = [];
    const io: TexturePackIo = {
      ...memoryIo({}).io,
      statFile: async () => ({ size: bytes.length }),
      readRange: async (_ref, offset, length) => {
        ranges.push([offset, length]);
        return bytes.slice(offset, offset + length);
      },
    };
    const ctx: TexturePackForkContext = {
      targetId: 'dfu', label: 'DFU', folderId: 'dfu-dir', folderRevision: 1,
      packs: [{ id: 'dfmod-hd', label: 'HD', kind: 'dfmod', path: 'StreamingAssets/Mods/hd.dfmod', enabledByDefault: true, priority: 10, source: 'fork' }],
    };
    const m = new TexturePackManager(() => ctx, io);
    const img = await m.lookup(2, 1);
    expect(img?.width).toBe(4);
    expect(Array.from(img!.rgba.subarray(0, 4))).toEqual([255, 0, 0, 255]);
    expect(ranges.length).toBeGreaterThan(0);
  });
});

describe('P1.4 texture pack switcher (Direction 1)', () => {
  beforeEach(() => setTexturePackMenuOpen(false));

  it('renders text-only controls without innerHTML, switches modes, and toggles packs', async () => {
    const { io } = memoryIo(BF_FILES);
    const m = new TexturePackManager(bfContext, io);
    await m.addUserFolder();
    m.setMode('fork-default');
    let renders = 0;
    const host = document.createElement('div');
    const draw = () => {
      host.replaceChildren(renderTexturePackMenu({ manager: m, requestRender: () => { renders++; draw(); } }));
    };
    const innerHtmlSets: string[] = [];
    const desc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
    Object.defineProperty(Element.prototype, 'innerHTML', {
      configurable: true,
      get: desc.get,
      set(v: string) {
        innerHtmlSets.push(v);
        desc.set!.call(this, v);
      },
    });
    try {
      draw();
      const btn = host.querySelector<HTMLButtonElement>('#texture-pack-btn')!;
      expect(btn.textContent).toBe('Textures: Bunnyfall Default');
      btn.click();
      expect(renders).toBe(1);
      const pop = host.querySelector('#texture-pack-popover')!;
      expect(pop).toBeTruthy();
      expect(host.querySelectorAll('svg, img, .icon, [class*="icon"]').length).toBe(0);
      const modeLabels = [...pop.querySelectorAll<HTMLButtonElement>('[data-texture-mode]')].map((b) => b.textContent);
      expect(modeLabels).toEqual(['Classic (ARENA2)', 'Bunnyfall Default', 'Custom']);
      const badges = [...pop.querySelectorAll('.tp-badge')].map((b) => b.textContent);
      expect(badges).toContain('Fork');
      expect(badges).toContain('User');
      expect(pop.querySelector('[data-remove-texture-pack="user-picked-pack"]')).toBeTruthy();
      expect(pop.querySelector('#add-texture-folder-btn')?.textContent).toBe('Add PNG Folder');
      expect(pop.querySelector('#add-dfmod-btn')?.textContent).toBe('Add .dfmod');

      pop.querySelector<HTMLButtonElement>('[data-texture-mode="classic"]')!.click();
      expect(m.getMode()).toBe('classic');

      draw();
      const roads = host.querySelector<HTMLInputElement>('input[data-texture-pack="roads"]')!;
      expect(roads.checked).toBe(false);
      roads.checked = true;
      roads.dispatchEvent(new Event('change'));
      expect(m.getMode()).toBe('custom');
      expect(m.getState().activePackIds).toContain('roads');
    } finally {
      Object.defineProperty(Element.prototype, 'innerHTML', desc);
    }
    expect(innerHtmlSets).toEqual([]);
  });

  it('keeps Direction 1 CSS rules: 2px radius token and no backdrop filters', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(import.meta.dirname, '../src/studio/styles/topbar.css'), 'utf8');
    const tp = css.slice(css.indexOf('.tp-btn'));
    expect(tp).not.toMatch(/backdrop-filter/);
    expect(tp).toMatch(/border-radius: var\(--radius\)/);
    const tokens = fs.readFileSync(path.resolve(import.meta.dirname, '../src/studio/styles/tokens.css'), 'utf8');
    expect(tokens).toMatch(/--radius: 2px/);
    const src = fs.readFileSync(path.resolve(import.meta.dirname, '../src/studio/panels/texturePackMenu.ts'), 'utf8');
    expect(src).not.toMatch(/innerHTML|createIconButton/);
  });
});
