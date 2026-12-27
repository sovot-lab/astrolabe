import {
  BsaArchive,
  ClassicBsa,
  createDefaultPalette,
  createDocumentFromClassicBlock,
  createDocumentFromClassicDungeon,
  DaggerSndArchive,
  decodeTextureRecordRgba,
  flatWorldDimensions,
  listNamedSounds,
  mapPixel,
  parseArch3dMesh,
  parseBsaArchive,
  parsePakMap,
  parsePalette,
  parseRmbBlock,
  readDungeons,
  readLocationExterior,
  readTextureDimensions,
  REGION_NAMES,
  regionAtPixel,
  terrainClimateAt,
  textureArchiveFileName,
  WoodsFile,
  type Arch3dMesh,
  type AstrolabeDocument,
  type DungeonRecord,
  type LocationExterior,
  type NamedSoundEntry,
  type PakMap,
  type Palette,
  type RmbBlockData,
} from '@astrolabe/core';
import { buildWoodcroftReliquaryDocument } from './classicDungeonBuilder.ts';
import type { TargetId } from '@astrolabe/targets';
import {
  detectArena2Folder,
  listArena2Entries,
  openArena2Folder,
  readArena2File,
  rememberFolder,
} from './desktopBridge.ts';
import type { FolderRef } from '../platform/types.ts';
import type { ClassicArch3dPropDef } from './assetCatalog.ts';
import { ForkGroundSource } from './forkGroundSource.ts';
import { ForkRegistry } from './forkRegistry.ts';
import { TexturePackManager, forkPacksFromProfile, type TexturePackForkContext } from './texturePackManager.ts';
import { renderArch3dIsometricThumbnail } from './render/archThumbRenderer.ts';

export type SpriteKind = 'flat' | 'light' | 'spawn' | 'exit' | 'encounter' | 'loot' | 'scenario';

export interface VerifiedArch3dProp extends ClassicArch3dPropDef {
  thumbArchive: number;
  thumbRecord: number;
}

export interface RgbaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
  worldWidthM?: number;
  worldHeightM?: number;
}

export interface ClassicDungeonSummary {
  name: string;
  regionIndex: number;
  regionName: string;
  locationIndex: number;
  locationId: number;
  blockCount: number;
}

export interface OverworldSlotPreset {
  id: string;
  label: string;
  pixelX: number;
  pixelY: number;
  regionIndex: number;
  worldClimate: number;
  entranceBlock: string;
}

const DEFAULT_OVERWORLD_SLOTS: readonly OverworldSlotPreset[] = [
  { id: 'privateers-hold', label: "Privateer's Hold (Daggerfall Coast)", pixelX: 109, pixelY: 158, regionIndex: 17, worldClimate: 231, entranceBlock: 'CUSTAA30.RMB' },
  { id: 'scourg-barrow', label: 'Scourg Barrow (Dragontail Mountains)', pixelX: 958, pixelY: 450, regionIndex: 1, worldClimate: 226, entranceBlock: 'CUSTAA10.RMB' },
  { id: 'shedungent', label: 'Shedungent (Wrothgarian Mountains)', pixelX: 966, pixelY: 50, regionIndex: 16, worldClimate: 226, entranceBlock: 'CUSTAA19.RMB' },
  { id: 'daggerfall-outskirts', label: 'Daggerfall Outskirts (Temperate)', pixelX: 207, pixelY: 213, regionIndex: 17, worldClimate: 231, entranceBlock: 'PALAAA01.RMB' },
  { id: 'sentinel-desert', label: "Sentinel Gate (Alik'r / Subtropical)", pixelX: 397, pixelY: 343, regionIndex: 20, worldClimate: 229, entranceBlock: 'PALAAA01.RMB' },
  { id: 'tigonus-swamp', label: 'Tigonus Swamp Outpost', pixelX: 566, pixelY: 298, regionIndex: 48, worldClimate: 228, entranceBlock: 'GRVEAL00.RMB' },
];

