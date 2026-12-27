import type { AstrolabeDocument, AuthoringStageKind, RmbBlockData, StageEnvironment, Vec3 } from '@astrolabe/core';
import { rmbSourceFromAsset, SpatialWorld, type FloorLevelBookmark, type SpatialMeshInstance } from '@astrolabe/spatial';
import type { CompileResult, TargetId } from '@astrolabe/targets';
import type { AssetSource, RgbaImage, SpriteKind } from '../assetSource.ts';
import { collectSceneGeometry } from './chunkBatcher.ts';
import { mergeStageAndClassicLiquids } from './classicWaterPlanes.ts';
import { resolveStageDungeonTextureTable } from './dungeonTextureTables.ts';
import { buildStageLiquidChunks } from './liquidMeshes.ts';
import {
  buildOverworldSurroundings,
  type EditableBoundsOverlayInfo,
  type OverworldSlotOverlayInfo,
} from './overworldTerrain.ts';
import { buildStageGroundChunks } from './rmbMeshBuilder.ts';
import { SceneGeometryCache } from './sceneGeometryCache.ts';
import {
  createBillboardGroupGpu,
  createMeshVao,
  packBillboardInstances,
  uploadRgbaTexture,
  type BillboardGpuGroup,
  type DynamicGpuBatch,
  type StaticGpuChunk,
} from './gpuResources.ts';

const MAX_GL_TEXTURES = 384;

function readImageToRgba(source: ImageBitmap | HTMLImageElement, width: number, height: number): RgbaImage | null {
  if (width <= 0 || height <= 0) return null;
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(source as CanvasImageSource, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(source as CanvasImageSource, 0, 0, width, height);
      const data = ctx.getImageData(0, 0, width, height).data;
      return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    }
  }
  return null;
}

/** Decodes raw PNG/JPEG/WebP bytes into RGBA pixels in browser contexts, returning null in headless Node. */
export async function decodeBlobImageToRgba(bytes: Uint8Array): Promise<RgbaImage | null> {
  if (bytes.byteLength === 0) return null;
  if (typeof Blob === 'undefined') return null;
  const copy = new Uint8Array(bytes);
  const blob = new Blob([copy]);

  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(blob);
    try {
      return readImageToRgba(bmp, bmp.width, bmp.height);
    } finally {
      bmp.close?.();
    }
  }

  if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode blob image'));
        el.src = url;
      });
      return readImageToRgba(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  return null;
}

export class SceneGpuCache {
  private readonly gl: WebGL2RenderingContext;
  private readonly assets: AssetSource;
  private readonly onTextureReady: () => void;

  glTextures = new Map<string, WebGLTexture>();
  private loadingTextures = new Set<string>();
  /** Keys showing the missing checkerboard, with the build that last asked for them. */
  private failedTextures = new Map<string, number>();
  private buildCount = 0;
  loadedSpriteSizes = new Map<string, { w: number; h: number }>();

  staticChunks: StaticGpuChunk[] = [];
  dynamicBatches: DynamicGpuBatch[] = [];
  billboardGroups: BillboardGpuGroup[] = [];
  blockIndexById = new Map<string, number>();
  spatialWorld = new SpatialWorld();
  overworldSlotInfo: OverworldSlotOverlayInfo | null = null;
  editableBoundsInfo: EditableBoundsOverlayInfo | null = null;
  lastMeshCount = 0;

  private bookmarkCacheDoc: AstrolabeDocument | null = null;
  private bookmarkCache: FloorLevelBookmark[] = [];
  private lastStructSig = '';
  private lastDynamicSig = '';
  private lastDocRef: AstrolabeDocument | null = null;
  private spriteSizeRevision = 0;
  private builtSpriteSizeRevision = 0;
  private lastBuiltDocId = '';
  private lastTextureScope = '';
  private readonly geometry = new SceneGeometryCache();
  private readonly storedRmbs = new Map<string, RmbBlockData>();
  private readonly bvhs: NonNullable<ConstructorParameters<typeof SpatialWorld>[1]> = new WeakMap();
  private blobProvider: ((hash: string) => Uint8Array | undefined) | null = null;
  private disposed = false;
  private textureFrame: number | null = null;

  constructor(gl: WebGL2RenderingContext, assets: AssetSource, onTextureReady: () => void) {
    this.gl = gl;
    this.assets = assets;
    this.onTextureReady = onTextureReady;
  }

