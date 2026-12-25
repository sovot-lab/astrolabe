import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { SpatialWorld } from '@astrolabe/spatial';
import { WalkPlaytestRuntime } from '../src/studio/walkPlaytest.ts';
import type { CameraState } from '../src/studio/viewport/types.ts';

let contexts = 0;
const node = () => ({ gain: { value: 1 }, connect() {}, disconnect() {}, start() {}, stop() {} });
class FakeContext {
  state = 'running';
  destination = {};
  currentTime = 0;
  constructor() { contexts++; }
  createGain = node;
  createBufferSource = node;
  createBuffer = (_c: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
}

describe('walk audio', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('plays sound effects and ambience through one audio context', () => {
    vi.stubGlobal('AudioContext', FakeContext);
    contexts = 0;
    const doc = createBlankDungeonDocument({ title: 'Audio' });
    const rt = new WalkPlaytestRuntime();
    doc.nodes.trap = {
      id: 'trap', parentId: null, name: 'Trap', kind: 'trigger', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [2, 2, 2], radius: 3, action: { kind: 'trap', magnitude: 10 } }],
    };
    doc.rootOrder.push('trap');
    const cam = { walkPos: [0, 1.65, 0], walkYaw: 0, walkPitch: 0 } as unknown as CameraState;
    const spatial = SpatialWorld.fromDocument(doc);
    const assets = { getSoundPcm: () => new Uint8Array([128, 140, 128]) } as never;
    for (let i = 0; i < 20; i++) rt.step(0.05, spatial, doc, cam, assets);
    expect(rt.sim.playerHp).toBeLessThan(rt.sim.playerMaxHp);
    expect(contexts).toBe(1);
  });
});
