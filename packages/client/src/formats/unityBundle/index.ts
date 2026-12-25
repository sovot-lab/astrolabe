import { canonicalTextureKey, parseDfuTextureName, textureNameCandidates } from './textureName.ts';
import {
  chunkedRangeSource,
  decodeTexture2D,
  decodeTextureArrayLayer,
  readUnityBundleTextures,
  type BundleTextureEntry,
  type DecodedTexture,
  type RangeSource,
  type ResourceReader,
  type UnityFsArchive,
} from './unityBundle.ts';

export * from './unityBundle.ts';
export * from './textureName.ts';
export { lz4BlockDecompress } from './lz4.ts';
export { dxtDecode } from './dxt.ts';
export { bc7Decode } from './bc7.ts';
export { unpackUnityCrunch } from './crunch.ts';

/** Largest single range read the bundle issues; the desktop caps reads at 16 MiB. */
export const BUNDLE_READ_CHUNK = 8 * 1024 * 1024;
const ARRAY_NAME_RE = /^(\d{1,3})-TexArray$/i;

/**
 * DFU texture replacements inside one .dfmod, indexed by replacement name. Texture2D assets match
 * `{archive:000}_{record}-{frame}` in padded or unpadded spelling; terrain `NNN-TexArray` arrays serve
 * frame 0 of each record as a layer.
 */
export class UnityTextureBundle {
  private readonly byKey = new Map<string, BundleTextureEntry>();
  private readonly arrays = new Map<number, BundleTextureEntry>();

  private constructor(
    readonly archive: UnityFsArchive,
    readonly entries: readonly BundleTextureEntry[],
    private readonly resource: ResourceReader,
  ) {
    for (const e of entries) {
      if (e.kind === 'array') {
        const m = ARRAY_NAME_RE.exec(e.name);
        if (m) this.arrays.set(Number(m[1]), e);
        continue;
      }
      const key = canonicalTextureKey(e.name) ?? e.name.toLowerCase();
      if (!this.byKey.has(key)) this.byKey.set(key, e);
    }
  }

  /** Reads only the container directory and object headers; pixels load per texture on demand. */
  static async open(source: RangeSource): Promise<UnityTextureBundle> {
    const { archive, textures, resource } = await readUnityBundleTextures(chunkedRangeSource(source, BUNDLE_READ_CHUNK));
    return new UnityTextureBundle(archive, textures, resource);
  }

  listTextureNames(): string[] {
    return this.entries.filter((e) => e.kind === 'texture2d').map((e) => e.name);
  }

  /** Bundle asset name serving archive/record/frame, or null. */
  findTextureName(archive: number, record: number, frame = 0): string | null {
    for (const cand of textureNameCandidates(archive, record, frame)) {
      const hit = this.byKey.get(canonicalTextureKey(cand) ?? cand.toLowerCase());
      if (hit) return hit.name;
    }
    const arr = this.arrays.get(archive);
    return arr && frame === 0 && record < (arr.depth ?? 0) ? `${arr.name}[${record}]` : null;
  }

  hasTexture(archive: number, record: number, frame = 0): boolean {
    return this.findTextureName(archive, record, frame) !== null;
  }

  /** Decodes a texture by any DFU name spelling (`002_0-0`, `2_0-0`, `2_0`), or null when the bundle lacks it. */
  async getTextureByName(name: string): Promise<DecodedTexture | null> {
    const parsed = parseDfuTextureName(name.replace(/\.png$/i, ''));
    if (parsed && !parsed.dye && !parsed.map) return this.getDfuTexture(parsed.archive, parsed.record, parsed.frame);
    const hit = this.byKey.get(canonicalTextureKey(name) ?? name.toLowerCase());
    return hit ? decodeTexture2D(await hit.object.read(), this.resource) : null;
  }

  async getDfuTexture(archive: number, record: number, frame = 0): Promise<DecodedTexture | null> {
    for (const cand of textureNameCandidates(archive, record, frame)) {
      const hit = this.byKey.get(canonicalTextureKey(cand) ?? cand.toLowerCase());
      if (hit) return decodeTexture2D(await hit.object.read(), this.resource);
    }
    const arr = this.arrays.get(archive);
    if (arr && frame === 0 && record < (arr.depth ?? 0)) {
      return decodeTextureArrayLayer(await arr.object.read(), record, this.resource);
    }
    return null;
  }
}