  /** Asset hashes never change meaning, so a parsed block stays valid for the session. */
  private storedRmb(hash: string, getBlob?: (hash: string) => Uint8Array | undefined): RmbBlockData | null {
    const known = this.storedRmbs.get(hash);
    if (known) return known;
    const rmb = getBlob ? rmbSourceFromAsset(hash, getBlob)?.rmb : undefined;
    if (rmb) this.storedRmbs.set(hash, rmb);
    return rmb ?? null;
  }

  /** Textures resolve back to back, so their redraws share one animation frame. */
  private scheduleTextureRender(): void {
    if (typeof requestAnimationFrame !== 'function') return this.onTextureReady();
    if (this.textureFrame !== null) return;
    this.textureFrame = requestAnimationFrame(() => {
      this.textureFrame = null;
      if (!this.disposed) this.onTextureReady();
    });
  }

  setBlobProvider(fn: ((hash: string) => Uint8Array | undefined) | null): void {
    if (this.blobProvider === fn) return;
    this.blobProvider = fn;
    this.invalidate();
  }

  invalidate(): void {
    this.lastStructSig = '';
    this.lastDynamicSig = '';
    this.lastDocRef = null;
    this.geometry.reset();
    this.bookmarkCacheDoc = null;
  }

  getFloorBookmarks(doc: AstrolabeDocument): FloorLevelBookmark[] {
    if (this.bookmarkCacheDoc === doc && this.bookmarkCache.length > 0) {
      return this.bookmarkCache;
    }
    this.bookmarkCacheDoc = doc;
    this.bookmarkCache = this.spatialWorld.computeFloorBookmarks(doc);
    return this.bookmarkCache;
  }

  private releaseMesh(c: StaticGpuChunk | DynamicGpuBatch): void {
    this.gl.deleteVertexArray(c.vao);
    for (const b of c.buffers) this.gl.deleteBuffer(b);
  }

  private releaseGroup(g: BillboardGpuGroup): void {
    this.gl.deleteVertexArray(g.vao);
    this.gl.deleteBuffer(g.quadVbo);
    this.gl.deleteBuffer(g.quadIbo);
    this.gl.deleteBuffer(g.instanceVbo);
  }

  clearGlScene(): void {
    for (const c of this.staticChunks) this.releaseMesh(c);
    this.staticChunks = [];
    for (const d of this.dynamicBatches) this.releaseMesh(d);
    this.dynamicBatches = [];
    for (const g of this.billboardGroups) this.releaseGroup(g);
    this.billboardGroups = [];
  }

  dispose(): void {
    this.disposed = true;
    if (this.textureFrame !== null) cancelAnimationFrame(this.textureFrame);
    this.clearGlScene();
    for (const tex of this.glTextures.values()) this.gl.deleteTexture(tex);
    this.glTextures.clear();
    this.loadingTextures.clear();
    this.loadedSpriteSizes.clear();
  }

  private evictTextures(neededKeys?: ReadonlySet<string>): void {
    if (neededKeys) {
      for (const [key, tex] of this.glTextures) {
        if (!neededKeys.has(key)) {
          this.gl.deleteTexture(tex);
          this.glTextures.delete(key);
        }
      }
      return;
    }
    while (this.glTextures.size >= MAX_GL_TEXTURES) {
      const oldest = this.glTextures.keys().next().value;
      if (oldest === undefined) break;
      const tex = this.glTextures.get(oldest);
      if (tex) this.gl.deleteTexture(tex);
      this.glTextures.delete(oldest);
    }
  }

  private updateBillboardGroupSizing(textureKey: string, img: RgbaImage): void {
    if (!img.worldWidthM || !img.worldHeightM) return;
    const gl = this.gl;
    for (const grp of this.billboardGroups) {
      if (grp.data.textureKey !== textureKey || grp.data.spriteKind === 'light') continue;
      let changed = false;
      for (const item of grp.data.items) {
        if (!item.isClassicFlat) continue;
        const width = Number((img.worldWidthM * item.scaleX).toFixed(3));
        const height = Number((img.worldHeightM * item.scaleY).toFixed(3));
        changed ||= width !== item.width || height !== item.height;
        item.width = width;
        item.height = height;
      }
      if (changed) {
        const instData = packBillboardInstances(grp.data, this.loadedSpriteSizes);
        gl.bindBuffer(gl.ARRAY_BUFFER, grp.instanceVbo);
        gl.bufferData(gl.ARRAY_BUFFER, instData, gl.DYNAMIC_DRAW);
      }
    }
  }

