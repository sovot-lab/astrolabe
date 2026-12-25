import fs from 'node:fs';
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import { zoneLineVerts } from './support/overlayLines.ts';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { Window } from 'happy-dom';
import {
  createTwoRoomCryptFixture,
  defaultStageAtmosphere,
  type StageAmbientZone,
  type StageEnvironment,
} from '@astrolabe/core';
import * as simModule from '@astrolabe/simulation';
import {
  SimulationEngine,
  type ActiveAmbientZoneState,
} from '@astrolabe/simulation';

vi.mock('@astrolabe/simulation', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@astrolabe/simulation')>();
  return {
    ...mod,
    evaluateAmbientZones: vi.fn(mod.evaluateAmbientZones),
  };
});
import { SpatialWorld } from '@astrolabe/spatial';
import {
  AmbientSoundMixer,
  DAGGER_SND_SAMPLE_RATE,
  type SoundAssetProvider,
} from '../src/studio/audio/soundEngine.ts';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';
import { renderViewportFrame, type FrameRenderContext } from '../src/studio/render/frameGraph.ts';
import {
  DEFAULT_OVERLAY_FILTERS,
  drawViewportOverlayHud,
  lookAtLH,
  mulMat4,
  perspectiveLH,
  resolveAmbientZoneTint,
} from '../src/studio/render/overlayHud.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';

interface FakeBufferSource {
  buffer: unknown;
  loop: boolean;
  started: boolean;
  stopped: boolean;
  disconnected: boolean;
  gainNode: { gain: { value: number }; connect: () => void; disconnect: () => void };
  connect: () => void;
  disconnect: () => void;
  start: () => void;
  stop: () => void;
}

