/** Reader for classic ARENA2 DAGGER.SND archives (NumberRecord 0x0200, unsigned 8-bit 11025 Hz mono PCM). */
import { ClassicBsa, DirectoryType, parseBsaArchive } from './bsaReader.ts';

export const DAGGER_SND_SAMPLE_RATE = 11025;

export interface SndRecordInfo {
  id: number;
  offset: number;
  size: number;
}

export type SoundCategory = 'door' | 'switch' | 'ambient' | 'water' | 'fire' | 'creature' | 'magic' | 'ui' | 'other';

export interface NamedSoundEntry {
  id: number;
  name: string;
  category: SoundCategory;
}

/** Curated studio catalog labels mapped to verified non-empty record IDs in classic DAGGER.SND. */
export const CLASSIC_SOUND_NAMES: readonly NamedSoundEntry[] = [
  { id: 10, name: 'Wood Door Open', category: 'door' },
  { id: 14, name: 'Wood Door Close', category: 'door' },
  { id: 11, name: 'Stone Door Slide', category: 'door' },
  { id: 12, name: 'Iron Gate Grind', category: 'door' },
  { id: 24, name: 'Locked Door Rattle', category: 'door' },
  { id: 6, name: 'Lever Pull', category: 'switch' },
  { id: 9, name: 'Stone Switch Click', category: 'switch' },
  { id: 25, name: 'Chain Pull', category: 'switch' },
  { id: 32, name: 'Pressure Plate', category: 'switch' },
  { id: 3, name: 'Dungeon Wind Low', category: 'ambient' },
  { id: 4, name: 'Crypt Rumble', category: 'ambient' },
  { id: 5, name: 'Cavern Echo', category: 'ambient' },
  { id: 19, name: 'Hallway Draft', category: 'ambient' },
  { id: 315, name: 'Night Ambience', category: 'ambient' },
  { id: 23, name: 'Underground Stream', category: 'water' },
  { id: 330, name: 'Water Drip Loop', category: 'water' },
  { id: 340, name: 'Fountain Splash', category: 'water' },
  { id: 46, name: 'Footstep Water', category: 'water' },
  { id: 50, name: 'Torch Crackle', category: 'fire' },
  { id: 300, name: 'Hearth Fire', category: 'fire' },
  { id: 370, name: 'Brazier Burn', category: 'fire' },
  { id: 385, name: 'Forge Roar', category: 'fire' },
  { id: 206, name: 'Skeleton Rattle', category: 'creature' },
  { id: 210, name: 'Zombie Groan', category: 'creature' },
  { id: 215, name: 'Ghost Wail', category: 'creature' },
  { id: 220, name: 'Rat Squeak', category: 'creature' },
  { id: 30, name: 'Spell Cast Arc', category: 'magic' },
  { id: 31, name: 'Magic Shimmer', category: 'magic' },
  { id: 34, name: 'Teleport Hum', category: 'magic' },
  { id: 38, name: 'Ward Pulse', category: 'magic' },
  { id: 53, name: 'Button Click', category: 'ui' },
  { id: 54, name: 'Page Turn', category: 'ui' },
  { id: 57, name: 'Coin Clink', category: 'ui' },
  { id: 360, name: 'Menu Chime', category: 'ui' },
  { id: 16, name: 'Chest Open', category: 'other' },
  { id: 17, name: 'Trap Trigger', category: 'other' },
  { id: 26, name: 'Portcullis Drop', category: 'other' },
  { id: 375, name: 'Bell Toll', category: 'other' },
];

/** The highest record ID in the classic DAGGER.SND. */
export const CLASSIC_SOUND_ID_MAX = 11462;

export function lookupSoundName(soundId: number): string {
  const found = CLASSIC_SOUND_NAMES.find((entry) => entry.id === soundId);
  return found ? found.name : `Sound #${soundId}`;
}

export function listNamedSounds(query?: string): NamedSoundEntry[] {
  const q = query?.trim().toLowerCase() ?? '';
  if (!q) return [...CLASSIC_SOUND_NAMES];
  return CLASSIC_SOUND_NAMES.filter(
    (e) => e.name.toLowerCase().includes(q) || e.category.toLowerCase().includes(q) || String(e.id).includes(q),
  );
}

/** Converts raw unsigned 8-bit PCM (0..255, centered at 128) to normalized Float32 samples in [-1, 1]. */
export function decodeSndToFloat32(pcm: Uint8Array): Float32Array {
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = (pcm[i]! - 128) / 128;
  return out;
}

export class DaggerSndArchive {
  private readonly bsa: ClassicBsa;
  private constructor(bsa: ClassicBsa) { this.bsa = bsa; }

  static fromBytes(bytes: Uint8Array): DaggerSndArchive {
    const bsa = parseBsaArchive(bytes);
    if (bsa.directoryType !== DirectoryType.NumberRecord) {
      throw new Error(`DAGGER.SND must use NumberRecord directory type (0x0200), got 0x${bsa.directoryType.toString(16)}.`);
    }
    return new DaggerSndArchive(bsa);
  }

  get recordCount(): number { return this.bsa.count; }
  listRecordIds(): number[] { return this.bsa.entries.map((entry) => entry.id); }

  getRecordInfo(soundId: number): SndRecordInfo | null {
    const idx = this.bsa.findById(soundId);
    if (idx === undefined) return null;
    const entry = this.bsa.entry(idx);
    return { id: entry.id, offset: entry.offset, size: entry.size };
  }

  /** Returns a copy of raw unsigned 8-bit PCM bytes for the given sound ID, or null if absent. */
  getRecordPcm(soundId: number): Uint8Array | null {
    const rec = this.bsa.recordById(soundId);
    return rec ? rec.slice() : null;
  }
}