  ensureTexture(
    textureKey: string,
    archive: number,
    record: number,
    mode: 'arena2' | 'fallback',
    spriteKind?: SpriteKind,
    blobGetter?: (hash: string) => Uint8Array | undefined,
  ): WebGLTexture {
    const gl = this.gl;
    const existing = this.glTextures.get(textureKey);
    if (existing) {
      // Refresh LRU position cleanly.
      this.glTextures.delete(textureKey);
      this.glTextures.set(textureKey, existing);
      const sz = this.loadedSpriteSizes.get(textureKey);
      if (sz) {
        this.updateBillboardGroupSizing(textureKey, { width: 1, height: 1, rgba: new Uint8Array(), worldWidthM: sz.w, worldHeightM: sz.h });
      }
      // A failed read may work later. Once per build, not per call, so a bad record cannot loop redraws.
      const failedAt = this.failedTextures.get(textureKey);
      if (failedAt !== undefined && failedAt < this.buildCount && mode === 'arena2') {
        this.requestArena2Texture(textureKey, archive, record, spriteKind);
      }
      return existing;
    }

    this.evictTextures();
    const isBlob = textureKey.startsWith('blob:');
    const cutout = Boolean(spriteKind);
    const proc = spriteKind
      ? this.assets.getProceduralSprite(spriteKind)
      : this.assets.getProceduralTexture(archive, record);
    const tex = uploadRgbaTexture(gl, proc, cutout);
    this.glTextures.set(textureKey, tex);

    if (isBlob) {
      if (!this.loadingTextures.has(textureKey)) {
        const hash = textureKey.slice('blob:'.length);
        const bytes = (blobGetter ?? this.blobProvider)?.(hash);
        if (bytes && bytes.byteLength > 0) {
          this.loadingTextures.add(textureKey);
          void decodeBlobImageToRgba(bytes)
            .then((decoded) => {
              this.loadingTextures.delete(textureKey);
              if (this.disposed || !decoded) return;
              const updated = uploadRgbaTexture(gl, decoded, false);
              const prev = this.glTextures.get(textureKey);
              this.glTextures.set(textureKey, updated);
              if (prev && prev !== updated) gl.deleteTexture(prev);
              this.scheduleTextureRender();
            })
            .catch(() => {
              this.loadingTextures.delete(textureKey);
            });
        }
      }
      return tex;
    }

    this.failedTextures.delete(textureKey);
    if (mode === 'arena2') this.requestArena2Texture(textureKey, archive, record, spriteKind);
    return tex;
  }

  private requestArena2Texture(textureKey: string, archive: number, record: number, spriteKind?: SpriteKind): void {
    if (!this.assets.connected || this.loadingTextures.has(textureKey)) return;
    const gl = this.gl;
    const cutout = Boolean(spriteKind);
    this.loadingTextures.add(textureKey);
    if (this.failedTextures.has(textureKey)) this.failedTextures.set(textureKey, this.buildCount);
    const scopeAtLoad = this.lastTextureScope;
    void this.assets.getTextureRgba(archive, record, 'arena2', cutout, spriteKind).then((realImg) => {
      // A pack or mode switch while decoding means this image belongs to the previous texture set.
      if (this.disposed || scopeAtLoad !== this.lastTextureScope) return;
      this.loadingTextures.delete(textureKey);
      if (realImg === this.assets.getMissingCheckerboard()) {
        const repeat = this.failedTextures.has(textureKey);
        this.failedTextures.set(textureKey, this.buildCount);
        if (repeat) return;
      } else {
        this.failedTextures.delete(textureKey);
      }
      const updated = uploadRgbaTexture(gl, realImg, cutout);
      const prev = this.glTextures.get(textureKey);
      this.glTextures.set(textureKey, updated);
      if (prev) gl.deleteTexture(prev);
      if (realImg.worldWidthM && realImg.worldHeightM) {
        this.loadedSpriteSizes.set(textureKey, { w: realImg.worldWidthM, h: realImg.worldHeightM });
        // Pick meshes are built from these sizes.
        if (spriteKind) this.spriteSizeRevision++;
        this.updateBillboardGroupSizing(textureKey, realImg);
      }
      this.scheduleTextureRender();
    });
  }

  ensureGlTexture(
    archive: number,
    record: number,
    mode: 'arena2' | 'fallback',
    spriteKind?: SpriteKind,
  ): WebGLTexture {
    const key = spriteKind ? `${mode}:${spriteKind}:${archive}:${record}` : `${mode}:${archive}:${record}`;
    return this.ensureTexture(key, archive, record, mode, spriteKind);
  }

