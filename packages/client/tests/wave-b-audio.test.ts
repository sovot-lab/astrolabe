import fs from 'node:fs';
import { getViewportThemePalette } from '../src/studio/render/markerThemes.ts';
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  createTwoRoomCryptFixture,
  decodeSndToFloat32,
  type AmbientSoundComponent,
  type DocNode,
  type NamedSoundEntry,
} from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import { AssetSource } from '../src/studio/assetSource.ts';
import {
  AmbientSoundMixer,
  computeAmbientGain,
  DAGGER_SND_SAMPLE_RATE,
  playSoundPreview,
  SoundPreviewEngine,
  type SoundAssetProvider,
} from '../src/studio/audio/soundEngine.ts';
import { createSoundPickerRow } from '../src/studio/panels/soundPicker.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';
import {
  drawViewportOverlayHud,
  lookAtLH,
  mulMat4,
  perspectiveLH,
} from '../src/studio/render/overlayHud.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';

vi.mock('@astrolabe/core', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@astrolabe/core')>();
  return {
    ...mod,
    decodeSndToFloat32: vi.fn((pcm: Uint8Array) => mod.decodeSndToFloat32(pcm)),
  };
});

function withDom(run: (win: Window) => void): void {
  const win = new Window();
  const prevDoc = globalThis.document;
  globalThis.document = win.document as unknown as Document;
  try {
    run(win);
  } finally {
    globalThis.document = prevDoc;
    void win.close();
  }
}

function makeAmbientNode(
  id: string,
  pos: [number, number, number],
  sound: Partial<AmbientSoundComponent> = {},
  visible = true,
): DocNode {
  return {
    id,
    parentId: null,
    name: `Ambient ${id}`,
    kind: 'sound',
    t: pos,
    r: [0, 0, 0],
    s: [1, 1, 1],
    visible,
    components: [
      {
        kind: 'ambientSound',
        soundIndex: sound.soundIndex ?? 12,
        soundName: sound.soundName,
        radius: sound.radius ?? 10,
        volume: sound.volume ?? 0.8,
        loop: sound.loop ?? true,
      } satisfies AmbientSoundComponent,
    ],
  };
}

interface FakeVoice {
  buffer: unknown;
  loop: boolean;
  started: boolean;
  stopped: boolean;
  disconnected: boolean;
  gainNode: {
    gain: { value: number; setValueAtTime: ReturnType<typeof vi.fn>; exponentialRampToValueAtTime: ReturnType<typeof vi.fn> };
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  };
}

function installFakeAudioContext() {
  const bufferSources: FakeVoice[] = [];
  const oscillators: Array<{ type: string; started: boolean; stopped: boolean; frequency: { value: number; setValueAtTime: ReturnType<typeof vi.fn> } }> = [];
  const createBufferCalls: Array<{ channels: number; length: number; sampleRate: number }> = [];

  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    resume = vi.fn(async () => {
      this.state = 'running';
    });
    close = vi.fn(async () => undefined);

    createBuffer(channels: number, length: number, sampleRate: number) {
      createBufferCalls.push({ channels, length, sampleRate });
      const data = new Float32Array(length);
      return {
        getChannelData: () => data,
      };
    }

    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    }

    createBufferSource() {
      const voice: FakeVoice = {
        buffer: null,
        loop: false,
        started: false,
        stopped: false,
        disconnected: false,
        gainNode: this.createGain(),
      };
      bufferSources.push(voice);
      return {
        set buffer(v: unknown) {
          voice.buffer = v;
        },
        get buffer() {
          return voice.buffer;
        },
        set loop(v: boolean) {
          voice.loop = v;
        },
        get loop() {
          return voice.loop;
        },
        connect: vi.fn((node: FakeVoice['gainNode']) => {
          voice.gainNode = node;
        }),
        disconnect: vi.fn(() => {
          voice.disconnected = true;
        }),
        start: vi.fn(() => {
          voice.started = true;
        }),
        stop: vi.fn(() => {
          voice.stopped = true;
        }),
      };
    }

    createOscillator() {
      const osc = {
        type: 'sine',
        started: false,
        stopped: false,
        frequency: {
          value: 440,
          setValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn(() => {
          osc.started = true;
        }),
        stop: vi.fn(() => {
          osc.stopped = true;
        }),
      };
      oscillators.push(osc);
      return osc;
    }
  }

  const prev = (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
  (globalThis as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  return {
    bufferSources,
    oscillators,
    createBufferCalls,
    restore: () => {
      (globalThis as unknown as { AudioContext?: unknown }).AudioContext = prev;
    },
  };
}

function makeMockCanvasCtx() {
  const texts: string[] = [];
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'middle',
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 7 }),
    fillText: vi.fn((text: string) => {
      texts.push(text);
    }),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, texts };
}

