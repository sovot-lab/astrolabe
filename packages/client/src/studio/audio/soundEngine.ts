import {
  decodeSndToFloat32,
  listAllNodes,
  resolveAmbientSoundId,
  type AmbientSoundComponent,
  type AstrolabeDocument,
  type Vec3,
} from '@astrolabe/core';
import type { ActiveAmbientZoneState } from '@astrolabe/simulation';

export { AMBIENT_SOUND_PRESETS, resolveAmbientSoundId } from '@astrolabe/core';

export const DAGGER_SND_SAMPLE_RATE = 11025;
const MAX_PREVIEW_BUFFER_CACHE = 64;

export interface SoundAssetProvider {
  readonly hasSoundArchive?: boolean;
  getSoundPcm(soundIndex: number): Uint8Array | null;
}

export interface ActiveAmbientEmitter {
  nodeId: string;
  soundIndex: number;
  gain: number;
  distance: number;
}

export interface ZoneAudioState {
  key: string | null;
  ambientSound: string | null;
  musicTrack: string | null;
  musicMode: 'none' | 'file' | 'synth';
  gain: number;
  /** Set when the music zone's weight differs from gain. */
  musicGain?: number;
}

export type MusicAssetResolver = (trackRef: string) => Promise<Uint8Array | null> | Uint8Array | null;

const AUDIO_EXT_RE = /\.(ogg|mp3|wav)$/i;

/** Looks up an embedded audio asset by key, id, sha256, or path suffix for zone musicTrack playback. */
export function resolveProjectMusicBlob(
  doc: AstrolabeDocument,
  trackRef: string,
  storeBlobs?: { get(hash: string): Uint8Array | undefined },
  projectAssets?: Readonly<Record<string, { hash: string; label?: string }>>,
): Uint8Array | null {
  const needle = trackRef.trim().toLowerCase();
  if (!needle) return null;

  // The v4 stage view has no doc.assets; the project manifest is keyed by content hash.
  for (const entry of Object.values(projectAssets ?? {})) {
    const label = (entry.label ?? '').toLowerCase();
    const baseName = label.split(/[\\/]/).pop() ?? label;
    const matches =
      entry.hash.toLowerCase() === needle ||
      label === needle ||
      baseName === needle ||
      (AUDIO_EXT_RE.test(baseName) && baseName.replace(AUDIO_EXT_RE, '') === needle);
    const bytes = matches ? storeBlobs?.get(entry.hash) : undefined;
    if (bytes && bytes.byteLength > 0) return bytes;
  }

  for (const [key, asset] of Object.entries(doc.assets ?? {})) {
    const pathLower = (asset.path ?? '').toLowerCase();
    const baseName = pathLower.split(/[\\/]/).pop() ?? pathLower;
    const shaLower = (asset.sha256 ?? '').toLowerCase();
    const matches =
      key.toLowerCase() === needle ||
      asset.id.toLowerCase() === needle ||
      (shaLower.length > 0 && shaLower === needle) ||
      pathLower === needle ||
      baseName === needle ||
      (AUDIO_EXT_RE.test(baseName) && baseName.replace(AUDIO_EXT_RE, '') === needle);
    if (!matches) continue;
    const bytes =
      (asset.sha256 ? storeBlobs?.get(asset.sha256) : undefined) ??
      storeBlobs?.get(asset.id) ??
      null;
    if (bytes && bytes.byteLength > 0) return bytes;
  }
  return null;
}