  ensureSceneCurrent(
    doc: AstrolabeDocument,
    compile: CompileResult | null,
    selectedNodeIds: ReadonlySet<string>,
    walkAnimOffsets: ReadonlyMap<string, Vec3>,
    patrolPreviewOffsets: ReadonlyMap<string, Vec3>,
    stageId = '',
    stageEnv: StageEnvironment | null = null,
    stageKind: AuthoringStageKind = 'dungeon',
    overworldSurroundings = false,
    blobsGetter?: (hash: string) => Uint8Array | undefined,
    extraDynamicIds?: ReadonlySet<string>,
  ): void {
    const getBlob = blobsGetter ?? this.blobProvider ?? undefined;
    const targetId: TargetId = compile?.target ?? this.assets.activeTargetId ?? 'dfu';
    this.assets.activeTargetId = targetId;
    const forkState = this.assets.forkGround.getState(targetId);
    const textureScope = this.assets.getTextureScopeKey();
    if (textureScope !== this.lastTextureScope) {
      for (const tex of this.glTextures.values()) this.gl.deleteTexture(tex);
      this.glTextures.clear();
      this.loadingTextures.clear();
      this.loadedSpriteSizes.clear();
      this.lastTextureScope = textureScope;
      this.lastStructSig = '';
    }
    const g = stageEnv?.ground;
    const skyKey = stageEnv?.atmosphere.skybox ?? 'dungeon_dark';
    const groundSig = g
      ? g.mode === 'groundSnap'
        ? `gs:${g.padHalfExtentM}:${g.padY}:${skyKey}`
        : g.mode === 'rmbTiles'
          ? `rmb:${g.blockWidth}x${g.blockHeight}:${skyKey}`
          : g.mode === 'land'
            ? `land:${g.terrainBlobHash}:${g.config.gridX}x${g.config.gridZ}:${g.config.cellSize}:${g.config.origin[0]},${g.config.origin[1]}`
            : g.mode
      : 'grid';
    const liquids = mergeStageAndClassicLiquids(doc, stageEnv?.liquids ?? []);
    const liquidSig = liquids
      .map((l) => `${l.key}:${l.kind}:${l.t[0]},${l.t[1]},${l.t[2]}:${l.size[0]}x${l.size[1]}:${l.depth}:${l.color[0]},${l.color[1]},${l.color[2]},${l.color[3]}`)
      .join(';');
    const forkSig = `fk:${targetId}:${forkState.connected ? 1 : 0}:${textureScope}:${this.assets.forkGround.revision}`;
    const slotSig = overworldSurroundings
      ? `ow1:${doc.stage.pixelX ?? 0}:${doc.stage.pixelY ?? 0}:${doc.stage.worldClimate ?? 231}:${doc.stage.entranceBlock ?? ''}:${forkSig}`
      : `ow0:${forkSig}`;
    const docStageKey = `${doc.id}:${stageId}`;
    const dungeonTextures = stageKind === 'dungeon'
      ? { worldClimate: doc.stage.worldClimate, table: resolveStageDungeonTextureTable(doc.stage) }
      : undefined;
    const texTableSig = dungeonTextures ? `tt:${dungeonTextures.worldClimate}:${dungeonTextures.table.join(',')}` : 'tt0';
    const roadsSig = (stageEnv?.roads ?? [])
      .map((r) => `${r.id}:${r.surface}:${r.widthM}:${r.blendWidthM}:${r.points.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)},${p[2].toFixed(1)}`).join('|')}`)
      .join(';');
    const structSig = `${docStageKey}:${stageKind}:${doc.assetMode}:${targetId}:${groundSig}:${liquidSig}:${slotSig}:${texTableSig}:${roadsSig}`;
    const dynIds = new Set<string>(selectedNodeIds);
    for (const id of walkAnimOffsets.keys()) dynIds.add(id);
    for (const id of patrolPreviewOffsets.keys()) dynIds.add(id);
    if (extraDynamicIds) {
      for (const id of extraDynamicIds) dynIds.add(id);
    }
    const dynSig = [...dynIds].sort().join(',');

    const docChanged = this.lastDocRef !== doc;
    if (structSig === this.lastStructSig && !docChanged && dynSig === this.lastDynamicSig && this.builtSpriteSizeRevision === this.spriteSizeRevision) {
      return;
    }

    const docIdSwitched = Boolean(this.lastBuiltDocId && this.lastBuiltDocId !== docStageKey);
    this.lastDocRef = doc;
    this.lastBuiltDocId = docStageKey;
    this.lastStructSig = structSig;
    this.lastDynamicSig = dynSig;
    this.builtSpriteSizeRevision = this.spriteSizeRevision;
    this.buildCount++;
    const sceneData = collectSceneGeometry(
      doc,
      (modelId) => this.assets.getArch3dMesh(modelId),
      targetId,
      { dynamicNodeIds: dynIds, getBlob, dungeonTextures, spriteSizes: this.loadedSpriteSizes, cache: this.geometry },
    );
    const groundData = buildStageGroundChunks(doc, stageEnv, (name, key) => (key ? this.storedRmb(key, getBlob) : this.assets.getRmbBlock(name)), getBlob);
    const liquidChunks = buildStageLiquidChunks(liquids, doc.assetMode, sceneData.blockIndexById);
    const owData = buildOverworldSurroundings({
      doc,
      stageKind,
      stageEnv,
      enabled: overworldSurroundings,
      assets: this.assets,
      targetId,
      forkGround: this.assets.forkGround,
      arena2FolderId: this.assets.folder?.id ?? null,
    });
    this.overworldSlotInfo = owData.slotInfo;
    this.editableBoundsInfo = owData.editableBounds;
    const staticChunksData = [...groundData.chunks, ...owData.chunks, ...sceneData.staticChunks, ...liquidChunks];
    const allBillboards = [...sceneData.billboardGroups, ...owData.billboards];
    const spatialInstances = [...groundData.spatial, ...owData.spatial, ...sceneData.spatialInstances];

    const neededTexKeys = new Set<string>();
    for (const c of staticChunksData) neededTexKeys.add(c.textureKey);
    for (const d of sceneData.dynamicParts) neededTexKeys.add(d.textureKey);
    for (const g of allBillboards) neededTexKeys.add(g.textureKey);
    if (docIdSwitched) {
      this.evictTextures(neededTexKeys);
    }

    const gl = this.gl;
    this.blockIndexById = sceneData.blockIndexById;
    this.spatialWorld = new SpatialWorld(spatialInstances, this.bvhs);

    // Data kept from the last build is the same object, so its buffers stay; the rest is released below.
    const oldStatic = new Map(this.staticChunks.map((c) => [c.data, c]));
    const oldDynamic = new Map(this.dynamicBatches.map((d) => [d.data, d]));
    const oldGroups = new Map(this.billboardGroups.map((g) => [g.data, g]));
    this.staticChunks = [];
    this.dynamicBatches = [];
    this.billboardGroups = [];

    for (const c of staticChunksData) {
      this.ensureTexture(c.textureKey, c.archive, c.record, doc.assetMode, undefined, getBlob);
      let chunk = oldStatic.get(c);
      if (!oldStatic.delete(c)) {
        const gpu = createMeshVao(gl, c.positions, c.normals, c.uvs, c.blockIndices, c.tints, c.indices);
        chunk = { data: c, vao: gpu.vao, buffers: gpu.buffers, indexCount: c.indices.length };
      }
      this.staticChunks.push(chunk!);
    }
    for (const d of sceneData.dynamicParts) {
      this.ensureTexture(d.textureKey, d.archive, d.record, doc.assetMode, undefined, getBlob);
      let batch = oldDynamic.get(d);
      if (!oldDynamic.delete(d)) {
        const gpu = createMeshVao(gl, d.positions, d.normals, d.uvs, d.blockIndices, d.tints, d.indices);
        batch = { data: d, vao: gpu.vao, buffers: gpu.buffers, indexCount: d.indices.length };
      }
      this.dynamicBatches.push(batch!);
    }
    for (const g of allBillboards) {
      this.ensureTexture(g.textureKey, g.archive, g.record, doc.assetMode, g.spriteKind, getBlob);
      let group = oldGroups.get(g);
      if (!oldGroups.delete(g)) group = createBillboardGroupGpu(gl, g, this.loadedSpriteSizes);
      this.billboardGroups.push(group!);
    }
    for (const c of oldStatic.values()) this.releaseMesh(c);
    for (const d of oldDynamic.values()) this.releaseMesh(d);
    for (const g of oldGroups.values()) this.releaseGroup(g);

    this.lastMeshCount = this.staticChunks.length + this.dynamicBatches.length + this.billboardGroups.length;
  }
}