afterEach(() => {
  vi.mocked(decodeSndToFloat32).mockReset();
  delete (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
});

describe('Wave B audio simulation, sound picker, and HUD markers', () => {
  it('computes ambient gain falloff and clamps edge cases', () => {
    expect(computeAmbientGain([0, 0, 0], [0, 0, 0], 10, 0.8)).toBeCloseTo(0.8);
    expect(computeAmbientGain([5, 0, 0], [0, 0, 0], 10, 0.8)).toBeCloseTo(0.4);
    expect(computeAmbientGain([10, 0, 0], [0, 0, 0], 10, 0.8)).toBe(0);
    expect(computeAmbientGain([15, 0, 0], [0, 0, 0], 10, 0.8)).toBe(0);
    expect(computeAmbientGain([0, 0, 0], [0, 0, 0], 0, 0.8)).toBe(0);
    expect(computeAmbientGain([0, 0, 0], [0, 0, 0], -5, 0.8)).toBe(0);
    expect(computeAmbientGain([0, 0, 0], [0, 0, 0], 10, 2.5)).toBe(1);
    expect(computeAmbientGain([0, 0, 0], [0, 0, 0], 10, -0.5)).toBe(0);
    expect(computeAmbientGain([0, 0, 0], [0, 0, 0], Number.NaN, 0.8)).toBe(0);
  });

  it('tracks active ambient emitters, ignores hidden/out-of-range nodes, and clears on stopAll', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['snd-near'] = makeAmbientNode('snd-near', [2, 0, 0], { soundIndex: 7, radius: 10, volume: 1.0 });
    doc.nodes['snd-mid'] = makeAmbientNode('snd-mid', [6, 0, 0], { soundIndex: 14, radius: 10, volume: 0.5 });
    doc.nodes['snd-far'] = makeAmbientNode('snd-far', [20, 0, 0], { soundIndex: 21, radius: 10, volume: 1.0 });
    doc.nodes['snd-hidden'] = makeAmbientNode('snd-hidden', [1, 0, 0], { soundIndex: 3, radius: 10, volume: 1.0 }, false);
    doc.rootOrder.push('snd-near', 'snd-mid', 'snd-far', 'snd-hidden');

    const mixer = new AmbientSoundMixer();
    mixer.update(doc, [0, 0, 0]);
    expect(mixer.activeEmitters).toHaveLength(2);
    expect(mixer.activeEmitters[0]).toMatchObject({ nodeId: 'snd-near', soundIndex: 7 });
    expect(mixer.activeEmitters[0]!.gain).toBeCloseTo(0.8);
    expect(mixer.activeEmitters[0]!.distance).toBeCloseTo(2);
    expect(mixer.activeEmitters[1]).toMatchObject({ nodeId: 'snd-mid', soundIndex: 14 });
    expect(mixer.activeEmitters[1]!.gain).toBeCloseTo(0.2);

    mixer.stopAll();
    expect(mixer.activeEmitters).toHaveLength(0);
  });

  it('drives Web Audio buffer voices and gain updates in AmbientSoundMixer when AudioContext exists', () => {
    const fake = installFakeAudioContext();
    try {
      vi.mocked(decodeSndToFloat32).mockReturnValue(new Float32Array([0.1, -0.2, 0.3, -0.4]));
      const assets: SoundAssetProvider = {
        hasSoundArchive: true,
        getSoundPcm: () => new Uint8Array([1, 2, 3, 4]),
      };
      const doc = createTwoRoomCryptFixture();
      doc.nodes['snd-a'] = makeAmbientNode('snd-a', [0, 0, 0], { soundIndex: 5, radius: 10, volume: 0.8, loop: true });
      doc.rootOrder.push('snd-a');

      const mixer = new AmbientSoundMixer();
      mixer.update(doc, [2, 0, 0], assets);
      expect(fake.createBufferCalls).toEqual([{ channels: 1, length: 4, sampleRate: DAGGER_SND_SAMPLE_RATE }]);
      expect(fake.bufferSources).toHaveLength(1);
      expect(fake.bufferSources[0]!.started).toBe(true);
      expect(fake.bufferSources[0]!.loop).toBe(true);
      expect(fake.bufferSources[0]!.gainNode.gain.value).toBeCloseTo(0.64);

      mixer.update(doc, [5, 0, 0], assets);
      expect(fake.bufferSources[0]!.gainNode.gain.value).toBeCloseTo(0.4);

      mixer.update(doc, [12, 0, 0], assets);
      expect(fake.bufferSources[0]!.stopped).toBe(true);
      expect(mixer.activeEmitters).toHaveLength(0);
      mixer.dispose();
    } finally {
      fake.restore();
    }
  });

  it('handles SoundPreviewEngine safely without AudioContext, with PCM decoding, and with chime fallback', () => {
    const missingAssets: SoundAssetProvider = {
      hasSoundArchive: false,
      getSoundPcm: () => null,
    };
    expect(playSoundPreview(3, missingAssets)).toBe(false);

    const fake = installFakeAudioContext();
    try {
      const engine = new SoundPreviewEngine();
      // Fallback chime when DAGGER.SND is not mounted.
      expect(engine.play(4, missingAssets, 0.6)).toBe(true);
      expect(fake.oscillators).toHaveLength(1);
      expect(fake.oscillators[0]!.started).toBe(true);
      expect(fake.oscillators[0]!.stopped).toBe(true);

      // Decoded PCM buffer playback at 11025 Hz.
      vi.mocked(decodeSndToFloat32).mockReturnValue(new Float32Array([0.2, 0.0, -0.2]));
      const realAssets: SoundAssetProvider = {
        hasSoundArchive: true,
        getSoundPcm: () => new Uint8Array([9, 8, 7]),
      };
      expect(engine.play(9, realAssets, 0.5)).toBe(true);
      expect(fake.createBufferCalls).toEqual([{ channels: 1, length: 3, sampleRate: DAGGER_SND_SAMPLE_RATE }]);
      expect(fake.bufferSources).toHaveLength(1);
      expect(fake.bufferSources[0]!.started).toBe(true);
      engine.dispose();
    } finally {
      fake.restore();
    }
  });

  it('exposes safe sound catalog defaults on unmounted AssetSource', () => {
    const assets = new AssetSource();
    expect(assets.hasSoundArchive).toBe(false);
    expect(Array.isArray(assets.listSoundCatalog())).toBe(true);
    expect(assets.getSoundPcm(0)).toBeNull();
    expect(assets.getSoundPcm(-1)).toBeNull();
  });

  it('renders soundPicker row with filtering, ID sync, callback, and safe preview in happy-dom', () => {
    withDom((win) => {
      const catalog: NamedSoundEntry[] = [
        { id: 3, name: 'Door Creak', category: 'door' },
        { id: 12, name: 'Torch Crackle', category: 'fire' },
        { id: 19, name: 'Water Drip', category: 'water' },
      ];
      const host = {
        assets: {
          hasSoundArchive: false,
          listSoundCatalog: (q?: string) => {
            if (!q) return catalog;
            const low = q.toLowerCase();
            return catalog.filter((e) => e.name.toLowerCase().includes(low) || e.category.includes(low));
          },
          getSoundPcm: () => null,
        },
      } as unknown as StudioPanelHost;

      const onChange = vi.fn();
      const row = createSoundPickerRow(host, {
        soundIndex: 3,
        label: 'Ambient Sound',
        idPrefix: 'test-snd',
        onChange,
      });

      const searchInput = row.querySelector('#test-snd-search') as HTMLInputElement;
      const select = row.querySelector('#test-snd-select') as HTMLSelectElement;
      const idInput = row.querySelector('#test-snd-id') as HTMLInputElement;
      const previewBtn = row.querySelector('#test-snd-preview-btn') as HTMLButtonElement;

      expect(searchInput).not.toBeNull();
      expect(select).not.toBeNull();
      expect(idInput.value).toBe('3');
      expect(previewBtn).not.toBeNull();
      expect(select.options).toHaveLength(3);

      // Filter catalog options via search input.
      searchInput.value = 'water';
      searchInput.dispatchEvent(new win.Event('input') as unknown as Event);
      expect(select.options).toHaveLength(1);
      expect(select.options[0]!.value).toBe('19');

      // Select filtered sound and verify callback + numeric ID sync.
      select.value = '19';
      select.dispatchEvent(new win.Event('change') as unknown as Event);
      expect(idInput.value).toBe('19');
      expect(onChange).toHaveBeenLastCalledWith(19, expect.any(String));

      // Edit numeric ID directly.
      idInput.value = '12';
      idInput.dispatchEvent(new win.Event('change') as unknown as Event);
      expect(onChange).toHaveBeenLastCalledWith(12, expect.any(String));

      // Preview button must not throw in headless environments without AudioContext.
      expect(() => previewBtn.click()).not.toThrow();
    });
  });

  it('updates WalkPlaytestRuntime ambientMixer on step and clears it on reset', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['snd-walk'] = makeAmbientNode('snd-walk', [0, 1.65, 0], { soundIndex: 8, radius: 12, volume: 0.75 });
    doc.rootOrder.push('snd-walk');

    const rt = new WalkPlaytestRuntime();
    const spatial = new SpatialWorld();
    const cam: CameraState = {
      target: [0, 0, 0],
      yaw: 0,
      pitch: 0,
      dist: 10,
      walkPos: [3, 1.65, 0],
      walkYaw: 0,
      walkPitch: 0,
    };

    rt.step(0.016, spatial, doc, cam);
    expect(rt.ambientMixer.activeEmitters).toHaveLength(1);
    expect(rt.ambientMixer.activeEmitters[0]!.nodeId).toBe('snd-walk');
    expect(rt.ambientMixer.activeEmitters[0]!.gain).toBeCloseTo(0.75 * (1 - 3 / 12));

    rt.reset();
    expect(rt.ambientMixer.activeEmitters).toHaveLength(0);
  });

  it('renders teal speaker rings and badges only in editor mode for visible ambientSound nodes', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['snd-vis'] = makeAmbientNode('snd-vis', [0, 0, 0], { soundIndex: 27, radius: 8, volume: 0.7 }, true);
    doc.nodes['snd-hid'] = makeAmbientNode('snd-hid', [2, 0, 0], { soundIndex: 99, radius: 8, volume: 0.7 }, false);
    doc.rootOrder.push('snd-vis', 'snd-hid');

    const baseOpts = {
      target: [0, 0, 0] as [number, number, number],
      playabilityOverlay: true,
      subSelect: 'whole' as const,
      pickedFaceTri: null,
      tool: 'select' as const,
      ghostPreview: null,
      selectedNodeId: 'snd-vis',
    };

    const editorVerts = collectOverlayLineVerts(doc, { ...baseOpts, walkMode: false });
    const walkVerts = collectOverlayLineVerts(doc, { ...baseOpts, walkMode: true });
    expect(editorVerts.length).toBeGreaterThan(walkVerts.length);

    // The speaker rings use the theme sound color and are emitted in editor mode.
    const [sr, sg, sb] = getViewportThemePalette().soundRgb;
    let foundTeal = false;
    for (let i = 0; i < editorVerts.length; i += 7) {
      if (
        Math.abs(editorVerts[i + 3]! - sr) < 0.01 &&
        Math.abs(editorVerts[i + 4]! - sg) < 0.01 &&
        Math.abs(editorVerts[i + 5]! - sb) < 0.01
      ) {
        foundTeal = true;
        break;
      }
    }
    expect(foundTeal).toBe(true);

    const view = lookAtLH([0, 3, -10], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
    const proj = perspectiveLH(Math.PI / 3, 16 / 9, 0.1, 200);
    const vp = mulMat4(proj, view);

    const editorHud = makeMockCanvasCtx();
    drawViewportOverlayHud(editorHud.ctx, doc, null, vp, 1280, 720, 1, {
      playabilityOverlay: true,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(editorHud.texts).not.toContain('Sound #27');
    expect(editorHud.texts).not.toContain('Sound #99');

    const hoveredHud = makeMockCanvasCtx();
    drawViewportOverlayHud(hoveredHud.ctx, doc, null, vp, 1280, 720, 1, {
      playabilityOverlay: true,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
      hoveredNodeId: 'snd-vis',
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(hoveredHud.texts).toContain('Sound #27');
    expect(hoveredHud.texts).not.toContain('Sound #99');

    const selectedHud = makeMockCanvasCtx();
    drawViewportOverlayHud(selectedHud.ctx, doc, null, vp, 1280, 720, 1, {
      playabilityOverlay: true,
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: 'snd-vis',
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(selectedHud.texts).toContain('Sound #27');
    expect(selectedHud.texts).not.toContain('Sound #99');

    const walkHud = makeMockCanvasCtx();
    drawViewportOverlayHud(walkHud.ctx, doc, null, vp, 1280, 720, 1, {
      playabilityOverlay: true,
      tool: 'select',
      ghostPreview: null,
      walkMode: true,
      selectedNodeId: null,
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(walkHud.texts).not.toContain('Sound #27');
  });

  it('uses zero innerHTML in owned audio modules', () => {
    const files = [
      path.resolve(__dirname, '../src/studio/audio/soundEngine.ts'),
      path.resolve(__dirname, '../src/studio/panels/soundPicker.ts'),
    ];
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `Forbidden innerHTML in ${path.basename(file)}`).not.toMatch(/\binnerHTML\b/);
    }
  });
});
