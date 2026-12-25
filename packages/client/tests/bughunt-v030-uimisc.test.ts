// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { EditorSessionStore } from '../src/studio/app/editorSessionStore.ts';
import { StageController, type StageControllerHost } from '../src/studio/app/stageController.ts';
import { ExportController } from '../src/studio/app/exportController.ts';
import { AmbientSoundMixer, resolveProjectMusicBlob } from '../src/studio/audio/soundEngine.ts';
import * as bridge from '../src/studio/desktopBridge.ts';
import { AutosaveManager, type StorageLike } from '../src/studio/app/autosave.ts';
import type { BlobBackend } from '../src/studio/app/autosaveBlobs.ts';

function harness() {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const renderer = {
    camera: { yaw: 0, pitch: 0.4, dist: 20, target: [0, 0, 0], walkPos: [0, 1.65, 0], walkYaw: 0, walkPitch: 0 },
    subSelect: 'whole',
    sculptBrush: null as unknown,
    tool: 'select',
    walkRuntime: { setStageLiquids: vi.fn(), setAmbientZones: vi.fn(), sim: { resetForStageSwitch: vi.fn() }, setMessage: vi.fn() },
    applyStageEnvironment: vi.fn(),
    invalidateScene: vi.fn(),
    frameDocument: vi.fn(),
    render: vi.fn(),
    focusOnNode: vi.fn(),
    spatialWorld: { floorsAt: () => [], findWalkSpawn: () => ({ pos: [0, 1.65, 0] }) },
  };
  const host = {
    store,
    assets: { connected: false, activeTargetId: 'dfu', forkGround: { ensurePixelReady: vi.fn(async () => undefined) } },
    renderer,
    autosave: { scheduleSave: vi.fn(), markClean: vi.fn() },
    session,
    compileResult: null,
    inspectorOpen: true,
    libraryOpen: false,
    missingPopoverOpen: false,
    recoverySnapshot: null,
    setLastDocId: vi.fn(),
    cancelPlacement: vi.fn(),
    syncUi: vi.fn(),
    showToast: vi.fn(),
    selectNodes: (ids: string[]) => session.setSelection(ids),
  } as unknown as StageControllerHost;
  return { store, session, renderer, controller: new StageController(host) };
}

describe('bughunt v030 stage switching (C-P1-40, C-P2-38)', () => {
  it('C-P1-40: switching to a grid stage clears the active sculpt brush', () => {
    const { store, renderer, controller } = harness();
    const first = store.currentStageId;
    controller.enableSculptableLand();
    const brush = controller.getSculptBrush();
    controller.setSculptBrush({ ...brush, active: true });
    expect(renderer.sculptBrush).not.toBeNull();
    const dungeon = controller.createNewStage('dungeon', 'Grid');
    expect(store.currentStage.environment.ground.mode).not.toBe('land');
    expect(dungeon.id).not.toBe(first);
    expect(controller.getSculptBrush().active).toBe(false);
    expect(renderer.sculptBrush).toBeNull();
  });

  it('C-P1-40: the brush cannot be activated on a non-land stage', () => {
    const { renderer, controller } = harness();
    controller.setSculptBrush({ ...controller.getSculptBrush(), active: true });
    expect(controller.getSculptBrush().active).toBe(false);
    expect(renderer.sculptBrush).toBeNull();
  });

  it('C-P2-38: a pending pickTarget mode is dropped on stage switch', () => {
    const { session, controller } = harness();
    session.setMode({ kind: 'pickTarget', label: 'Test', onPicked: () => {} });
    controller.createNewStage('dungeon', 'Second');
    expect(session.modeKind).toBe('idle');
  });
});

describe('bughunt v030 native save cancel (C-P2-37)', () => {
  it('C-P2-37: a cancelled native Save dialog neither downloads nor reports success', async () => {
    vi.spyOn(bridge, 'saveAstrolabeFile').mockResolvedValue('cancelled');
    const toasts: string[] = [];
    const ctrl = new ExportController({ applyCompileResult: () => {}, showToast: (m) => void toasts.push(m), syncUi: () => {} });
    const dl = vi.spyOn(ctrl, 'downloadBlob').mockImplementation(() => {});
    const markClean = vi.fn();
    await ctrl.triggerExport('astrolabe', createTwoRoomCryptFixture(), 'dfu', {}, null, { markClean } as unknown as AutosaveManager, vi.fn());
    expect(dl).not.toHaveBeenCalled();
    expect(markClean).not.toHaveBeenCalled();
    expect(toasts.some((t) => t.startsWith('Packaged') || t.startsWith('Saved'))).toBe(false);
  });
});

describe('bughunt v030 zone music lookup (C-P2-40)', () => {
  it('C-P2-40: resolves musicTrack against project assets by label, file name, and hash', () => {
    const hash = 'a'.repeat(64);
    const bytes = new Uint8Array([1, 2, 3]);
    const blobs = { get: (h: string) => (h === hash ? bytes : undefined) };
    const doc = createTwoRoomCryptFixture();
    const assets = { [hash]: { hash, kind: 'binary' as const, byteLength: 3, label: 'theme.ogg' } };
    for (const ref of ['theme.ogg', 'theme', hash]) {
      expect(resolveProjectMusicBlob(doc, ref, blobs, assets)).toBe(bytes);
    }
    expect(resolveProjectMusicBlob(doc, 'other', blobs, assets)).toBeNull();
  });
});