type AudioContextCtor = new () => AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function createAudioBufferFromPcm(ctx: AudioContext, pcm: Uint8Array): AudioBuffer | null {
  const samples = decodeSndToFloat32(pcm);
  if (samples.length === 0) return null;
  const buffer = ctx.createBuffer(1, samples.length, DAGGER_SND_SAMPLE_RATE);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

function createAudioContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/** Decoded DAGGER.SND records for one asset source at a time, oldest dropped first. */
class SoundBufferCache {
  private assets: SoundAssetProvider | null = null;
  private readonly buffers = new Map<number, AudioBuffer | null>();

  get(ctx: AudioContext, soundIndex: number, assets?: SoundAssetProvider | null): AudioBuffer | null {
    if (!assets) return null;
    if (this.assets !== assets) {
      this.clear();
      this.assets = assets;
    }
    if (this.buffers.has(soundIndex)) return this.buffers.get(soundIndex) ?? null;
    const pcm = assets.getSoundPcm(soundIndex);
    const buffer = pcm ? createAudioBufferFromPcm(ctx, pcm) : null;
    if (this.buffers.size >= MAX_PREVIEW_BUFFER_CACHE) {
      const oldest = this.buffers.keys().next().value;
      if (oldest !== undefined) this.buffers.delete(oldest);
    }
    this.buffers.set(soundIndex, buffer);
    return buffer;
  }

  clear(): void {
    this.buffers.clear();
    this.assets = null;
  }
}

/** Stops the sources and disconnects every node of a voice; nodes already stopped are fine. */
function stopVoiceNodes(sources: ReadonlyArray<AudioScheduledSourceNode>, others: ReadonlyArray<AudioNode | undefined>): void {
  for (const node of [...sources, ...others]) {
    try {
      if (node && 'stop' in node) (node as AudioScheduledSourceNode).stop();
    } catch {
      // Source may already be stopped.
    }
    try {
      node?.disconnect();
    } catch {
      // Disconnect errors are safe to ignore.
    }
  }
}

/** Linear distance attenuation clamped to [0, clamp(volume, 0, 1)]. */
export function computeAmbientGain(
  emitterPos: Vec3,
  listenerPos: Vec3,
  radius: number,
  volume: number,
): number {
  const clampedVol = clampUnit(volume);
  if (!Number.isFinite(radius) || radius <= 0 || clampedVol <= 0) return 0;
  const dx = emitterPos[0] - listenerPos[0];
  const dy = emitterPos[1] - listenerPos[1];
  const dz = emitterPos[2] - listenerPos[2];
  const dist = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dist) || dist >= radius) return 0;
  const falloff = 1 - dist / radius;
  return Math.max(0, Math.min(clampedVol, clampedVol * falloff));
}

/** Web Audio one-shot preview player for DAGGER.SND records with oscillator chime fallback. */
export class SoundPreviewEngine {
  private ctx: AudioContext | null = null;
  private readonly buffers = new SoundBufferCache();

  /** borrowed supplies another owner's context, which dispose then leaves open. */
  constructor(private readonly borrowed?: () => AudioContext | null) {}

  private ensureContext(): AudioContext | null {
    if (this.borrowed) return this.borrowed();
    this.ctx ??= createAudioContext();
    return this.ctx;
  }

  play(soundIndex: number, assets?: SoundAssetProvider | null, volume = 0.7): boolean {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    const idx = Number.isFinite(soundIndex) ? Math.max(0, Math.floor(soundIndex)) : 0;
    const gainLevel = clampUnit(volume);
    if (gainLevel <= 0) return false;

    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        void ctx.resume().catch(() => undefined);
      }
      const buffer = this.buffers.get(ctx, idx, assets);
      if (buffer) {
        const src = ctx.createBufferSource();
        const gainNode = ctx.createGain();
        src.buffer = buffer;
        gainNode.gain.value = gainLevel;
        src.connect(gainNode);
        gainNode.connect(ctx.destination);
        src.start();
        return true;
      }

      // Brief soft chime fallback when DAGGER.SND is not mounted or has no decoded PCM.
      if (typeof ctx.createOscillator !== 'function') return false;
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      const pitch = 330 + (idx % 12) * 32;
      osc.type = 'sine';
      if (osc.frequency && typeof osc.frequency.setValueAtTime === 'function') {
        osc.frequency.setValueAtTime(pitch, now);
      } else if (osc.frequency) {
        osc.frequency.value = pitch;
      }
      const peak = Math.max(0.01, gainLevel * 0.14);
      if (gainNode.gain && typeof gainNode.gain.setValueAtTime === 'function') {
        gainNode.gain.setValueAtTime(0.0001, now);
        if (typeof gainNode.gain.exponentialRampToValueAtTime === 'function') {
          gainNode.gain.exponentialRampToValueAtTime(peak, now + 0.02);
          gainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
        } else {
          gainNode.gain.setValueAtTime(peak, now + 0.02);
        }
      } else if (gainNode.gain) {
        gainNode.gain.value = peak;
      }
      osc.connect(gainNode);
      gainNode.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
      return true;
    } catch {
      return false;
    }
  }

  dispose(): void {
    this.buffers.clear();
    if (this.ctx) {
      try {
        if (typeof this.ctx.close === 'function') void this.ctx.close().catch(() => undefined);
      } catch {
        // Ignore close errors during teardown.
      }
      this.ctx = null;
    }
  }
}

const sharedPreviewEngine = new SoundPreviewEngine();

