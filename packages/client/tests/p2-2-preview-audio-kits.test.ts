// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument, type DocNode } from '@astrolabe/core';
import { AmbientSoundMixer, resolveAmbientSoundId } from '../src/studio/audio/soundEngine.ts';
import { buildActionLinkSection } from '../src/studio/panels/inspectorSections.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import { buildScenarioSections } from '../src/studio/panels/scenarioInspector.ts';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';
import {
  ActionPreviewController,
  collectActionPreviewTransforms,
  eulerRadToMat3,
} from '../src/studio/render/actionPreview.ts';
import { createPanelHost } from './support/panelHost.ts';

function installFakeAudioContext(decodeResult: AudioBuffer) {
  const createdGains: Array<{ gain: { value: number }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const createdOscs: Array<{ type: string; frequency: { value: number }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];
  const createdBuffers: Array<{ loop: boolean; buffer: unknown; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = [];

  class FakeAudioContext {
    state = 'running';
    destination = {};
    currentTime = 0;
    createGain() {
      const g = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
      createdGains.push(g);
      return g;
    }
    createOscillator() {
      const o = { type: 'sine', frequency: { value: 440 }, start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
      createdOscs.push(o);
      return o;
    }
    createBiquadFilter() {
      return { type: 'lowpass', frequency: { value: 480 }, connect: vi.fn(), disconnect: vi.fn() };
    }
    createBufferSource() {
      const s = { loop: false, buffer: null as unknown, start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
      createdBuffers.push(s);
      return s;
    }
    createBuffer(_ch: number, len: number, _rate: number) {
      const data = new Float32Array(len);
      return { getChannelData: () => data };
    }
    decodeAudioData = vi.fn(async () => decodeResult);
    resume = vi.fn(async () => undefined);
    close = vi.fn(async () => undefined);
  }

  const g = globalThis as unknown as { AudioContext?: unknown };
  const prev = g.AudioContext;
  g.AudioContext = FakeAudioContext;
  return {
    createdGains,
    createdOscs,
    createdBuffers,
    restore: () => {
      g.AudioContext = prev;
    },
  };
}

describe('P2.2 action preview, ambient/music audio, and UI panels', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('computes Euler mat3 and ActionPreview transforms while skipping 0x0E teleports', () => {
    const m = eulerRadToMat3([0, Math.PI / 2, 0]);
    expect(m[0]).toBeCloseTo(0, 5);
    expect(m[2]).toBeCloseTo(-1, 5);
    expect(m[6]).toBeCloseTo(1, 5);

    const doc = createBlankDungeonDocument({ title: 'Preview' });
    const lever: DocNode = {
      id: 'lever',
      parentId: null,
      name: 'Lever',
      kind: 'mesh',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'actionLink', triggerFlag: 0x02, actionFlag: 0x08, axis: 4, duration: 20, magnitude: 512, targetNodeId: 'door' },
      ],
    };
    const door: DocNode = {
      id: 'door',
      parentId: null,
      name: 'Door',
      kind: 'prim',
      t: [2, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'actionLink', triggerFlag: 0x02, actionFlag: 0x08, axis: 4, duration: 20, magnitude: 512 },
      ],
    };
    const warp: DocNode = {
      id: 'warp',
      parentId: null,
      name: 'Warp',
      kind: 'mesh',
      t: [4, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'actionLink', triggerFlag: 0x02, actionFlag: 0x0e, axis: 0, duration: 0, magnitude: 0, targetNodeId: 'door' },
      ],
    };
    doc.nodes.lever = lever;
    doc.nodes.door = door;
    doc.nodes.warp = warp;

    const ctrl = new ActionPreviewController();
    ctrl.setProgress('lever', 0.5);
    const tx = collectActionPreviewTransforms(doc, ctrl.entries(), 'lever');
    expect(tx.rotations.get('door')![1]).toBeCloseTo(Math.PI / 4, 5);
    expect(tx.offsets.get('lever')![1]).toBeCloseTo(-0.175, 4);
    expect(tx.ghosts.get('door')?.rotationRad[1]).toBeCloseTo(Math.PI / 2, 5);

    const warpTx = collectActionPreviewTransforms(doc, new Map([['warp', 1]]), 'warp');
    expect(warpTx.ghosts.size).toBe(0);
    expect(warpTx.offsets.size).toBe(0);
  });

  it('resolves ambient presets, plays synth fallback then decoded music file, and controls master gain', async () => {
    expect(resolveAmbientSoundId('crypt-drip')).toBe(330);
    expect(resolveAmbientSoundId('hearth')).toBe(300);
    expect(resolveAmbientSoundId('wind')).toBe(3);
    expect(resolveAmbientSoundId('#34')).toBe(34);

    const fake = installFakeAudioContext({} as AudioBuffer);
    try {
      const mixer = new AmbientSoundMixer();
      mixer.setZoneAudio(
        { primaryKey: 'crypt', zoneKeys: ['crypt'], weight: 0.8, ambientSound: 'crypt-drip', musicTrack: 'crypt-theme.ogg' },
        { getSoundPcm: () => new Uint8Array([128, 140, 128]) },
        async () => new Uint8Array([1, 2, 3, 4]),
      );
      expect(mixer.zoneAudio.musicMode).toBe('synth');
      expect(fake.createdOscs.length).toBe(2);

      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(mixer.zoneAudio.musicMode).toBe('file');
      expect(fake.createdBuffers.length).toBeGreaterThanOrEqual(2);

      const masterGain = fake.createdGains[0]!;
      expect(masterGain.gain.value).toBeCloseTo(0.75, 4);
      expect(mixer.toggleMute()).toBe(true);
      expect(masterGain.gain.value).toBe(0);
      mixer.setMasterVolume(0.4);
      expect(mixer.getAudioSettings().muted).toBe(false);
      expect(masterGain.gain.value).toBeCloseTo(0.4, 4);
      mixer.dispose();
    } finally {
      fake.restore();
    }
  });

  it('renders ActionLink scrubber, ScriptRule delaySec input, Walk HUD audio controls, and Kits tab', () => {
    const { host, store } = createPanelHost();
    const lever: DocNode = {
      id: 'lever-ui',
      parentId: null,
      name: 'Lever UI',
      kind: 'mesh',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'actionLink', triggerFlag: 0x02, actionFlag: 0x08, axis: 4, duration: 20, magnitude: 512 }],
    };
    const rule: DocNode = {
      id: 'rule-ui',
      parentId: null,
      name: 'Rule UI',
      kind: 'script',
      t: [1, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'scriptRule', triggerEvent: 'onEnter', delaySec: 2, actions: [{ type: 'message', value: 'hi' }] }],
    };
    store.transact('seed P2.2 UI nodes', (draft) => {
      draft.nodes[lever.id] = lever;
      draft.nodes[rule.id] = rule;
      draft.rootOrder.push(lever.id, rule.id);
      draft.children[lever.id] = [];
      draft.children[rule.id] = [];
    });
    Object.assign(host.renderer, { walkMode: true });

    const alSec = buildActionLinkSection(host, lever);
    expect(alSec.querySelector('#action-preview-toggle-btn')).not.toBeNull();
    const scrubber = alSec.querySelector('#action-preview-scrubber') as HTMLInputElement;
    expect(scrubber).not.toBeNull();
    scrubber.value = '50';
    scrubber.dispatchEvent(new Event('input'));
    expect(alSec.querySelector('#action-preview-pct')?.textContent).toBe('50%');

    const scenSec = buildScenarioSections(host, rule);
    const delayInp = scenSec.map((s: HTMLElement) => s.querySelector('#script-delay-sec-input') as HTMLInputElement | null).find(Boolean);
    expect(delayInp?.value).toBe('2');

    const walkHud = document.createElement('div');
    renderWalkHud(host, walkHud, undefined, undefined, true);
    expect(walkHud.querySelector('#walk-audio-mute-btn')).not.toBeNull();
    expect(walkHud.querySelector('#walk-audio-volume')).not.toBeNull();

    const libEl = document.createElement('div');
    host.libraryOpen = true;
    host.libraryTab = 'kits';
    host.selectedNodeId = lever.id;
    host.selectNodes([lever.id]);
    renderLibraryPanel(host, libEl);
    expect(libEl.querySelector('#kit-save-selection-btn')).not.toBeNull();
    const stampBtn = libEl.querySelector('[data-stamp-kit="lever-gated-door"]') as HTMLButtonElement;
    expect(stampBtn).not.toBeNull();
    const beforeCount = Object.keys(host.store.activeDoc.nodes).length;
    stampBtn.click();
    expect(Object.keys(host.store.activeDoc.nodes).length).toBe(beforeCount + 2);
  });
});