describe('Follow-up regressions: StageController autosave and music cache', () => {
  it('autosaves blob-bearing terrain stages with a working blob lookup', async () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const session = new EditorSessionStore({ assetMode: 'fallback' });
    const data = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => { data.set(k, v); },
      removeItem: (k) => { data.delete(k); },
    };
    const blobBuckets = new Map<string, Record<string, Uint8Array>>();
    const backend: BlobBackend = {
      save: async (k, blobs) => { blobBuckets.set(k, { ...blobs }); },
      load: async (k) => blobBuckets.get(k) ?? {},
      clear: async (k) => { blobBuckets.delete(k); },
    };
    const toasts: string[] = [];
    const autosave = new AutosaveManager(storage, 'test.sweep.autosave', 0, 8 * 1024 * 1024, (msg) => toasts.push(msg), backend);
    const clearMusicCache = vi.fn();
    const renderer = {
      camera: { yaw: 0, pitch: 0.4, dist: 20, target: [0, 0, 0], walkPos: [0, 1.65, 0], walkYaw: 0, walkPitch: 0 },
      subSelect: 'whole',
      sculptBrush: null as unknown,
      tool: 'select',
      walkRuntime: { ambientMixer: { clearMusicCache }, setStageLiquids: vi.fn(), setAmbientZones: vi.fn(), sim: { resetForStageSwitch: vi.fn() }, setMessage: vi.fn() },
      applyStageEnvironment: vi.fn(),
      invalidateScene: vi.fn(),
      frameDocument: vi.fn(),
      render: vi.fn(),
      focusOnNode: vi.fn(),
      spatialWorld: { floorsAt: () => [], findWalkSpawn: () => ({ pos: [0, 1.65, 0] }) },
    };
    const host = {
      store,
      assets: { connected: false, activeTargetId: 'dfu', clearMissingAssets: vi.fn(), forkGround: { ensurePixelReady: vi.fn(async () => undefined) } },
      renderer,
      autosave,
      session,
      compileResult: null,
      inspectorOpen: true,
      libraryOpen: false,
      missingPopoverOpen: false,
      recoverySnapshot: null,
      setLastDocId: vi.fn(),
      cancelPlacement: vi.fn(),
      syncUi: vi.fn(),
      showToast: (m: string) => { toasts.push(m); },
      selectNodes: (ids: string[]) => session.setSelection(ids),
    } as unknown as StageControllerHost;

    const controller = new StageController(host);
    const terrainHash = controller.enableSculptableLand();
    await new Promise((resolve) => setTimeout(resolve, 25));
    await autosave.settled();

    expect(toasts.filter((t) => t.startsWith('Autosave failed'))).toEqual([]);
    expect(autosave.lastError).toBeNull();
    const recovered = autosave.readRecovery();
    expect(recovered?.project.stages[recovered.project.entryStageId]?.environment.ground.mode).toBe('land');
    const recoveredBlobs = await autosave.loadRecoveryBlobs(recovered!.project);
    expect(recoveredBlobs[terrainHash]).toEqual(store.blobs.get(terrainHash));

    controller.replaceProject(createTwoRoomCryptFixture(), 'Open next');
    expect(clearMusicCache).toHaveBeenCalledTimes(1);
  });

  it('clearMusicCache drops cached negative music lookups so a new project can resolve the track', async () => {
    const prev = (globalThis as Record<string, unknown>).AudioContext;
    const decodeAudioData = vi.fn(async () => ({ duration: 1 } as AudioBuffer));
    const node = () => ({ gain: { value: 1 }, frequency: { value: 0 }, type: 'sine', connect: () => {}, disconnect: () => {}, start: () => {}, stop: () => {}, buffer: null, loop: false });
    class StubAudioContext {
      state = 'running';
      destination = {};
      createGain = node;
      createOscillator = node;
      createBufferSource = node;
      decodeAudioData = decodeAudioData;
      resume = async () => undefined;
      close = async () => undefined;
    }
    (globalThis as Record<string, unknown>).AudioContext = StubAudioContext;
    try {
      const mixer = new AmbientSoundMixer();
      const zone = { primaryKey: 'crypt-zone', ambientSound: undefined, musicTrack: 'crypt', weight: 1, zoneKeys: ['crypt-zone'], fogOverride: null };
      const missResolver = vi.fn(async () => null);
      mixer.setZoneAudio(zone, null, missResolver);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(missResolver).toHaveBeenCalledTimes(1);

      const hitResolver = vi.fn(async () => new Uint8Array([1, 2, 3, 4]));
      mixer.setZoneAudio(zone, null, hitResolver);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(hitResolver).toHaveBeenCalledTimes(0);

      mixer.clearMusicCache();
      mixer.setZoneAudio(zone, null, hitResolver);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(hitResolver).toHaveBeenCalledTimes(1);
      expect(decodeAudioData).toHaveBeenCalledTimes(1);
      mixer.dispose();
    } finally {
      (globalThis as Record<string, unknown>).AudioContext = prev;
    }
  });
});
