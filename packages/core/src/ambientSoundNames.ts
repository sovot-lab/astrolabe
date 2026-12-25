import { listNamedSounds } from './classic/sndReader.ts';

/** Curated alias table mapping semantic preset names to verified classic DAGGER.SND IDs. */
export const AMBIENT_SOUND_PRESETS: Readonly<Record<string, number>> = {
  'crypt-drip': 330,
  drip: 330,
  'water-drip': 330,
  hearth: 300,
  fire: 300,
  torch: 50,
  brazier: 370,
  wind: 3,
  draft: 19,
  cavern: 5,
  crypt: 4,
  stream: 23,
  night: 315,
};

/** Resolves a numeric ID, curated preset alias, or classic sound name to a DAGGER.SND index. */
export function resolveAmbientSoundId(ref: string | null | undefined): number | null {
  const trimmed = ref?.trim() ?? '';
  if (!trimmed) return null;
  const numeric = /^#?(\d+)$/.exec(trimmed);
  if (numeric) return Math.max(0, Number.parseInt(numeric[1]!, 10));
  const normalized = trimmed.toLowerCase().replace(/[_\s]+/g, '-');
  if (Object.hasOwn(AMBIENT_SOUND_PRESETS, normalized)) {
    return AMBIENT_SOUND_PRESETS[normalized]!;
  }
  const matches = listNamedSounds(trimmed);
  if (matches.length === 0) return null;
  const lower = trimmed.toLowerCase();
  const exact = matches.find((entry) => entry.name.toLowerCase() === lower);
  return (exact ?? matches[0])!.id;
}
