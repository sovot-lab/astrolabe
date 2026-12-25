/**
 * DFU texture replacement names: `{archive:000}_{record}-{frame}` with optional `_{dye}` and `_{map}` suffixes
 * (for example `002_0-0`, `074_2-0_Normal`). Packs in the wild also use unpadded archives (`2_0-0`) and, for
 * frame 0, names without the frame (`2_0`), so lookups try every spelling.
 */

export interface DfuTextureName {
  archive: number;
  record: number;
  frame: number;
  dye?: string;
  map?: string;
}

const NAME_RE = /^(\d{1,3})_(\d{1,4})(?:-(\d{1,4}))?(?:_([A-Za-z][A-Za-z0-9]*))?(?:_([A-Za-z][A-Za-z0-9]*))?$/;
const MAP_SUFFIXES = new Set(['normal', 'emission', 'metallicgloss', 'height', 'parallax', 'mask']);

export function padArchive(archive: number): string {
  return String(Math.max(0, Math.floor(archive))).padStart(3, '0');
}

/** Parses a texture file or asset name (extension already stripped); null when it is not a DFU texture name. */
export function parseDfuTextureName(name: string): DfuTextureName | null {
  const m = NAME_RE.exec(name.trim());
  if (!m) return null;
  const out: DfuTextureName = { archive: Number(m[1]), record: Number(m[2]), frame: m[3] === undefined ? 0 : Number(m[3]) };
  const a = m[4];
  const b = m[5];
  if (a && b) {
    out.dye = a;
    out.map = b;
  } else if (a) {
    if (MAP_SUFFIXES.has(a.toLowerCase())) out.map = a;
    else out.dye = a;
  }
  return out;
}

/** Canonical DFU name with a zero-padded archive. */
export function formatDfuTextureName(n: DfuTextureName): string {
  return `${padArchive(n.archive)}_${n.record}-${n.frame}${n.dye ? `_${n.dye}` : ''}${n.map ? `_${n.map}` : ''}`;
}

/** Every spelling to try for a lookup, canonical first: `002_5-0`, `2_5-0`, then `002_5` and `2_5` for frame 0. */
export function textureNameCandidates(archive: number, record: number, frame = 0, suffix: { dye?: string; map?: string } = {}): string[] {
  const tail = `${suffix.dye ? `_${suffix.dye}` : ''}${suffix.map ? `_${suffix.map}` : ''}`;
  const padded = padArchive(archive);
  const plain = String(Math.max(0, Math.floor(archive)));
  const out = [`${padded}_${record}-${frame}${tail}`, `${plain}_${record}-${frame}${tail}`];
  if (frame === 0) out.push(`${padded}_${record}${tail}`, `${plain}_${record}${tail}`);
  return [...new Set(out)];
}

/** Normalized lookup key (canonical padded name, lower case) for any spelling, or null. */
export function canonicalTextureKey(name: string): string | null {
  const parsed = parseDfuTextureName(name);
  return parsed ? formatDfuTextureName(parsed).toLowerCase() : null;
}