export class AssetSource {
  folder: FolderRef | null = null;
  readonly forkGround = new ForkGroundSource();
  readonly forks = new ForkRegistry(this.forkGround);
  activeTargetId: TargetId = 'dfu';
  readonly texturePacks = new TexturePackManager(() => this.textureForkContext());
  private fileMap = new Map<string, string>();
  private blocksBsa: ClassicBsa | null = null;
  private arch3dBsa: BsaArchive | null = null;
  private mapsBsa: BsaArchive | null = null;
  private woodsFile: WoodsFile | null = null;
  private climateMap: PakMap | null = null;
  private politicMap: PakMap | null = null;
  private sndArchive: DaggerSndArchive | null = null;
  private dungeons: DungeonRecord[] = [];
  private dungeonSummaries: ClassicDungeonSummary[] = [];
  private availableArch3dCache = new WeakMap<readonly ClassicArch3dPropDef[], VerifiedArch3dProp[]>();
  private palette: Palette = createDefaultPalette();
  private textureArchives = new Map<number, Promise<Uint8Array | null>>();
  private decodedTextures = new Map<string, RgbaImage>();
  private decodedMeshes = new Map<number, Arch3dMesh | null>();
  private parsedRmbCache = new Map<string, RmbBlockData | null>();
  private fallbackTextures = new Map<string, RgbaImage>();
  private thumbUrls = new Map<string, string>();
  private archThumbUrls = new Map<string, string>();
  private missingAssets = new Set<string>();
  private badTextureArchives = new Set<number>();
  private badTextureRecords = new Set<string>();
  private missingListeners = new Set<(keys: string[]) => void>();
  private missingCheckerboard: RgbaImage | null = null;
  private rdbNames: string[] = [];
  private rmbNames: string[] = [];

  get connected(): boolean {
    return this.blocksBsa !== null && this.arch3dBsa !== null;
  }

  get folderName(): string | null {
    return this.folder?.name ?? null;
  }

  get hasSoundArchive(): boolean {
    return this.sndArchive !== null && this.sndArchive.recordCount > 0;
  }

  listSoundCatalog(query?: string): NamedSoundEntry[] {
    const named = listNamedSounds(query);
    if (!this.sndArchive) return named;
    const seen = new Set<number>(named.map((e) => e.id));
    const q = query?.trim().toLowerCase() ?? '';
    const extra: NamedSoundEntry[] = [];
    for (const id of this.sndArchive.listRecordIds()) {
      if (seen.has(id)) continue;
      seen.add(id);
      const entry: NamedSoundEntry = { id, name: `Sound #${id}`, category: 'other' };
      if (!q || entry.name.toLowerCase().includes(q) || entry.category.includes(q) || String(id).includes(q)) {
        extra.push(entry);
      }
    }
    extra.sort((a, b) => a.id - b.id);
    return [...named, ...extra];
  }

  getSoundPcm(soundIndex: number): Uint8Array | null {
    if (!this.sndArchive || !Number.isFinite(soundIndex) || soundIndex < 0) return null;
    return this.sndArchive.getRecordPcm(Math.floor(soundIndex));
  }

  getBlocksBsa(): ClassicBsa | null {
    return this.blocksBsa;
  }

  getMissingAssets(): string[] {
    return [...this.missingAssets];
  }

  clearMissingAssets(): void {
    if (this.missingAssets.size === 0) return;
    this.missingAssets.clear();
    for (const cb of this.missingListeners) cb([]);
  }

  onMissingChange(listener: (keys: string[]) => void): () => void {
    this.missingListeners.add(listener);
    return () => this.missingListeners.delete(listener);
  }

  private recordMissing(key: string): void {
    if (this.missingAssets.has(key)) return;
    this.missingAssets.add(key);
    const list = [...this.missingAssets];
    for (const cb of this.missingListeners) cb(list);
  }