function installFakeAudioContext() {
  const prevAudio = (globalThis as { AudioContext?: unknown }).AudioContext;
  const prevWebkit = (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext;
  const bufferSources: FakeBufferSource[] = [];
  const createBufferCalls: Array<{ channels: number; length: number; sampleRate: number }> = [];

  class FakeAudioContext {
    state: AudioContextState = 'running';
    destination = {};
    resume = vi.fn().mockResolvedValue(undefined);
    close = vi.fn().mockResolvedValue(undefined);

    createBuffer(channels: number, length: number, sampleRate: number) {
      createBufferCalls.push({ channels, length, sampleRate });
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    }

    createGain() {
      return {
        gain: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    }

    createBufferSource() {
      const gainNode = {
        gain: { value: 1 },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      const src: FakeBufferSource = {
        buffer: null,
        loop: false,
        started: false,
        stopped: false,
        disconnected: false,
        gainNode,
        connect(target?: unknown) {
          if (target && typeof target === 'object' && 'gain' in target) {
            src.gainNode = target as FakeBufferSource['gainNode'];
          }
        },
        disconnect() {
          src.disconnected = true;
        },
        start() {
          src.started = true;
        },
        stop() {
          src.stopped = true;
        },
      };
      bufferSources.push(src);
      return src;
    }
  }

  (globalThis as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
  (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext = undefined;

  return {
    bufferSources,
    createBufferCalls,
    restore() {
      (globalThis as { AudioContext?: unknown }).AudioContext = prevAudio;
      (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext = prevWebkit;
    },
  };
}

function makeStageEnv(kind: 'dungeon' | 'outdoor_parcel', zones: StageAmbientZone[]): StageEnvironment {
  return {
    ground: { mode: 'grid' },
    liquids: [],
    atmosphere: {
      ...defaultStageAtmosphere(kind),
      ambientZones: zones,
    },
  };
}

function makeWalkCamera(pos: [number, number, number]): CameraState {
  return {
    yaw: 0,
    pitch: 0,
    dist: 12,
    target: [0, 0, 0],
    walkPos: [...pos],
    walkYaw: 0,
    walkPitch: 0,
  };
}

function collectFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFilesRecursive(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('Wave F render, audio, and walk-zone integration', () => {
  it('stores zone audio state and manages Web Audio voices in AmbientSoundMixer.setZoneAudio', () => {
    const mixerNoCtx = new AmbientSoundMixer();
    mixerNoCtx.setZoneAudio({
      zoneKeys: ['crypt_mist'],
      primaryKey: 'crypt_mist',
      weight: 1.5,
      ambientSound: 'Crypt Rumble',
      musicTrack: 'dungeon_dark.mid',
      fogOverride: null,
    });
    expect(mixerNoCtx.zoneAudio).toEqual({
      key: 'crypt_mist',
      ambientSound: 'Crypt Rumble',
      musicTrack: 'dungeon_dark.mid',
      musicMode: 'none',
      gain: 1,
    });
    mixerNoCtx.stopAll();
    expect(mixerNoCtx.zoneAudio).toEqual({ key: null, ambientSound: null, musicTrack: null, musicMode: 'none', gain: 0 });

    const fake = installFakeAudioContext();
    try {
      const requestedIds: number[] = [];
      const assets: SoundAssetProvider = {
        hasSoundArchive: true,
        getSoundPcm(id: number) {
          requestedIds.push(id);
          return new Uint8Array([128, 160, 96, 140]);
        },
      };
      const mixer = new AmbientSoundMixer();

      // Named sound match from listNamedSounds ("Crypt Rumble" -> 4).
      const namedZone: ActiveAmbientZoneState = {
        zoneKeys: ['crypt_core'],
        primaryKey: 'crypt_core',
        weight: 0.65,
        ambientSound: 'Crypt Rumble',
        musicTrack: 'crypt.mid',
        fogOverride: null,
      };
      mixer.setZoneAudio(namedZone, assets);
      expect(requestedIds).toEqual([4]);
      expect(fake.createBufferCalls).toEqual([{ channels: 1, length: 4, sampleRate: DAGGER_SND_SAMPLE_RATE }]);
      expect(fake.bufferSources).toHaveLength(1);
      expect(fake.bufferSources[0]!.loop).toBe(true);
      expect(fake.bufferSources[0]!.started).toBe(true);
      expect(fake.bufferSources[0]!.gainNode.gain.value).toBeCloseTo(0.65);

      // Staying on the same sound ID updates gain without recreating the voice.
      mixer.setZoneAudio({ ...namedZone, weight: 0.3 }, assets);
      expect(fake.bufferSources).toHaveLength(1);
      expect(fake.bufferSources[0]!.gainNode.gain.value).toBeCloseTo(0.3);

      // Switching to a numeric sound ID stops the old voice and starts a new one.
      mixer.setZoneAudio({
        zoneKeys: ['forge'],
        primaryKey: 'forge',
        weight: 0.8,
        ambientSound: '#14',
        fogOverride: null,
      }, assets);
      expect(requestedIds).toEqual([4, 14]);
      expect(fake.bufferSources[0]!.stopped).toBe(true);
      expect(fake.bufferSources).toHaveLength(2);
      expect(fake.bufferSources[1]!.gainNode.gain.value).toBeCloseTo(0.8);

      mixer.stopAll();
      expect(fake.bufferSources[1]!.stopped).toBe(true);
      expect(mixer.zoneAudio).toEqual({ key: null, ambientSound: null, musicTrack: null, musicMode: 'none', gain: 0 });
      mixer.dispose();
    } finally {
      fake.restore();
    }
  });

  it('steps ambient zones in WalkPlaytestRuntime and clears zone audio on reset', () => {
    const doc = createTwoRoomCryptFixture();
    const spatial = new SpatialWorld();
    const rt = new WalkPlaytestRuntime();
    const cam = makeWalkCamera([0, 1.65, 0]);

    const stageZones: StageAmbientZone[] = [
      { key: 'hall', shape: 'box', center: [0, 1, 0], halfExtents: [6, 4, 6], ambientSound: 'Crypt Rumble' },
    ];
    const overrideZones: StageAmbientZone[] = [
      { key: 'vault', shape: 'sphere', center: [0, 1, 0], radius: 8, ambientSound: '3' },
    ];

    const stepSpy = vi.spyOn(SimulationEngine.prototype, 'stepAmbientZones');
    const setAudioSpy = vi.spyOn(rt.ambientMixer, 'setZoneAudio');

    stepSpy.mockReturnValueOnce({
      zoneKeys: ['hall'],
      primaryKey: 'hall',
      weight: 0.9,
      ambientSound: 'Crypt Rumble',
      musicTrack: 'hall.mid',
      fogOverride: null,
    });
    rt.setAmbientZones(stageZones);
    rt.step(0.016, spatial, doc, cam);

    expect(stepSpy).toHaveBeenCalledWith(stageZones, cam.walkPos);
    expect(setAudioSpy).toHaveBeenCalledWith(
      expect.objectContaining({ primaryKey: 'hall', weight: 0.9 }),
      undefined,
      undefined,
    );
    expect(rt.ambientMixer.zoneAudio.key).toBe('hall');

    stepSpy.mockReturnValueOnce({
      zoneKeys: ['vault'],
      primaryKey: 'vault',
      weight: 0.5,
      ambientSound: '3',
      fogOverride: null,
    });
    rt.step(0.016, spatial, doc, cam, undefined, undefined, overrideZones);
    expect(stepSpy).toHaveBeenLastCalledWith(overrideZones, cam.walkPos);
    expect(rt.ambientMixer.zoneAudio.key).toBe('vault');

    rt.reset();
    expect(rt.ambientMixer.zoneAudio).toEqual({ key: null, ambientSound: null, musicTrack: null, musicMode: 'none', gain: 0 });
  });

  it('appends ambient zone wireframes and editor Zone pills only outside Walk Mode', () => {
    const boxZone: StageAmbientZone = {
      key: 'entry_hall',
      shape: 'box',
      center: [2, 1, -3],
      halfExtents: [4, 2, 3],
    };
    const sphereZone: StageAmbientZone = {
      key: 'sanctum',
      shape: 'sphere',
      center: [0, 2, 5],
      radius: 5,
    };

    const boxLines = zoneLineVerts([boxZone]);
    // 12 outer box edges with zero crosshair segments.
    expect(boxLines).toHaveLength(12 * 14);

    const sphereLines = zoneLineVerts([sphereZone]);
    // The orbit target is outside the sphere, so only its 32-segment ring draws.
    expect(sphereLines).toHaveLength(32 * 14);

    const doc = createTwoRoomCryptFixture();
    const env = makeStageEnv('outdoor_parcel', [boxZone, sphereZone]);
    const baseOpts = {
      target: [0, 0, 0] as [number, number, number],
      playabilityOverlay: false,
      overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, grid: false, links: false, patrols: false, triggers: false, markers: false },
      subSelect: 'whole' as const,
      pickedFaceTri: null,
      tool: 'select' as const,
      ghostPreview: null,
      selectedNodeId: null,
      stageEnv: env,
    };

    const editorVerts = collectOverlayLineVerts(doc, { ...baseOpts, walkMode: false });
    const walkVerts = collectOverlayLineVerts(doc, { ...baseOpts, walkMode: true });
    expect(editorVerts.length).toBe((12 + 32) * 14);
    expect(walkVerts.length).toBe(0);

    const drawnTexts: string[] = [];
    const arcCalls: Array<[number, number, number]> = [];
    const fakeCtx = {
      canvas: { width: 800, height: 600 },
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: 'left',
      textBaseline: 'alphabetic',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      beginPath: vi.fn(),
      arc: vi.fn((x: number, y: number, r: number) => {
        arcCalls.push([x, y, r]);
      }),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: (txt: string) => drawnTexts.push(txt),
    } as unknown as CanvasRenderingContext2D;

    const proj = perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450);
    const view = lookAtLH([0, 4, -14], [1, 0, 0], [0, 1, 0], [0, -0.1, 0.995]);
    const vp = mulMat4(proj, view);

    drawViewportOverlayHud(fakeCtx, doc, null, vp, 800, 600, 1, {
      ...baseOpts,
      walkMode: false,
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(drawnTexts).toContain('Zone: entry_hall');
    expect(drawnTexts).toContain('Zone: sanctum');
    // Each zone pill draws a 6px-diameter (radius 3) swatch dot.
    expect(arcCalls.filter(([, , r]) => r === 3)).toHaveLength(2);

    drawnTexts.length = 0;
    drawViewportOverlayHud(fakeCtx, doc, null, vp, 800, 600, 1, {
      ...baseOpts,
      walkMode: true,
      hoveredAxis: null,
      draggingAxis: null,
    });
    expect(drawnTexts.some((t) => t.startsWith('Zone:'))).toBe(false);
  });

  it('draws single-ring inner falloff wireframes, skips tiny inner shells, and tints from fogOverride.color', () => {
    const tintedBox: StageAmbientZone = {
      key: 'fog_box',
      shape: 'box',
      center: [0, 0, 0],
      halfExtents: [6, 3, 5],
      falloffMeters: 1.5,
      fogOverride: { mode: 'exp2', color: [0.2, 0.5, 0.8], start: 2, end: 40, density: 0.04, excludeSky: true },
    };
    const tint = resolveAmbientZoneTint(tintedBox);
    expect(tint[0]).toBeGreaterThan(0.2);
    expect(tint[1]).toBeGreaterThan(0.5);
    expect(tint[2]).toBeGreaterThan(0.8);

    const boxVerts = zoneLineVerts([tintedBox]);
    // 12 outer edges + 4 inner floor-footprint edges.
    expect(boxVerts).toHaveLength((12 + 4) * 14);
    expect(boxVerts[3]).toBeCloseTo(tint[0], 5);
    expect(boxVerts[4]).toBeCloseTo(tint[1], 5);
    expect(boxVerts[5]).toBeCloseTo(tint[2], 5);

    const tinyInnerBox: StageAmbientZone = {
      key: 'tiny_box',
      shape: 'box',
      center: [0, 0, 0],
      halfExtents: [1, 1, 1],
      falloffMeters: 0.9,
    };
    const tinyVerts = zoneLineVerts([tinyInnerBox]);
    // Inner half-extent 0.1 < 0.25, so inner floor ring is omitted.
    expect(tinyVerts).toHaveLength(12 * 14);

    const falloffSphere: StageAmbientZone = {
      key: 'fog_sphere',
      shape: 'sphere',
      center: [0, 0, 0],
      radius: 5,
      falloffMeters: 2,
    };
    const sphereVerts = zoneLineVerts([falloffSphere]);
    // Three 32-segment outer rings and one inner ring while the orbit target is inside.
    expect(sphereVerts).toHaveLength(4 * 32 * 14);
    const defaultSphere = resolveAmbientZoneTint(falloffSphere);
    expect(sphereVerts[3]).toBeCloseTo(defaultSphere[0], 5);
    expect(sphereVerts[4]).toBeCloseTo(defaultSphere[1], 5);
    expect(sphereVerts[5]).toBeCloseTo(defaultSphere[2], 5);

    const tinySphereVerts = zoneLineVerts([{ ...falloffSphere, radius: 1, falloffMeters: 0.85 }]);
    expect(tinySphereVerts).toHaveLength(3 * 32 * 14);
  });

  it('nudges Zone pills and Trigger badges clear of waypoint markers and peer badges without dropping them', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes['wp_host'] = {
      id: 'wp_host',
      parentId: null,
      name: 'Patrol Host',
      kind: 'encounter',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      visible: true,
      components: [
        { kind: 'waypointPath', points: [[0, 1.3, 0]], loop: false, speed: 2, waitSec: 0 },
      ],
    };
    doc.nodes['trig_buried'] = {
      id: 'trig_buried',
      parentId: null,
      name: 'Buried Trigger',
      kind: 'trigger',
      t: [0, 1.6, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      visible: true,
      components: [
        { kind: 'trigger', shape: 'box', halfExtents: [2.5, 1.5, 1.25], radius: 2.5, action: { kind: 'message' } },
      ],
    };
    const env = makeStageEnv('outdoor_parcel', [
      { key: 'zone_buried', shape: 'box', center: [0, 0, 0], halfExtents: [2, 2, 2] },
      { key: 'zone_a', shape: 'box', center: [0, 0.45, 0], halfExtents: [2, 2, 2] },
      { key: 'zone_b', shape: 'box', center: [0, 1.45, 0], halfExtents: [2, 2, 2] },
    ]);

    const badgeRects: Array<{ label: string; x: number; y: number; w: number; h: number }> = [];
    let lastRoundRect: { x: number; y: number; w: number; h: number } | null = null;
    const fakeCtx = {
      canvas: { width: 800, height: 600 },
      font: '',
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: 'left',
      textBaseline: 'alphabetic',
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      roundRect: vi.fn((x: number, y: number, w: number, h: number) => {
        lastRoundRect = { x, y, w, h };
      }),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText: (txt: string) => {
        if ((txt.startsWith('Zone:') || txt.startsWith('Trigger ')) && lastRoundRect) {
          badgeRects.push({ label: txt, ...lastRoundRect });
        }
      },
    } as unknown as CanvasRenderingContext2D;

    const proj = perspectiveLH((48 * Math.PI) / 180, 800 / 600, 0.25, 450);
    const view = lookAtLH([0, 2.5, -14], [1, 0, 0], [0, 1, 0], [0, 0, 1]);
    const vp = mulMat4(proj, view);

    const { waypointHits } = drawViewportOverlayHud(fakeCtx, doc, null, vp, 800, 600, 1, {
      playabilityOverlay: true,
      overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, grid: false, links: false, patrols: true, triggers: true, markers: false },
      tool: 'select',
      ghostPreview: null,
      walkMode: false,
      selectedNodeId: null,
      hoveredNodeId: 'trig_buried',
      hoveredAxis: null,
      draggingAxis: null,
      stageEnv: env,
    });

    expect(waypointHits.some((h) => h.nodeId === 'wp_host')).toBe(true);
    const zoneRects = badgeRects.filter((r) => r.label.startsWith('Zone:'));
    const triggerRects = badgeRects.filter((r) => r.label.startsWith('Trigger '));
    // All 3 Zone pills and the Trigger delta badge must be nudged clear rather than dropped.
    expect(zoneRects).toHaveLength(3);
    expect(triggerRects.some((r) => r.label.includes('12.50 m2 -> 4.00 m2'))).toBe(true);
    for (let i = 0; i < badgeRects.length; i++) {
      const a = badgeRects[i]!;
      for (const wp of waypointHits) {
        const wpBox = { x: wp.x - 13, y: wp.y - 13, w: 26, h: 26 };
        const hitsWp = a.x < wpBox.x + wpBox.w && a.x + a.w > wpBox.x && a.y < wpBox.y + wpBox.h && a.y + a.h > wpBox.y;
        expect(hitsWp, `${a.label} overlaps waypoint ${wp.nodeId}#${wp.pointIndex}`).toBe(false);
      }
      for (let j = i + 1; j < badgeRects.length; j++) {
        const b = badgeRects[j]!;
        const hitsOther = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        expect(hitsOther, `${a.label} overlaps ${b.label}`).toBe(false);
      }
    }
  });

  it('shifts WebGL2 fog uniforms during Walk Mode for outdoor and dungeon ambient zones', () => {
    const doc = createTwoRoomCryptFixture();
    const fogUniforms: { color?: number[]; density?: number } = {};
    const fakeGl = {
      COLOR_BUFFER_BIT: 1,
      DEPTH_BUFFER_BIT: 2,
      DEPTH_TEST: 3,
      BLEND: 4,
      SRC_ALPHA: 5,
      ONE_MINUS_SRC_ALPHA: 6,
      CW: 7,
      BACK: 8,
      CULL_FACE: 9,
      ARRAY_BUFFER: 10,
      DYNAMIC_DRAW: 11,
      FLOAT: 12,
      LINES: 13,
      clearColor: vi.fn(),
      clear: vi.fn(),
      enable: vi.fn(),
      disable: vi.fn(),
      blendFunc: vi.fn(),
      frontFace: vi.fn(),
      cullFace: vi.fn(),
      useProgram: vi.fn(),
      uniformMatrix4fv: vi.fn(),
      uniform3f: vi.fn((loc: unknown, x: number, y: number, z: number) => {
        if (loc === 'uFogColor') fogUniforms.color = [x, y, z];
      }),
      uniform1f: vi.fn((loc: unknown, v: number) => {
        if (loc === 'uFogDensity') fogUniforms.density = v;
      }),
      uniform1i: vi.fn(),
      uniform4fv: vi.fn(),
      depthMask: vi.fn(),
      bindVertexArray: vi.fn(),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      drawArrays: vi.fn(),
    } as unknown as WebGL2RenderingContext;

    const fakeOverlayCtx = {
      canvas: { width: 640, height: 360 },
      setTransform: vi.fn(),
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    const makeCtx = (stageKind: 'dungeon' | 'outdoor_parcel', stageEnv: StageEnvironment): FrameRenderContext => ({
      gl: fakeGl,
      meshProg: {} as WebGLProgram,
      uLoc: {
        uViewProj: 'uViewProj',
        uSunDir: 'uSunDir',
        uLightPos: 'uLightPos',
        uFogColor: 'uFogColor',
        uFogDensity: 'uFogDensity',
        uCamPos: 'uCamPos',
        uSliceEnabled: 'uSliceEnabled',
        uSliceY: 'uSliceY',
        uSliceMinY: 'uSliceMinY',
        uCutaway: 'uCutaway',
        uMinY: 'uMinY',
        uHeightSpan: 'uHeightSpan',
        uSoloBlockIdx: 'uSoloBlockIdx',
        uLightingMode: 'uLightingMode',
        uPointLightCount: 'uPointLightCount',
        uPointLightsPos: 'uPointLightsPos',
        uPointLightsCol: 'uPointLightsCol',
        uNodeOffset: 'uNodeOffset',
        uTint: 'uTint',
        uAlpha: 'uAlpha',
        uEmissive: 'uEmissive',
        uTexelUv: 'uTexelUv',
      } as unknown as FrameRenderContext['uLoc'],
      bbProg: {} as WebGLProgram,
      bbLoc: {} as FrameRenderContext['bbLoc'],
      lineProg: {} as WebGLProgram,
      lineVpLoc: null,
      lineVao: {} as WebGLVertexArrayObject,
      lineVbo: {} as WebGLBuffer,
      overlayCtx: fakeOverlayCtx,
      scene: {
        staticChunks: [],
        dynamicBatches: [],
        billboardGroups: [],
        glTextures: new Map(),
        blockIndexById: new Map(),
        overworldSlotInfo: null,
        editableBoundsInfo: null,
      } as unknown as FrameRenderContext['scene'],
      assets: {} as FrameRenderContext['assets'],
      blueprintCache: {} as FrameRenderContext['blueprintCache'],
      stageKind,
      stageEnv,
      doc,
      compile: null,
      width: 640,
      height: 360,
      farClipM: 450,
      cam: { eye: [0, 1.65, 0], right: [1, 0, 0], up: [0, 1, 0], forward: [0, 0, 1] },
      target: [0, 0, 0],
      walkPos: [0, 1.65, 0],
      walkMode: true,
      tool: 'select',
      subSelect: 'whole',
      selectedNodeId: null,
      selectedNodeIds: new Set(),
      recentAgentNodeIds: new Set(),
      hoveredAxis: null,
      draggingAxis: null,
      pickedFaceTri: null,
      ghostPreview: null,
      blueprintGhost: null,
      openSockets: [],
      activeSocketId: null,
      patrolPreview: false,
      walkAnimOffsets: new Map(),
      patrolPreviewOffsets: new Map(),
      readability: {
        sliceEnabled: false,
        sliceY: 10,
        sliceMinY: -10,
        isolateLevel: false,
        minY: 0,
        maxY: 10,
        cutaway: false,
        soloBlock: false,
        playabilityOverlay: false,
        overlayFilters: DEFAULT_OVERLAY_FILTERS,
        lightingMode: 'lit',
      },
      soloParentBlockId: null,
    });

    const dungeonEnv = makeStageEnv('dungeon', [{
      key: 'mist',
      shape: 'box',
      center: [0, 1, 0],
      halfExtents: [6, 4, 6],
      fogOverride: { mode: 'linear', color: [0.2, 0.5, 0.8], start: 2, end: 30, density: 0, excludeSky: true },
    }]);

    const clearColorSpy = fakeGl.clearColor as ReturnType<typeof vi.fn>;
    clearColorSpy.mockClear();

    // Dungeon stage with base fogDensity === 0 and linear fogOverride density === 0 -> fallback 0.035 * weight.
    const evalMock = vi.mocked(simModule.evaluateAmbientZones);
    evalMock.mockReturnValueOnce({
      zoneKeys: ['mist'],
      primaryKey: 'mist',
      weight: 0.5,
      fogOverride: { mode: 'linear', color: [0.2, 0.5, 0.8], start: 2, end: 30, density: 0, excludeSky: true },
    });
    renderViewportFrame(makeCtx('dungeon', dungeonEnv));
    expect(evalMock).toHaveBeenCalledWith(dungeonEnv.atmosphere.ambientZones, [0, 1.65, 0]);
    expect(fogUniforms.density).toBeCloseTo(0.035 * 0.5, 5);
    expect(fogUniforms.color?.[0]).toBeCloseTo(0.2, 5);
    expect(fogUniforms.color?.[1]).toBeCloseTo(0.5, 5);
    expect(fogUniforms.color?.[2]).toBeCloseTo(0.8, 5);
    // Walk Mode dungeon clearColor blends to a deep moody mist instead of raw fogColor.
    const [blendedR, blendedG, blendedB] = clearColorSpy.mock.calls.at(-1)!;
    const baseR = 0.102;
    const baseG = 0.094;
    const baseB = 0.086;
    const voidScale = 0.88;
    const mistBlend = 0.5 * Math.min(1, (0.035 * 0.5) * 14 + 0.35);
    expect(blendedR).toBeCloseTo(baseR + (0.2 * voidScale - baseR) * mistBlend, 5);
    expect(blendedG).toBeCloseTo(baseG + (0.5 * voidScale - baseG) * mistBlend, 5);
    expect(blendedB).toBeCloseTo(baseB + (0.8 * voidScale - baseB) * mistBlend, 5);
    expect(blendedB).toBeGreaterThan(baseB);
    expect(blendedB).toBeLessThan(0.8 * 0.5);

    // Outside active zone fog in Walk Mode, dungeon clearColor stays at base dark value.
    evalMock.mockReturnValueOnce({
      zoneKeys: [],
      primaryKey: null,
      weight: 0,
      fogOverride: null,
    });
    renderViewportFrame(makeCtx('dungeon', dungeonEnv));
    const [unblendedR, unblendedG, unblendedB] = clearColorSpy.mock.calls.at(-1)!;
    expect(unblendedR).toBeCloseTo(baseR, 5);
    expect(unblendedG).toBeCloseTo(baseG, 5);
    expect(unblendedB).toBeCloseTo(baseB, 5);

    // Outdoor stage interpolates base fogColor and fogDensity smoothly toward fogOverride.
    const outdoorEnv = makeStageEnv('outdoor_parcel', [{
      key: 'swamp_haze',
      shape: 'sphere',
      center: [0, 1, 0],
      radius: 10,
      fogOverride: { mode: 'exp2', color: [0.1, 0.8, 0.3], start: 0, end: 100, density: 0.05, excludeSky: true },
    }]);
    evalMock.mockReturnValueOnce({
      zoneKeys: ['swamp_haze'],
      primaryKey: 'swamp_haze',
      weight: 0.5,
      fogOverride: { mode: 'exp2', color: [0.1, 0.8, 0.3], start: 0, end: 100, density: 0.05, excludeSky: true },
    });
    renderViewportFrame(makeCtx('outdoor_parcel', outdoorEnv));
    expect(fogUniforms.density).toBeGreaterThan(0.02);
    expect(fogUniforms.density).toBeLessThan(0.03);
    expect(fogUniforms.color?.[1]).toBeCloseTo(0.8, 2);

    // Outside Walk Mode, evaluateAmbientZones is not applied.
    evalMock.mockClear();
    const editorCtx = makeCtx('outdoor_parcel', outdoorEnv);
    editorCtx.walkMode = false;
    renderViewportFrame(editorCtx);
    expect(evalMock).not.toHaveBeenCalled();
  });

  it('renders #walk-zone-chip in walkHud and updates when activeZone changes', () => {
    const win = new Window();
    const prevDoc = globalThis.document;
    globalThis.document = win.document as unknown as Document;
    try {
      const doc = createTwoRoomCryptFixture();
      const rt = new WalkPlaytestRuntime();
      const host = {
        store: { activeDoc: doc },
        session: { readability: { lightingMode: 'lit' } },
        renderer: { walkMode: true, walkRuntime: rt, camera: makeWalkCamera([0, 1.65, 0]), render: vi.fn() },
        compileResult: null,
        toggleWalkMode: vi.fn(),
        resetWalkSimulation: vi.fn(),
      } as unknown as StudioPanelHost;

      const snapSpy = vi.spyOn(rt.sim, 'snapshotHud');
      const hudEl = win.document.createElement('div') as unknown as HTMLElement;

      snapSpy.mockReturnValue({
        flyMode: false,
        pointerLocked: false,
        keys: [],
        completedBeats: [],
        killedCount: 0,
        prompt: null,
        message: null,
        canSimulateKill: false,
        canSimulateTrigger: false,
        activeZone: null,
      });
      renderWalkHud(host, hudEl, undefined, undefined, true);
      expect(hudEl.querySelector('#walk-zone-chip')).toBeNull();

      snapSpy.mockReturnValue({
        flyMode: false,
        pointerLocked: false,
        keys: [],
        completedBeats: [],
        killedCount: 0,
        prompt: null,
        message: null,
        canSimulateKill: false,
        canSimulateTrigger: false,
        activeZone: {
          key: 'sanctum',
          weight: 0.85,
          musicTrack: 'sanctum.mid',
          ambientSound: '4',
          fogColor: [0.2, 0.6, 0.9],
        },
      });
      renderWalkHud(host, hudEl, undefined, undefined, false);
      const chip = hudEl.querySelector('#walk-zone-chip');
      expect(chip).not.toBeNull();
      expect(chip?.className).toBe('walk-hud-chip walk-hud-zone');
      expect(chip?.textContent).toBe('Zone: sanctum · sanctum.mid');
      const dot = chip?.querySelector('.walk-hud-zone-dot') as HTMLElement | null;
      expect(dot).not.toBeNull();
      expect(dot?.style.backgroundColor).toBe('rgb(51, 153, 230)');
      expect(hudEl.querySelector('.walk-hud-sub')?.contains(chip!)).toBe(true);

      snapSpy.mockReturnValue({
        flyMode: false,
        pointerLocked: false,
        keys: [],
        completedBeats: [],
        killedCount: 0,
        prompt: null,
        message: null,
        canSimulateKill: false,
        canSimulateTrigger: false,
        activeZone: { key: 'courtyard', weight: 0.5 },
      });
      renderWalkHud(host, hudEl, undefined, undefined, false);
      expect(hudEl.querySelector('#walk-zone-chip')?.textContent).toBe('Zone: courtyard');
    } finally {
      globalThis.document = prevDoc;
    }
  });

  it('enforces viewport.css LOC budget, .toast-banner[hidden], and clean .zone-card borders', () => {
    const cssPath = path.resolve(__dirname, '../src/studio/styles/viewport.css');
    const cssText = fs.readFileSync(cssPath, 'utf8');
    const lineCount = cssText.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(1200);
    expect(cssText).toMatch(/\.toast-banner\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
    expect(cssText).toContain('.walk-hud-zone');
    expect(cssText).not.toMatch(/\.walk-hud-zone-dot\s*\{[^}]*box-shadow:/);

    const drawersCss = fs.readFileSync(path.resolve(__dirname, '../src/studio/styles/drawers.css'), 'utf8');
    expect(drawersCss).not.toMatch(/\.zone-card\s*\{[^}]*border-left:\s*3px/);
    const zonePanelTs = fs.readFileSync(path.resolve(__dirname, '../src/studio/panels/ambientZonePanel.ts'), 'utf8');
    expect(zonePanelTs).not.toContain('borderLeftColor');
  });

  it('enforces zero innerHTML and <= 1200 LOC across studio', () => {
    const protoDir = path.resolve(__dirname, '../src/studio');
    const files = collectFilesRecursive(protoDir);
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `Forbidden innerHTML in ${path.relative(protoDir, file)}`).not.toMatch(/\binnerHTML\b/);
      const lineCount = text.split('\n').length;
      expect(lineCount, `${path.relative(protoDir, file)} exceeds 1200 LOC`).toBeLessThanOrEqual(1200);
    }
  });
});
