export interface GlbEmbeddedTexture {
  materialIndex: number;
  mime: 'image/png' | 'image/jpeg' | 'image/webp';
  bytes: Uint8Array;
  name?: string;
}

const GLB_MAGIC = 0x46546c67; // 'glTF' little-endian
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // 'JSON' little-endian
const CHUNK_BIN = 0x004e4942; // 'BIN\0' little-endian
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const SUPPORTED_MIMES = new Set<GlbEmbeddedTexture['mime']>([
  'image/png',
  'image/jpeg',
  'image/webp',
]);

interface GltfBufferView {
  buffer?: number;
  byteOffset?: number;
  byteLength?: number;
}

interface GltfImage {
  bufferView?: number;
  mimeType?: string;
  name?: string;
}

interface GltfTexture {
  source?: number;
}

interface GltfMaterial {
  name?: string;
  pbrMetallicRoughness?: {
    baseColorTexture?: {
      index?: number;
    };
  };
}

interface GltfRoot {
  materials?: GltfMaterial[];
  textures?: GltfTexture[];
  images?: GltfImage[];
  bufferViews?: GltfBufferView[];
}

function isValidIndex(value: unknown, length: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length;
}

/** Extracts embedded base-color images from a glTF 2.0 binary (.glb) buffer. */
export function extractGlbTextures(glbBytes: Uint8Array): GlbEmbeddedTexture[] {
  if (!(glbBytes instanceof Uint8Array) || glbBytes.byteLength < 20) {
    return [];
  }

  const view = new DataView(glbBytes.buffer, glbBytes.byteOffset, glbBytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== GLB_VERSION) {
    return [];
  }
  const totalLength = view.getUint32(8, true);
  if (totalLength < 20 || totalLength > glbBytes.byteLength) {
    return [];
  }

  let jsonBytes: Uint8Array | null = null;
  let binBytes: Uint8Array | null = null;
  let offset = 12;

  while (offset + 8 <= totalLength) {
    const chunkLength = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    const chunkStart = offset + 8;
    const chunkEnd = chunkStart + chunkLength;
    if (chunkEnd < chunkStart || chunkEnd > totalLength) {
      return [];
    }
    if (chunkType === CHUNK_JSON && jsonBytes === null) {
      jsonBytes = glbBytes.subarray(chunkStart, chunkEnd);
    } else if (chunkType === CHUNK_BIN && binBytes === null) {
      binBytes = glbBytes.subarray(chunkStart, chunkEnd);
    }
    offset = chunkEnd;
  }

  if (jsonBytes === null || binBytes === null) {
    return [];
  }

  let root: GltfRoot;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8').decode(jsonBytes));
    if (!parsed || typeof parsed !== 'object') return [];
    root = parsed as GltfRoot;
  } catch {
    return [];
  }

  const materials = Array.isArray(root.materials) ? root.materials : [];
  const textures = Array.isArray(root.textures) ? root.textures : [];
  const images = Array.isArray(root.images) ? root.images : [];
  const bufferViews = Array.isArray(root.bufferViews) ? root.bufferViews : [];

  if (materials.length === 0 || textures.length === 0 || images.length === 0 || bufferViews.length === 0) {
    return [];
  }

  const results: GlbEmbeddedTexture[] = [];

  for (let materialIndex = 0; materialIndex < materials.length; materialIndex++) {
    const mat = materials[materialIndex];
    const texIndex = mat?.pbrMetallicRoughness?.baseColorTexture?.index;
    if (!isValidIndex(texIndex, textures.length)) continue;

    const sourceIndex = textures[texIndex]?.source;
    if (!isValidIndex(sourceIndex, images.length)) continue;

    const img = images[sourceIndex];
    if (!img || !isValidIndex(img.bufferView, bufferViews.length)) continue;

    const mime = img.mimeType as GlbEmbeddedTexture['mime'];
    if (typeof mime !== 'string' || !SUPPORTED_MIMES.has(mime)) continue;

    const bv = bufferViews[img.bufferView];
    if (!bv) continue;
    if (bv.buffer !== undefined && bv.buffer !== 0) continue;

    const byteOffset = bv.byteOffset ?? 0;
    const byteLength = bv.byteLength;
    if (
      typeof byteOffset !== 'number' ||
      !Number.isInteger(byteOffset) ||
      byteOffset < 0 ||
      typeof byteLength !== 'number' ||
      !Number.isInteger(byteLength) ||
      byteLength <= 0 ||
      byteLength > MAX_IMAGE_BYTES ||
      byteOffset + byteLength > binBytes.byteLength
    ) {
      continue;
    }

    const bytes = new Uint8Array(byteLength);
    bytes.set(binBytes.subarray(byteOffset, byteOffset + byteLength));

    const name =
      typeof img.name === 'string' && img.name.length > 0
        ? img.name
        : typeof mat?.name === 'string' && mat.name.length > 0
          ? mat.name
          : undefined;

    if (name !== undefined) {
      results.push({ materialIndex, mime, bytes, name });
    } else {
      results.push({ materialIndex, mime, bytes });
    }
  }

  return results;
}