  private setBounded<K, V>(map: Map<K, V>, key: K, val: V, maxEntries: number): void {
    if (map.has(key)) map.delete(key);
    map.set(key, val);
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  getMissingCheckerboard(): RgbaImage {
    if (this.missingCheckerboard) return this.missingCheckerboard;
    const w = 32;
    const h = 32;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const magenta = (((x >> 3) ^ (y >> 3)) & 1) === 0;
        const i = (y * w + x) * 4;
        rgba[i] = magenta ? 255 : 18;
        rgba[i + 1] = magenta ? 0 : 12;
        rgba[i + 2] = magenta ? 255 : 22;
        rgba[i + 3] = 255;
      }
    }
    this.missingCheckerboard = { width: w, height: h, rgba };
    return this.missingCheckerboard;
  }

  async connectAuto(): Promise<boolean> {
    const found = await detectArena2Folder();
    if (!found) return false;
    return this.loadFolder(found);
  }

  /** Null means the picker was cancelled; false means the chosen folder lacks the archives. */
  async connectInteractive(): Promise<boolean | null> {
    const chosen = await openArena2Folder();
    if (!chosen) return null;
    const ok = await this.loadFolder(chosen);
    if (ok) await rememberFolder('arena2', chosen.id);
    return ok;
  }

  async loadFolder(folder: FolderRef): Promise<boolean> {
    const entries = await listArena2Entries(folder.id);
    const map = new Map<string, string>();
    for (const e of entries) {
      if (e.kind === 'file') {
        map.set(e.name.toUpperCase(), e.name);
      }
    }
    const blocksName = map.get('BLOCKS.BSA');
    const archName = map.get('ARCH3D.BSA');
    if (!blocksName || !archName) {
      return false;
    }

    const mapsName = map.get('MAPS.BSA');
    const woodsName = map.get('WOODS.WLD');
    const climateName = map.get('CLIMATE.PAK');
    const politicName = map.get('POLITIC.PAK');
    const sndName = map.get('DAGGER.SND');
    const [blocksBytes, archBytes, mapsBytes, woodsBytes, climateBytes, politicBytes, sndBytes] = await Promise.all([
      readArena2File(folder.id, blocksName),
      readArena2File(folder.id, archName),
      mapsName ? readArena2File(folder.id, mapsName) : Promise.resolve(null),
      woodsName ? readArena2File(folder.id, woodsName) : Promise.resolve(null),
      climateName ? readArena2File(folder.id, climateName) : Promise.resolve(null),
      politicName ? readArena2File(folder.id, politicName) : Promise.resolve(null),
      sndName ? readArena2File(folder.id, sndName) : Promise.resolve(null),
    ]);
    if (!blocksBytes || !archBytes) return false;

    const blocksBsa = ClassicBsa.fromBytes(blocksBytes);
    const arch3dBsa = parseBsaArchive(archBytes);

    const palName = map.get('ART_PAL.COL') ?? map.get('PAL.PAL') ?? map.get('OLDMAP.PAL');
    if (palName) {
      const palBytes = await readArena2File(folder.id, palName);
      if (palBytes) {
        try {
          this.palette = parsePalette(palBytes);
        } catch {
          this.palette = createDefaultPalette();
        }
      }
    }

    this.folder = folder;
    this.fileMap = map;
    this.blocksBsa = blocksBsa;
    this.arch3dBsa = arch3dBsa;
    this.mapsBsa = null;
    this.woodsFile = null;
    this.climateMap = null;
    this.politicMap = null;
    this.sndArchive = null;
    this.dungeons = [];
    this.dungeonSummaries = [];
    this.availableArch3dCache = new WeakMap();
    if (mapsBytes) {
      try {
        this.mapsBsa = parseBsaArchive(mapsBytes);
        this.dungeons = readDungeons(this.mapsBsa);
        this.dungeonSummaries = this.dungeons.map((d) => ({
          name: d.name || `Dungeon #${d.locationId}`,
          regionIndex: d.regionIndex,
          regionName: REGION_NAMES[d.regionIndex] ?? `Region ${d.regionIndex}`,
          locationIndex: d.locationIndex,
          locationId: d.locationId,
          blockCount: d.blocks.length,
        }));
      } catch {
        this.mapsBsa = null;
        this.dungeons = [];
        this.dungeonSummaries = [];
      }
    }
    if (woodsBytes) {
      try {
        this.woodsFile = WoodsFile.fromBytes(woodsBytes);
      } catch {
        this.woodsFile = null;
      }
    }
    if (climateBytes) {
      try {
        this.climateMap = parsePakMap(climateBytes);
      } catch {
        this.climateMap = null;
      }
    }
    if (politicBytes) {
      try {
        this.politicMap = parsePakMap(politicBytes);
      } catch {
        this.politicMap = null;
      }
    }
    if (sndBytes) {
      try {
        this.sndArchive = DaggerSndArchive.fromBytes(sndBytes);
      } catch {
        this.sndArchive = null;
      }
    }
    this.textureArchives.clear();
    this.badTextureArchives.clear();
    this.badTextureRecords.clear();
    this.parsedRmbCache.clear();
    this.decodedTextures.clear();
    this.decodedMeshes.clear();
    this.thumbUrls.clear();
    this.archThumbUrls.clear();
    this.missingAssets.clear();
    for (const cb of this.missingListeners) cb([]);
    this.rdbNames = this.blocksBsa.entries
      .map((e) => e.name)
      .filter((n) => n.toUpperCase().endsWith('.RDB'))
      .sort((a, b) => a.localeCompare(b));
    this.rmbNames = this.blocksBsa.entries
      .map((e) => e.name)
      .filter((n) => n.toUpperCase().endsWith('.RMB'))
      .sort((a, b) => a.localeCompare(b));

    return true;
  }

  listClassicRdbBlockNames(): string[] {
    return this.rdbNames;
  }

  listClassicRmbBlockNames(): string[] {
    return this.rmbNames;
  }

  getRmbBlock(blockName: string): RmbBlockData | null {
    const upper = blockName.toUpperCase();
    if (this.parsedRmbCache.has(upper)) {
      return this.parsedRmbCache.get(upper) ?? null;
    }
    if (!this.blocksBsa) return null;
    const idx = this.blocksBsa.findByName(upper);
    if (idx === undefined) {
      this.parsedRmbCache.set(upper, null);
      return null;
    }
    try {
      const parsed = parseRmbBlock(this.blocksBsa.record(idx), upper);
      this.parsedRmbCache.set(upper, parsed);
      return parsed;
    } catch {
      this.parsedRmbCache.set(upper, null);
      return null;
    }
  }

  listClassicDungeons(): ClassicDungeonSummary[] {
    return this.dungeonSummaries;
  }

  getWoodsFile(): WoodsFile | null {
    return this.woodsFile;
  }

  getClimateAt(pixelX: number, pixelY: number): number {
    if (!this.climateMap) return 231;
    const v = terrainClimateAt(this.climateMap, pixelX, pixelY);
    return v >= 223 && v <= 232 ? v : 231;
  }

  getRegionAt(pixelX: number, pixelY: number): number {
    if (!this.politicMap) return -1;
    return regionAtPixel(this.politicMap, pixelX, pixelY);
  }

  getLocationExterior(regionIndex: number, locationIndex: number): LocationExterior | undefined {
    if (!this.mapsBsa) return undefined;
    return readLocationExterior(this.mapsBsa, regionIndex, locationIndex);
  }

  listNotableOverworldSlots(): readonly OverworldSlotPreset[] {
    return DEFAULT_OVERWORLD_SLOTS;
  }

  loadClassicDungeonDocument(regionIndex: number, locationId: number): AstrolabeDocument | null {
    if (!this.blocksBsa) return null;
    const found = this.dungeons.find(
      (d) => d.regionIndex === regionIndex && d.locationId === locationId,
    );
    if (!found) return null;
    const doc = createDocumentFromClassicDungeon(
      this.blocksBsa,
      {
        name: found.name,
        regionIndex: found.regionIndex,
        locationIndex: Math.max(0, found.locationIndex),
        locationType: found.map.locationType,
        dungeonType: found.map.dungeonType,
        discovered: found.map.discovered,
      },
      found.blocks.map((b) => ({
        x: b.x,
        z: b.z,
        blockName: b.blockName,
        isStartingBlock: b.isStartingBlock,
      })),
    );
    if (found.map.longitude !== 0 || found.map.latitude !== 0) {
      const px = mapPixel(found.map.longitude, found.map.latitude);
      doc.stage.pixelX = px.x;
      doc.stage.pixelY = px.y;
      doc.stage.worldClimate = this.getClimateAt(px.x, px.y);
    }
    const ext = found.locationIndex >= 0 ? this.getLocationExterior(found.regionIndex, found.locationIndex) : undefined;
    if (ext && ext.blockNames.length > 0 && ext.blockNames[0]!.toUpperCase().endsWith('.RMB')) {
      doc.stage.entranceBlock = ext.blockNames[0]!;
    }
    return doc;
  }

  loadClassicDungeonByName(query: string): AstrolabeDocument | null {
    const q = query.trim().toLowerCase();
    if (!q) return null;
    const exact = this.dungeons.find((d) => d.name.toLowerCase() === q);
    const hit = exact ?? this.dungeons.find((d) => d.name.toLowerCase().includes(q));
    if (!hit) return null;
    return this.loadClassicDungeonDocument(hit.regionIndex, hit.locationId);
  }

  loadClassicBlockDocument(blockName: string): AstrolabeDocument | null {
    if (!this.blocksBsa) return null;
    const upper = blockName.toUpperCase();
    const idx = this.blocksBsa.findByName(upper);
    if (idx === undefined) return null;
    return createDocumentFromClassicBlock(this.blocksBsa, idx);
  }

  loadWoodcroftReliquaryDocument(): AstrolabeDocument | null {
    if (!this.blocksBsa) return null;
    return buildWoodcroftReliquaryDocument(this.blocksBsa);
  }

  getArch3dMesh(modelId: number): Arch3dMesh | null {
    if (modelId <= 0 || !this.arch3dBsa) return null;
    if (this.decodedMeshes.has(modelId)) {
      const cached = this.decodedMeshes.get(modelId) ?? null;
      if (!cached) this.recordMissing(`ARCH3D:${modelId}`);
      return cached;
    }
    const record = this.arch3dBsa.recordById(modelId);
    if (!record) {
      this.decodedMeshes.set(modelId, null);
      this.recordMissing(`ARCH3D:${modelId}`);
      return null;
    }
    try {
      const mesh = parseArch3dMesh(record, modelId);
      this.decodedMeshes.set(modelId, mesh);
      return mesh;
    } catch {
      this.decodedMeshes.set(modelId, null);
      this.recordMissing(`ARCH3D:${modelId}`);
      return null;
    }
  }

  private async loadTextureArchive(archive: number): Promise<Uint8Array | null> {
    if (!this.folder || this.badTextureArchives.has(archive)) return null;
    const existing = this.textureArchives.get(archive);
    if (existing) return existing;
    const fileName = textureArchiveFileName(archive).toUpperCase();
    const actual = this.fileMap.get(fileName);
    const promise = actual
      ? readArena2File(this.folder.id, actual).then((bytes) => {
          if (!bytes || bytes.byteLength < 64) {
            this.badTextureArchives.add(archive);
            return null;
          }
          return bytes;
        })
      : Promise.resolve(null);
    this.textureArchives.set(archive, promise);
    promise.catch(() => {
      if (this.textureArchives.get(archive) === promise) this.textureArchives.delete(archive);
    });
    return promise;
  }

  listAvailableArch3dProps(curated: readonly ClassicArch3dPropDef[]): VerifiedArch3dProp[] {
    if (!this.arch3dBsa) {
      return curated.map((c) => ({ ...c, thumbArchive: 74, thumbRecord: 2 }));
    }
    const cached = this.availableArch3dCache.get(curated);
    if (cached) return cached;
    const found: VerifiedArch3dProp[] = [];
    const seen = new Set<number>();
    for (const c of curated) {
      if (!this.arch3dBsa.recordById(c.modelId)) continue;
      seen.add(c.modelId);
      const sm = this.decodedMeshes.get(c.modelId)?.subMeshes[0];
      found.push({
        ...c,
        thumbArchive: sm?.textureArchive ?? 74,
        thumbRecord: sm?.textureRecord ?? 2,
      });
    }
    if (found.length < 12) {
      for (const e of this.arch3dBsa.entries) {
        if (seen.has(e.id) || e.id <= 0) continue;
        seen.add(e.id);
        const sm = this.decodedMeshes.get(e.id)?.subMeshes[0];
        found.push({
          modelId: e.id,
          label: `ARCH3D #${e.id}`,
          category: 'Catalog',
          description: 'ARC',
          thumbArchive: sm?.textureArchive ?? 74,
          thumbRecord: sm?.textureRecord ?? 2,
        });
        if (found.length >= 16) break;
      }
    }
    this.availableArch3dCache.set(curated, found);
    return found;
  }

  private textureForkContext(): TexturePackForkContext {
    const st = this.forkGround.getState(this.activeTargetId);
    const meta = this.forkGround.getForkMeta(this.activeTargetId);
    const folderId = st.connected && st.folder ? st.folder.id : null;
    const profile = st.profile
      ? { texturePacks: st.profile.texturePacks ?? meta.hooks?.texturePacks, texturesRelDir: st.profile.texturesRelDir }
      : null;
    return {
      targetId: this.activeTargetId,
      label: meta.shortLabel,
      folderId,
      folderRevision: this.forkGround.folderRevision(this.activeTargetId),
      packs: folderId ? forkPacksFromProfile(profile) : [],
    };
  }

  /** Identifies the active texture set (target, pack mode, enabled packs, revisions, and fork folder). */
  getTextureScopeKey(): string {
    return this.texturePacks.getScopeKey();
  }

  private flatWorldSize(bytes: Uint8Array | null, archive: number, record: number): Pick<RgbaImage, 'worldWidthM' | 'worldHeightM'> | null {
    if (!bytes) return null;
    try {
      const worldDim = flatWorldDimensions(readTextureDimensions(bytes, record, archive));
      return {
        worldWidthM: Math.max(0.35, Math.min(6.0, worldDim.width * 0.025)),
        worldHeightM: Math.max(0.35, Math.min(6.0, worldDim.height * 0.025)),
      };
    } catch {
      return null;
    }
  }

  clearDecodedTextureCache(): void {
    this.decodedTextures.clear();
    this.thumbUrls.clear();
    this.archThumbUrls.clear();
  }

  /** Renders or returns a cached 3D isometric shaded thumbnail for an ARCH3D piece. */
  async getArch3dThumbnailUrl(
    modelId: number,
    fallbackArchive: number,
    fallbackRecord: number,
    mode: 'arena2' | 'fallback',
    kitHint?: string,
  ): Promise<string> {
    const scope = this.getTextureScopeKey();
    const key = `${scope}:${mode}:${modelId}:${fallbackArchive}:${fallbackRecord}:${kitHint ?? ''}`;
    const cached = this.archThumbUrls.get(key);
    if (cached) return cached;

    const mesh = this.getArch3dMesh(modelId);
    let paletteRgb: [number, number, number] | undefined;
    const sm = mesh?.subMeshes[0];
    const texArch = sm?.textureArchive ?? fallbackArchive;
    const texRec = sm?.textureRecord ?? fallbackRecord;
    if (mesh) {
      const texKey = `${scope}:a:${texArch}:${texRec}:o`;
      const img =
        mode === 'arena2' && this.connected
          ? this.decodedTextures.get(texKey) ?? (await this.getTextureRgba(texArch, texRec, mode, false).catch(() => null))
          : this.getProceduralTexture(texArch, texRec);
      if (img && img.rgba.byteLength >= 4) {
        const pxCount = Math.floor(img.rgba.byteLength / 4);
        const step = Math.max(1, Math.floor(pxCount / 16));
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let n = 0;
        for (let p = 0; p < pxCount; p += step) {
          const i = p * 4;
          sr += img.rgba[i]!;
          sg += img.rgba[i + 1]!;
          sb += img.rgba[i + 2]!;
          n++;
        }
        if (n > 0) {
          paletteRgb = [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
        }
      }
    }

    const url = renderArch3dIsometricThumbnail(mesh, { size: 72, kitHint, modelId, paletteRgb });
    this.setBounded(this.archThumbUrls, key, url, 256);
    return url;
  }

  async getTextureThumbnailUrl(
    archive: number,
    record: number,
    mode: 'arena2' | 'fallback',
    transparentZero = false,
    spriteKind?: SpriteKind,
  ): Promise<string> {
    const scope = this.getTextureScopeKey();
    const key = `${scope}:${mode}:${archive}:${record}:${transparentZero ? 't' : 'o'}:${spriteKind ?? ''}`;
    const cached = this.thumbUrls.get(key);
    if (cached) return cached;
    const img = await this.getTextureRgba(archive, record, mode, transparentZero, spriteKind);
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 40;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = img.width;
      srcCanvas.height = img.height;
      const sctx = srcCanvas.getContext('2d');
      if (sctx) {
        const imgData = sctx.createImageData(img.width, img.height);
        imgData.data.set(img.rgba);
        sctx.putImageData(imgData, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(srcCanvas, 0, 0, 40, 40);
      }
    }
    const url = canvas.toDataURL('image/png');
    // A checkerboard is not cached, so a later request can read the texture again.
    if (img !== this.missingCheckerboard) this.setBounded(this.thumbUrls, key, url, 256);
    return url;
  }

  async getTextureRgba(
    archive: number,
    record: number,
    mode: 'arena2' | 'fallback',
    transparentZero = false,
    spriteKind?: SpriteKind,
  ): Promise<RgbaImage> {
    if (mode === 'arena2' && this.connected) {
      const recKey = `${archive}:${record}`;
      if (this.badTextureRecords.has(recKey)) {
        this.recordMissing(`TEX:${archive}.${record}`);
        return this.getMissingCheckerboard();
      }
      const scope = this.getTextureScopeKey();
      const key = `${scope}:a:${archive}:${record}:${transparentZero ? 't' : 'o'}`;
      const cached = this.decodedTextures.get(key);
      if (cached) return cached;
      const bytes = await this.loadTextureArchive(archive).catch(() => null);
      // Surfaces and sprites both take pack overrides; sprites keep the ARENA2 world size.
      const override = await this.texturePacks.lookup(archive, record);
      if (override) {
        const size = this.flatWorldSize(bytes, archive, record);
        const img = size ? { ...override, ...size } : override;
        if (scope === this.getTextureScopeKey()) this.setBounded(this.decodedTextures, key, img, 512);
        return img;
      }
      try {
        if (bytes) {
          const decoded = decodeTextureRecordRgba(bytes, record, {
            archive,
            frame: 0,
            palette: this.palette,
            transparentZero,
          });
          const img: RgbaImage = {
            width: decoded.width,
            height: decoded.height,
            rgba: decoded.rgba,
            ...this.flatWorldSize(bytes, archive, record),
          };
          this.setBounded(this.decodedTextures, key, img, 512);
          return img;
        }
      } catch {
        this.badTextureRecords.add(recKey);
      }
      this.recordMissing(`TEX:${archive}.${record}`);
      return this.getMissingCheckerboard();
    }
    return spriteKind ? this.getProceduralSprite(spriteKind) : this.getProceduralTexture(archive, record);
  }

  getProceduralSprite(kind: SpriteKind): RgbaImage {
    const key = `sp:${kind}`;
    const existing = this.fallbackTextures.get(key);
    if (existing) return existing;

    const w = 32;
    const h = 32;
    const rgba = new Uint8Array(w * h * 4);
    const setPx = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = a;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = (x - 15.5) / 14;
        const ny = (y - 15.5) / 14;
        const dist = Math.hypot(nx, ny);
        if (kind === 'light') {
          if (dist < 0.72) {
            const core = dist < 0.34 ? 1 : 0.75;
            setPx(x, y, 255, Math.round(170 + 75 * core), Math.round(70 + 130 * core));
          } else if (Math.abs(nx) < 0.16 && ny > 0.25 && ny < 0.9) {
            setPx(x, y, 120, 82, 52);
          }
        } else if (kind === 'spawn' || kind === 'exit') {
          const isSpawn = kind === 'spawn';
          if (dist > 0.45 && dist < 0.85) {
            setPx(x, y, isSpawn ? 115 : 235, isSpawn ? 220 : 120, isSpawn ? 170 : 115);
          } else if (dist <= 0.45) {
            setPx(x, y, isSpawn ? 185 : 255, isSpawn ? 250 : 175, isSpawn ? 220 : 170);
          }
        } else if (kind === 'encounter') {
          const inSkull = Math.hypot(nx, ny + 0.42) < 0.3;
          const inTorso = Math.abs(nx) < 0.34 && ny > -0.15 && ny < 0.85;
          if (inSkull) setPx(x, y, 240, 224, 210);
          else if (inTorso) setPx(x, y, 215, 78, 72);
        } else if (kind === 'loot') {
          if (Math.abs(nx) < 0.6 && ny > -0.2 && ny < 0.75) {
            const band = Math.abs(ny) < 0.08 || Math.abs(nx) > 0.45;
            setPx(x, y, band ? 245 : 155, band ? 198 : 102, band ? 76 : 48);
          }
        } else if (kind === 'scenario') {
          if (Math.abs(nx) + Math.abs(ny) < 0.78) {
            setPx(x, y, 118, 224, 232);
          }
        } else {
          // Hooded custodian NPC sprite cutout
          const inHead = Math.hypot(nx, ny + 0.48) < 0.26;
          const inCloak = Math.abs(nx) < 0.18 + Math.max(0, ny + 0.25) * 0.45 && ny > -0.25 && ny < 0.92;
          if (inHead) setPx(x, y, 215, 198, 172);
          else if (inCloak) setPx(x, y, 78, 178, 172);
        }
      }
    }

    const img: RgbaImage = { width: w, height: h, rgba };
    this.fallbackTextures.set(key, img);
    return img;
  }

  getProceduralTexture(archive: number, record: number): RgbaImage {
    const key = `f:${archive}:${record}`;
    const existing = this.fallbackTextures.get(key);
    if (existing) return existing;

    const w = 64;
    const h = 64;
    const rgba = new Uint8Array(w * h * 4);
    const hueSeed = (archive * 31 + record * 17) & 0xff;
    const baseR = archive === 75 ? 168 : archive === 199 ? 215 : 88 + (hueSeed % 36);
    const baseG = archive === 75 ? 128 : archive === 199 ? 165 : 94 + ((hueSeed >> 1) % 34);
    const baseB = archive === 75 ? 86 : archive === 199 ? 88 : 108 + ((hueSeed >> 2) % 38);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const row = Math.floor(y / 16);
        const offsetX = (x + (row % 2) * 16) % 32;
        const mortar = y % 16 === 0 || offsetX === 0;
        const noise = (((x * 73 + y * 151 + hueSeed * 19) & 31) - 16) * 0.75;
        const factor = mortar ? 0.56 : 1.0;
        const i = (y * w + x) * 4;
        rgba[i] = Math.max(12, Math.min(255, Math.round((baseR + noise) * factor)));
        rgba[i + 1] = Math.max(12, Math.min(255, Math.round((baseG + noise) * factor)));
        rgba[i + 2] = Math.max(12, Math.min(255, Math.round((baseB + noise) * factor)));
        rgba[i + 3] = 255;
      }
    }

    const img: RgbaImage = { width: w, height: h, rgba };
    this.fallbackTextures.set(key, img);
    return img;
  }
}