/** Plays a one-shot preview using the shared SoundPreviewEngine singleton. */
export function playSoundPreview(
  soundIndex: number,
  assets?: SoundAssetProvider | null,
  volume = 0.7,
): boolean {
  return sharedPreviewEngine.play(soundIndex, assets, volume);
}

interface AmbientVoice {
  soundIndex: number;
  loop: boolean;
  source: AudioBufferSourceNode;
  gainNode: GainNode;
}

interface SynthMusicVoice {
  trackRef: string;
  mode: 'synth';
  oscs: OscillatorNode[];
  filter?: BiquadFilterNode;
  gainNode: GainNode;
}

interface FileMusicVoice {
  trackRef: string;
  mode: 'file';
  source: AudioBufferSourceNode;
  gainNode: GainNode;
}

type MusicVoice = SynthMusicVoice | FileMusicVoice;

function synthBaseFreq(trackRef: string): number {
  let hash = 0;
  for (let i = 0; i < trackRef.length; i++) hash = (hash * 31 + trackRef.charCodeAt(i)) | 0;
  const scale = [110, 123.47, 130.81, 146.83, 164.81];
  return scale[Math.abs(hash) % scale.length]!;
}

/** Tracks active ambientSound emitters, zone audio, and music tracks behind one master volume bus. */
export class AmbientSoundMixer {
  private emitters: ActiveAmbientEmitter[] = [];
  private voices = new Map<string, AmbientVoice>();
  private zoneAudioState: ZoneAudioState = { key: null, ambientSound: null, musicTrack: null, musicMode: 'none', gain: 0 };
  private zoneVoice: AmbientVoice | null = null;
  private musicVoice: MusicVoice | null = null;
  private musicBufferCache = new Map<string, AudioBuffer | null>();
  private musicLoadToken = 0;
  private masterVolume = 0.75;
  private muted = false;
  private masterGainNode: GainNode | null = null;
  private ctx: AudioContext | null = null;
  private readonly buffers = new SoundBufferCache();

  get activeEmitters(): ReadonlyArray<ActiveAmbientEmitter> {
    return this.emitters;
  }

  get zoneAudio(): ZoneAudioState {
    return { ...this.zoneAudioState };
  }

  getAudioSettings(): { volume: number; muted: boolean } {
    return { volume: this.masterVolume, muted: this.muted };
  }

  private applyMasterGain(): void {
    if (this.masterGainNode) {
      this.masterGainNode.gain.value = this.muted ? 0 : this.masterVolume;
    }
  }

  setMasterVolume(vol: number): void {
    const clamped = clampUnit(vol);
    this.masterVolume = clamped;
    if (clamped > 0 && this.muted) this.muted = false;
    this.applyMasterGain();
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyMasterGain();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyMasterGain();
    return this.muted;
  }

