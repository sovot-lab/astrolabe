import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { Window } from 'happy-dom';
import {
  createProceduralAssetKit,
  createTwoRoomCryptFixture,
  listAllNodes,
  parseArch3dMesh,
  parseBsaArchive,
} from '@astrolabe/core';
import { TARGET_PROFILES } from '@astrolabe/targets';
import { DUNGEON_FACE_TEXTURES } from '../src/studio/assetCatalog.ts';
import { renderAboutModal } from '../src/studio/panels/aboutModal.ts';
import {
  ALL_ICON_NAMES,
  iconForNodeKind,
  iconForStageKind,
} from '../src/studio/panels/icons.ts';
import { renderArena2OnboardingBanner } from '../src/studio/panels/onboardingBanner.ts';
import { renderStartModal } from '../src/studio/panels/startModal.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';
import {
  projectArch3dIsometric,
  renderArch3dIsometricThumbnail,
} from '../src/studio/render/archThumbRenderer.ts';
import { resolveBadgePlacement } from '../src/studio/render/hudPrimitives.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const ARCH3D_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'ARCH3D.BSA') : '';

describe('Cartographer Studio UI, SVG icons, and 3D isometric thumbnails', () => {
  it('maps every node kind and stage kind to a registered SVG icon name', () => {
    const iconSet = new Set(ALL_ICON_NAMES);
    for (const nk of [
      'block', 'room', 'mesh', 'prim', 'flat', 'light', 'encounter', 'loot',
      'npc', 'trigger', 'doorSocket', 'portal', 'spawn', 'exit', 'waypoint',
      'patrol', 'script', 'beat', 'unknown',
    ]) {
      expect(iconSet.has(iconForNodeKind(nk))).toBe(true);
    }
    for (const sk of [
      'classic_exterior', 'outdoor_parcel', 'pocket_skybox',
      'classic_rmb_interior', 'interior_shell', 'dungeon', 'unknown',
    ]) {
      expect(iconSet.has(iconForStageKind(sk))).toBe(true);
    }
  });

  it('produces valid distinct 3D isometric thumbnails for synthetic and real ARCH3D meshes', () => {
    const fallbackThumb = renderArch3dIsometricThumbnail(null, { size: 72, kitHint: 'crypt', modelId: 1 });
    expect(fallbackThumb.startsWith('data:image/')).toBe(true);

    const meshTall = {
      modelId: 90001,
      positions: [0, 0, 0, 1, 0, 0, 1, 4, 0, 0, 4, 0],
      normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
      subMeshes: [{ textureArchive: 74, textureRecord: 2, startIndex: 0, primitiveCount: 2 }],
    };
    const meshWide = {
      modelId: 90002,
      positions: [-3, 0, 0, 3, 0, 0, 3, 1, 2, -3, 1, 2],
      normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      indices: [0, 1, 2, 0, 2, 3],
      subMeshes: [{ textureArchive: 74, textureRecord: 2, startIndex: 0, primitiveCount: 2 }],
    };
    const tA = renderArch3dIsometricThumbnail(meshTall, { size: 72, kitHint: 'crypt' });
    const tB = renderArch3dIsometricThumbnail(meshWide, { size: 72, kitHint: 'crypt' });
    expect(tA.startsWith('data:image/')).toBe(true);
    expect(tB.startsWith('data:image/')).toBe(true);
    expect(tA).not.toBe(tB);

    if (ARCH3D_PATH && fs.existsSync(ARCH3D_PATH)) {
      const bsa = parseBsaArchive(new Uint8Array(fs.readFileSync(ARCH3D_PATH)));
      const recCorridor = bsa.recordById(7003);
      const recCorner = bsa.recordById(7006);
      if (recCorridor && recCorner) {
        const m1 = parseArch3dMesh(recCorridor, 7003);
        const m2 = parseArch3dMesh(recCorner, 7006);
        const p1 = projectArch3dIsometric(m1, { size: 72, kitHint: 'crypt' });
        const p2 = projectArch3dIsometric(m2, { size: 72, kitHint: 'crypt' });
        expect(p1.triangles.length).toBeGreaterThan(8);
        expect(p2.triangles.length).toBeGreaterThan(8);
        const img1 = renderArch3dIsometricThumbnail(m1, { size: 72, kitHint: 'crypt' });
        const img2 = renderArch3dIsometricThumbnail(m2, { size: 72, kitHint: 'crypt' });
        expect(img1).not.toBe(img2);
      }
    }
  });

  it('keeps DFU missing classic block diagnostic in plain language without raw snapshot jargon', async () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['fake-classic'] = {
      id: 'fake-classic',
      parentId: null,
      name: 'Preview Hall',
      kind: 'block',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'classicPin',
          blockName: 'MISSING01.RDB',
          bsaIndex: 0,
          rootIndex: 0,
          objectIndex: 0,
          mode: 'adopt',
          fields: {},
        },
      ],
    };
    doc.rootOrder.push('fake-classic');
    const res = await TARGET_PROFILES.dfu.compile(doc);
    const diag = res.diagnostics.find((d) => d.code === 'DFU_MISSING_BLOCK_SNAPSHOT');
    expect(diag).toBeDefined();
    expect(diag!.message).toContain('preview-only');
    expect(diag!.message).not.toContain('blockSnapshot');
  });

  it('keeps fixture, preset, and face swatch texture records strictly within ARENA2 bounds', () => {
    if (!ARENA2_DIR || !fs.existsSync(ARENA2_DIR)) return;
    const countCache = new Map<number, number>();
    const recordCountOf = (archive: number): number => {
      const hit = countCache.get(archive);
      if (hit !== undefined) return hit;
      const p = path.join(ARENA2_DIR, `TEXTURE.${String(archive).padStart(3, '0')}`);
      expect(fs.existsSync(p), `Missing TEXTURE file ${p}`).toBe(true);
      const count = fs.readFileSync(p).readUInt16LE(0);
      countCache.set(archive, count);
      return count;
    };

    for (const preset of createProceduralAssetKit()) {
      expect(
        preset.textureRecord,
        `Preset ${preset.id} ${preset.textureArchive}.${preset.textureRecord}`,
      ).toBeLessThan(recordCountOf(preset.textureArchive));
    }
    for (const swatch of DUNGEON_FACE_TEXTURES) {
      expect(
        swatch.record,
        `Swatch ${swatch.label} ${swatch.archive}.${swatch.record}`,
      ).toBeLessThan(recordCountOf(swatch.archive));
    }
    for (const node of listAllNodes(createTwoRoomCryptFixture())) {
      for (const comp of node.components) {
        if (comp.kind === 'prim' && comp.textureArchive !== undefined && comp.textureRecord !== undefined) {
          expect(
            comp.textureRecord,
            `Node ${node.id} ${comp.textureArchive}.${comp.textureRecord}`,
          ).toBeLessThan(recordCountOf(comp.textureArchive));
        }
      }
    }
  });

  it('nudges floating world badges clear of docked HUD cards and hides buried anchors', () => {
    const lensCard = { x: 16, y: 16, w: 260, h: 180 };
    expect(resolveBadgePlacement(640, 360, 140, 22, 1280, 676, [lensCard])).toEqual({ x: 640, y: 360 });
    expect(resolveBadgePlacement(120, 80, 140, 22, 1280, 676, [lensCard])).toBeNull();

    const nudged = resolveBadgePlacement(300, 100, 160, 22, 1280, 676, [lensCard]);
    expect(nudged).not.toBeNull();
    expect(nudged!.x - 80).toBeGreaterThanOrEqual(lensCard.x + lensCard.w + 4);
  });

  it('renders Start Screen, About modal, and ARENA2 onboarding banner without innerHTML', () => {
    const win = new Window();
    const prevDoc = globalThis.document;
    globalThis.document = win.document as unknown as Document;
    try {
      let dismissed = false;
      let syncs = 0;
      const fakeHost = {
        startModalOpen: true,
        aboutModalOpen: true,
        arena2AutoChecked: true,
        arena2BannerDismissed: false,
        target: 'dfu',
        glRenderer: 'Test WebGL2',
        assets: { connected: false },
        renderer: { walkMode: false },
        syncUi: () => { syncs++; },
        dismissArena2Banner: () => { dismissed = true; },
        createNewBlankDungeon: () => {},
        loadTwoRoomCrypt: () => {},
        handleOpenAstrolabe: async () => {},
        connectArena2: async () => false,
      } as unknown as StudioPanelHost;

      const startEl = win.document.createElement('div') as unknown as HTMLElement;
      renderStartModal(fakeHost, startEl);
      expect(startEl.hidden).toBe(false);
      expect(startEl.querySelector('#start-new-blank-btn')).not.toBeNull();
      expect(startEl.querySelector('#start-open-showcase-btn')).not.toBeNull();
      expect(startEl.querySelector('#start-open-file-btn')).not.toBeNull();
      expect(startEl.querySelector('#start-browse-classic-btn')).not.toBeNull();
      (startEl.querySelector('#start-about-btn') as HTMLElement).click();
      expect(fakeHost.startModalOpen).toBe(false);
      expect(fakeHost.aboutModalOpen).toBe(true);
      expect(syncs).toBe(1);

      const aboutEl = win.document.createElement('div') as unknown as HTMLElement;
      renderAboutModal(fakeHost, aboutEl);
      expect(aboutEl.hidden).toBe(false);
      expect(aboutEl.textContent).toContain('GNU Affero General Public License v3.0 (AGPL-3.0-only)');
      expect(aboutEl.textContent).toContain('0.1.0');

      const bannerEl = win.document.createElement('div') as unknown as HTMLElement;
      renderArena2OnboardingBanner(fakeHost, bannerEl);
      expect(bannerEl.hidden).toBe(false);
      (bannerEl.querySelector('#onboarding-dismiss-btn') as HTMLElement).click();
      expect(dismissed).toBe(true);

      fakeHost.arena2BannerDismissed = true;
      renderArena2OnboardingBanner(fakeHost, bannerEl);
      expect(bannerEl.hidden).toBe(true);
    } finally {
      globalThis.document = prevDoc;
      void win.close();
    }
  });
});