  /** The mixer's context, created on first use. One-shot effects play through it too. */
  ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    this.ctx = createAudioContext();
    if (!this.ctx) return null;
    try {
      if (typeof this.ctx.createGain === 'function') {
        const master = this.ctx.createGain();
        master.gain.value = this.muted ? 0 : this.masterVolume;
        master.connect(this.ctx.destination);
        this.masterGainNode = master;
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private outputNode(ctx: AudioContext): AudioNode {
    return this.masterGainNode ?? ctx.destination;
  }

  private stopVoice(nodeId: string): void {
    const voice = this.voices.get(nodeId);
    if (!voice) return;
    this.voices.delete(nodeId);
    stopVoiceNodes([voice.source], [voice.gainNode]);
  }

  update(doc: AstrolabeDocument, listenerPos: Vec3, assets?: SoundAssetProvider | null): void {
    const nextEmitters: ActiveAmbientEmitter[] = [];
    const emitterLoops = new Map<string, boolean>();
    const activeIds = new Set<string>();

    for (const node of listAllNodes(doc)) {
      if (node.visible === false) continue;
      const comp = node.components.find((c) => c.kind === 'ambientSound') as AmbientSoundComponent | undefined;
      if (!comp) continue;
      const dist = Math.hypot(
        node.t[0] - listenerPos[0],
        node.t[1] - listenerPos[1],
        node.t[2] - listenerPos[2],
      );
      const gain = computeAmbientGain(node.t, listenerPos, comp.radius, comp.volume);
      if (gain <= 0) continue;
      activeIds.add(node.id);
      emitterLoops.set(node.id, comp.loop);
      nextEmitters.push({
        nodeId: node.id,
        soundIndex: comp.soundIndex,
        gain,
        distance: dist,
      });
    }

    nextEmitters.sort((a, b) => a.distance - b.distance);
    this.emitters = nextEmitters;

    const ctx = this.ensureContext();
    if (!ctx) return;

    for (const existingId of [...this.voices.keys()]) {
      if (!activeIds.has(existingId)) {
        this.stopVoice(existingId);
      }
    }

    if (nextEmitters.length === 0) return;

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }

    for (const emitter of nextEmitters) {
      const loop = emitterLoops.get(emitter.nodeId) ?? true;
      const existing = this.voices.get(emitter.nodeId);
      if (existing && (existing.soundIndex !== emitter.soundIndex || existing.loop !== loop)) {
        this.stopVoice(emitter.nodeId);
      }
      const current = this.voices.get(emitter.nodeId);
      if (current) {
        current.gainNode.gain.value = emitter.gain;
        continue;
      }
      if (!assets) continue;
      try {
        const buffer = this.buffers.get(ctx, emitter.soundIndex, assets);
        if (!buffer) continue;
        const source = ctx.createBufferSource();
        const gainNode = ctx.createGain();
        source.buffer = buffer;
        source.loop = loop;
        gainNode.gain.value = emitter.gain;
        source.connect(gainNode);
        gainNode.connect(this.outputNode(ctx));
        source.start();
        this.voices.set(emitter.nodeId, {
          soundIndex: emitter.soundIndex,
          loop,
          source,
          gainNode,
        });
      } catch {
        // Ignore audio scheduling errors in constrained browser environments.
      }
    }
  }

  private resolveZoneSoundId(ref: string | null | undefined): number | null {
    return resolveAmbientSoundId(ref);
  }

  private stopZoneVoice(): void {
    const voice = this.zoneVoice;
    if (!voice) return;
    this.zoneVoice = null;
    stopVoiceNodes([voice.source], [voice.gainNode]);
  }

  private stopMusicVoice(): void {
    const voice = this.musicVoice;
    if (!voice) return;
    this.musicVoice = null;
    if (voice.mode === 'file') stopVoiceNodes([voice.source], [voice.gainNode]);
    else stopVoiceNodes(voice.oscs, [voice.filter, voice.gainNode]);
  }

  private startSynthMusic(ctx: AudioContext, trackRef: string, gain: number): boolean {
    if (typeof ctx.createOscillator !== 'function') return false;
    try {
      const gainNode = ctx.createGain();
      gainNode.gain.value = gain * 0.055;
      const base = synthBaseFreq(trackRef);
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      oscA.type = 'sine';
      oscB.type = 'triangle';
      oscA.frequency.value = base;
      oscB.frequency.value = base * 1.498;
      let filter: BiquadFilterNode | undefined;
      if (typeof ctx.createBiquadFilter === 'function') {
        filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 480;
        oscA.connect(filter);
        oscB.connect(filter);
        filter.connect(gainNode);
      } else {
        oscA.connect(gainNode);
        oscB.connect(gainNode);
      }
      gainNode.connect(this.outputNode(ctx));
      oscA.start();
      oscB.start();
      this.musicVoice = { trackRef, mode: 'synth', oscs: [oscA, oscB], filter, gainNode };
      this.zoneAudioState.musicMode = 'synth';
      return true;
    } catch {
      return false;
    }
  }

  private startFileMusic(ctx: AudioContext, trackRef: string, buffer: AudioBuffer, gain: number): boolean {
    try {
      const source = ctx.createBufferSource();
      const gainNode = ctx.createGain();
      source.buffer = buffer;
      source.loop = true;
      gainNode.gain.value = gain * 0.45;
      source.connect(gainNode);
      gainNode.connect(this.outputNode(ctx));
      source.start();
      this.musicVoice = { trackRef, mode: 'file', source, gainNode };
      this.zoneAudioState.musicMode = 'file';
      return true;
    } catch {
      return false;
    }
  }

  private syncMusicTrack(ctx: AudioContext, trackRef: string | null, gain: number, musicResolver?: MusicAssetResolver | null): void {
    if (!trackRef || gain <= 0) {
      this.musicLoadToken++;
      this.stopMusicVoice();
      this.zoneAudioState.musicMode = 'none';
      return;
    }
    if (this.musicVoice && this.musicVoice.trackRef === trackRef) {
      this.musicVoice.gainNode.gain.value = this.musicVoice.mode === 'file' ? gain * 0.45 : gain * 0.055;
      this.zoneAudioState.musicMode = this.musicVoice.mode;
      return;
    }

    this.stopMusicVoice();
    const cached = this.musicBufferCache.get(trackRef);
    if (cached) {
      this.startFileMusic(ctx, trackRef, cached, gain);
      return;
    }

    const token = ++this.musicLoadToken;
    this.startSynthMusic(ctx, trackRef, gain);
    if (!musicResolver || this.musicBufferCache.has(trackRef) || typeof ctx.decodeAudioData !== 'function') return;

    void Promise.resolve(musicResolver(trackRef))
      .then((bytes) => {
        if (token !== this.musicLoadToken || !bytes || bytes.byteLength === 0) {
          if (token === this.musicLoadToken) this.musicBufferCache.set(trackRef, null);
          return;
        }
        const copy = bytes.slice();
        return ctx.decodeAudioData(copy.buffer).then((decoded) => {
          this.musicBufferCache.set(trackRef, decoded);
          if (token !== this.musicLoadToken || this.zoneAudioState.musicTrack !== trackRef) return;
          this.stopMusicVoice();
          this.startFileMusic(ctx, trackRef, decoded, this.zoneAudioState.musicGain ?? this.zoneAudioState.gain);
        });
      })
      .catch(() => {
        if (token === this.musicLoadToken) this.musicBufferCache.set(trackRef, null);
      });
  }

  setZoneAudio(
    zone: ActiveAmbientZoneState | null,
    assets?: SoundAssetProvider | null,
    musicResolver?: MusicAssetResolver | null,
  ): void {
    const key = zone?.primaryKey ?? null;
    const ambientSound = key ? (zone?.ambientSound?.trim() || null) : null;
    const musicTrack = key ? (zone?.musicTrack?.trim() || null) : null;
    const gain = key ? clampUnit(zone?.ambientWeight ?? zone?.weight ?? 0) : 0;
    const musicGain = musicTrack ? clampUnit(zone?.musicWeight ?? zone?.weight ?? 0) : 0;
    const prevMusicMode = this.musicVoice?.trackRef === musicTrack && musicTrack ? this.musicVoice.mode : 'none';
    this.zoneAudioState = { key, ambientSound, musicTrack, musicMode: prevMusicMode, gain, ...(musicTrack && musicGain !== gain ? { musicGain } : {}) };

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (key && (ambientSound || musicTrack) && (gain > 0 || musicGain > 0) && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => undefined);
    }

    this.syncMusicTrack(ctx, musicTrack, musicGain, musicResolver);

    if (!key || !ambientSound || gain <= 0) {
      this.stopZoneVoice();
      return;
    }
    const soundId = this.resolveZoneSoundId(ambientSound);
    if (soundId === null) {
      this.stopZoneVoice();
      return;
    }
    if (this.zoneVoice && this.zoneVoice.soundIndex === soundId) {
      this.zoneVoice.gainNode.gain.value = gain;
      return;
    }
    this.stopZoneVoice();
    if (!assets) return;

    try {
      const buffer = this.buffers.get(ctx, soundId, assets);
      if (!buffer) return;
      const source = ctx.createBufferSource();
      const gainNode = ctx.createGain();
      source.buffer = buffer;
      source.loop = true;
      gainNode.gain.value = gain;
      source.connect(gainNode);
      gainNode.connect(this.outputNode(ctx));
      source.start();
      this.zoneVoice = { soundIndex: soundId, loop: true, source, gainNode };
    } catch {
      // Ignore audio scheduling errors in constrained browser environments.
    }
  }

  stopAll(): void {
    for (const nodeId of [...this.voices.keys()]) {
      this.stopVoice(nodeId);
    }
    this.stopZoneVoice();
    this.musicLoadToken++;
    this.stopMusicVoice();
    this.zoneAudioState = { key: null, ambientSound: null, musicTrack: null, musicMode: 'none', gain: 0 };
    this.emitters = [];
  }

  clearMusicCache(): void {
    this.musicLoadToken++;
    this.stopMusicVoice();
    this.musicBufferCache.clear();
  }

  dispose(): void {
    this.stopAll();
    this.buffers.clear();
    this.musicBufferCache.clear();
    this.masterGainNode = null;
    if (this.ctx) {
      try {
        if (typeof this.ctx.close === 'function') void this.ctx.close().catch(() => undefined);
      } catch {
        // Ignore close errors during teardown.
      }
      this.ctx = null;
    }
  }
}
