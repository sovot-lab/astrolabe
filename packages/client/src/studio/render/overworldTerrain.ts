import {
  blendLocationTerrain,
  DEFAULT_CLIMATE_PIXELS,
  generatePixelHeightmap,
  generatePixelTilemap,
  layoutSurroundingNature,
  listAllNodes,
  METRES_PER_UNIT,
  RMB_BLOCK_METRES,
  RMB_NATURE_ARCHIVE_MAX,
  RMB_NATURE_ARCHIVE_MIN,
  RMB_NATURE_FLATS_OFFSET_Y,
  rmbExteriorFlatWorldPos,
  rmbExteriorModelWorldTransform,
  rmbMiscFlatWorldPos,
  rmbMiscModelWorldTransform,
  TERRAIN_HEIGHTMAP_DIM,
  TERRAIN_MAX_HEIGHT,
  TERRAIN_STREAM_SCALE,
  TERRAIN_TILE_DIM,
  TERRAIN_TILE_METRES,
  type Arch3dMesh,
  type AstrolabeDocument,
  type AuthoringStageKind,
  type LocationTileRect,
  type Mat3,
  type RmbBlockData,
  type StageEnvironment,
  type TerrainNaturePlacement,
  type Vec3,
  type WoodsFile,
} from '@astrolabe/core';
import { climateGroundArchive, climateNatureArchive, computeBounds, type SpatialMeshInstance } from '@astrolabe/spatial';
import type { TargetId } from '@astrolabe/targets';
import { applyForkLiveGround, calcWholePixelAvg } from '../../formats/forkGround.ts';
import { formatLocRectKey, type ForkGroundSource } from '../forkGroundSource.ts';
import type { BillboardGroupData, StaticChunkData } from './chunkBatcher.ts';
import { appendTris, forEachArchSubMesh, type TriAccumulator } from './modelBatch.ts';
import { mapGroundTileUv } from './rmbMeshBuilder.ts';
import { skyboxFromWorldClimate } from './skyPass.ts';

export interface OverworldSlotOverlayInfo {
  entrancePos: Vec3;
  spawnPos: Vec3;
  halfExtentM: number;
  surfaceY: number;
  label: string;
}

export interface EditableBoundsOverlayInfo {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  y: number;
  widthM: number;
  depthM: number;
  targetId: TargetId;
  forkConnected: boolean;
  forkStatus: string;
  seamLabel: string;
  label: string;
}

export interface OverworldSurroundingsAssets {
  getWoodsFile(): WoodsFile | null;
  getRmbBlock(blockName: string): RmbBlockData | null;
  getArch3dMesh(modelId: number): Arch3dMesh | null;
}

interface ChunkAcc extends TriAccumulator {
  key: string;
  textureKey: string;
  archive: number;
  record: number;
  texelUv: boolean;
  isShellOrCeiling: boolean;
  alpha: number;
}

const WORLD_HEIGHT_M = TERRAIN_MAX_HEIGHT * TERRAIN_STREAM_SCALE;
const CORNER_QUADS: ReadonlyArray<[number, number]> = [[0, 0], [1, 0], [1, 1], [0, 1]];

function createFallbackHeightmap(px: number, py: number): Float32Array {
  const dim = TERRAIN_HEIGHTMAP_DIM;
  const out = new Float32Array(dim * dim);
  const ph = (px * 0.37 + py * 0.71) % 6.283;
  for (let x = 0; x < dim; x++) {
    for (let y = 0; y < dim; y++) {
      const hMeters =
        55 +
        Math.sin(x * 0.16 + ph) * 8.5 +
        Math.cos(y * 0.14 - ph) * 7.5 +
        Math.sin((x + y) * 0.08) * 6.0;
      out[x * dim + y] = Math.max(0.03, Math.min(0.95, hMeters / WORLD_HEIGHT_M));
    }
  }
  return out;
}

/** Resolves the effective WORLD/CLIMATE map pixel for a stage, honoring climate defaults at (0, 0). */
export function resolveOverworldPixel(
  doc: AstrolabeDocument,
  stageEnv: StageEnvironment | null,
  stageKind: AuthoringStageKind = 'dungeon',
): { px: number; py: number; isDefault: boolean } {
  const st = doc.stage;
  if (typeof st.pixelX === 'number' && typeof st.pixelY === 'number' && (st.pixelX > 0 || st.pixelY > 0)) {
    return {
      px: Math.max(2, Math.min(997, Math.trunc(st.pixelX))),
      py: Math.max(2, Math.min(497, Math.trunc(st.pixelY))),
      isDefault: false,
    };
  }
  const sky = stageKind === 'dungeon' ? skyboxFromWorldClimate(st.worldClimate) : (stageEnv?.atmosphere.skybox ?? 'temperate');
  const dflt = DEFAULT_CLIMATE_PIXELS[sky] ?? DEFAULT_CLIMATE_PIXELS.temperate;
  return { px: dflt.pixelX, py: dflt.pixelY, isDefault: true };
}

/** Computes the prefetch arguments (pixel, location rectangle, and climate) for live fork sampling. */
export function computeOverworldPrefetchArgs(
  doc: AstrolabeDocument,
  stageKind: AuthoringStageKind,
  stageEnv: StageEnvironment | null,
): { px: number; py: number; locationRect: LocationTileRect; climateType: number } {
  const isDungeon = stageKind === 'dungeon';
  const sky = isDungeon ? skyboxFromWorldClimate(doc.stage.worldClimate) : (stageEnv?.atmosphere.skybox ?? 'temperate');
  const { px, py } = resolveOverworldPixel(doc, stageEnv, stageKind);
  const rawBounds = computeAboveGroundBounds(doc, stageKind, stageEnv);
  let locW = 16;
  let locH = 16;
  if (!isDungeon && rawBounds) {
    locW = Math.max(2, Math.min(116, Math.ceil(rawBounds.widthM / TERRAIN_TILE_METRES)));
    locH = Math.max(2, Math.min(116, Math.ceil(rawBounds.depthM / TERRAIN_TILE_METRES)));
  }
  const entUpper = doc.stage.entranceBlock?.trim().toUpperCase() ?? '';
  const custOrigin = isDungeon && entUpper.startsWith('CUST');
  const originTileX = custOrigin ? 72 : Math.max(4, Math.min(TERRAIN_TILE_DIM - locW - 4, Math.trunc((TERRAIN_TILE_DIM - locW) * 0.5)));
  const originTileY = custOrigin ? 55 : Math.max(4, Math.min(TERRAIN_TILE_DIM - locH - 4, Math.trunc((TERRAIN_TILE_DIM - locH) * 0.5)));
  const collar = 2;
  const locationRect: LocationTileRect = {
    xMin: Math.max(1, originTileX - collar),
    xMax: Math.min(TERRAIN_TILE_DIM - 2, originTileX + locW + collar),
    yMin: Math.max(1, originTileY - collar),
    yMax: Math.min(TERRAIN_TILE_DIM - 2, originTileY + locH + collar),
  };
  return { px, py, locationRect, climateType: resolveWorldClimate(doc, sky) };
}

function pickDungeonAnchor(
  doc: AstrolabeDocument,
  getArch3dMesh: (modelId: number) => Arch3dMesh | null,
): { anchor: Vec3; maxY: number } {
  const nodes = listAllNodes(doc);
  let anchorNode = nodes.find((n) => n.kind === 'spawn');
  if (!anchorNode) anchorNode = nodes.find((n) => n.kind === 'exit');
  let maxY = 4;
  for (const n of nodes) {
    if (n.t[1] > maxY) maxY = n.t[1];
    const arch = n.components.find((c) => c.kind === 'archRef');
    if (arch && arch.kind === 'archRef') {
      const m = getArch3dMesh(arch.modelId);
      if (m) {
        for (let i = 1; i < m.positions.length; i += 3) {
          const y = n.t[1] + m.positions[i]! * METRES_PER_UNIT * n.s[1];
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  if (anchorNode) {
    return { anchor: [anchorNode.t[0], anchorNode.t[1], anchorNode.t[2]], maxY };
  }
  const firstRoom = nodes.find((n) => n.kind === 'room');
  if (firstRoom) {
    return { anchor: [firstRoom.t[0] + 25.6, firstRoom.t[1], firstRoom.t[2] + 25.6], maxY };
  }
  return { anchor: [25.6, 0, 25.6], maxY };
}

function pickEntranceBlock(doc: AstrolabeDocument, sky: ReturnType<typeof skyboxFromWorldClimate>, getRmb: (n: string) => RmbBlockData | null): { name: string; rmb: RmbBlockData | null } {
  const raw = doc.stage.entranceBlock?.trim();
  if (raw && raw.toUpperCase().endsWith('.RMB')) {
    const rmb = getRmb(raw.toUpperCase());
    if (rmb) return { name: raw.toUpperCase(), rmb };
  }
  const fallbackNames = sky === 'mountain'
    ? ['CUSTAA10.RMB', 'GRVEAL00.RMB']
    : sky === 'swamp'
      ? ['GRVEAL00.RMB', 'CUSTAA30.RMB']
      : ['CUSTAA30.RMB', 'GRVEAL00.RMB'];
  for (const name of fallbackNames) {
    const rmb = getRmb(name);
    if (rmb) return { name, rmb };
  }
  return { name: raw || 'ENTRANCE', rmb: null };
}

function ensureChunk(
  map: Map<string, ChunkAcc>,
  assetMode: string,
  archive: number,
  record: number,
  texelUv: boolean,
  isShellOrCeiling: boolean,
  alpha = 1,
): ChunkAcc {
  const textureKey = `${assetMode}:${archive}:${record}`;
  const key = `ow:${textureKey}:${texelUv ? 1 : 0}:${alpha.toFixed(2)}`;
  let acc = map.get(key);
  if (!acc) {
    acc = { key, textureKey, archive, record, texelUv, isShellOrCeiling, alpha, pos: [], norm: [], uv: [], blockIdx: [], tint: [], idx: [] };
    map.set(key, acc);
  }
  return acc;
}

function pushArchModelAt(
  chunks: Map<string, ChunkAcc>,
  assetMode: string,
  modelId: number,
  worldT: Vec3,
  rotMat: Mat3,
  getArch3dMesh: (modelId: number) => Arch3dMesh | null,
): void {
  const mesh = getArch3dMesh(modelId);
  if (!mesh || mesh.positions.length === 0) return;
  forEachArchSubMesh(mesh, rotMat, worldT, [1, 1, 1], (sm, data) => {
    appendTris(ensureChunk(chunks, assetMode, sm.textureArchive, sm.textureRecord, true, true), data, 0, [1, 1, 1]);
  });
}

function appendEntranceRmbGeometry(
  chunks: Map<string, ChunkAcc>,
  billboards: Map<string, BillboardGroupData>,
  assetMode: string,
  rmb: RmbBlockData,
  originX: number,
  surfaceY: number,
  originZ: number,
  groundArchive: number,
  natureArchive: number,
  getArch3dMesh: (modelId: number) => Arch3dMesh | null,
  groundAlpha = 1,
): void {
  const tiles = rmb.fldHeader.groundData.groundTiles;
  for (let ty = 0; ty < 16; ty++) {
    for (let tx = 0; tx < 16; tx++) {
      const tile = tiles[tx]?.[15 - ty];
      if (!tile) continue;
      const rec = tile.textureRecord >= 56 ? 2 : tile.textureRecord;
      const acc = ensureChunk(chunks, assetMode, groundArchive, rec, false, true, groundAlpha);
      const base = acc.pos.length / 3;
      for (const [s, t] of CORNER_QUADS) {
        const [u, v] = mapGroundTileUv(s, t, tile.isRotated, tile.isFlipped);
        acc.pos.push(originX + (tx + s) * TERRAIN_TILE_METRES, surfaceY, originZ + (ty + t) * TERRAIN_TILE_METRES);
        acc.norm.push(0, 1, 0);
        acc.uv.push(u, v);
        acc.blockIdx.push(0);
        acc.tint.push(1, 1, 1);
      }
      acc.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }

  let placedModels = 0;
  for (const sub of rmb.subRecords) {
    for (const m of sub.exterior.block3dObjectRecords) {
      const xf = rmbExteriorModelWorldTransform(sub, m);
      pushArchModelAt(chunks, assetMode, m.modelIdNum, [originX + xf.t[0], surfaceY + xf.t[1], originZ + xf.t[2]], xf.mat, getArch3dMesh);
      placedModels++;
    }
    for (const f of sub.exterior.blockFlatObjectRecords) {
      const archive = f.textureArchive >= RMB_NATURE_ARCHIVE_MIN && f.textureArchive <= RMB_NATURE_ARCHIVE_MAX ? natureArchive : f.textureArchive;
      const lp = rmbExteriorFlatWorldPos(sub, f);
      pushNatureItem(billboards, assetMode, archive, f.textureRecord, [originX + lp[0], surfaceY + lp[1], originZ + lp[2]]);
    }
  }
  for (const m of rmb.misc3dObjectRecords) {
    const xf = rmbMiscModelWorldTransform(m);
    pushArchModelAt(chunks, assetMode, m.modelIdNum, [originX + xf.t[0], surfaceY + xf.t[1], originZ + xf.t[2]], xf.mat, getArch3dMesh);
    placedModels++;
  }
  for (const f of rmb.miscFlatObjectRecords) {
    const archive = f.textureArchive >= RMB_NATURE_ARCHIVE_MIN && f.textureArchive <= RMB_NATURE_ARCHIVE_MAX ? natureArchive : f.textureArchive;
    const lp = rmbMiscFlatWorldPos(f);
    pushNatureItem(billboards, assetMode, archive, f.textureRecord, [originX + lp[0], surfaceY + lp[1], originZ + lp[2]]);
  }
  const scenery = rmb.fldHeader.groundData.groundScenery;
  const scY = surfaceY + Math.max(0, RMB_NATURE_FLATS_OFFSET_Y * METRES_PER_UNIT);
  for (let ty = 0; ty < 16; ty++) {
    for (let tx = 0; tx < 16; tx++) {
      const sc = scenery[tx]?.[15 - ty];
      if (sc && sc.textureRecord >= 1) {
        pushNatureItem(billboards, assetMode, natureArchive, sc.textureRecord, [originX + tx * 6.4, scY, originZ + (ty + 1) * 6.4]);
      }
    }
  }
  if (placedModels === 0) {
    pushArchModelAt(chunks, assetMode, 43800, [originX + 51.2, surfaceY, originZ + 51.2], [1, 0, 0, 0, 1, 0, 0, 0, 1], getArch3dMesh);
  }
}

function pushNatureItem(
  bbMap: Map<string, BillboardGroupData>,
  assetMode: string,
  archive: number,
  record: number,
  center: Vec3,
): void {
  const textureKey = `${assetMode}:flat:${archive}:${record}`;
  let grp = bbMap.get(textureKey);
  if (!grp) {
    grp = { key: textureKey, textureKey, archive, record, spriteKind: 'flat', editorOnly: false, items: [] };
    bbMap.set(textureKey, grp);
  }
  grp.items.push({
    nodeId: '__overworld_nature__',
    parentBlockId: '__overworld__',
    blockIdx: 0,
    center,
    width: 2.2,
    height: 3.4,
    scaleX: 1,
    scaleY: 1,
    isClassicFlat: true,
    emissive: 0.08,
    alpha: 1,
    tint: [1, 1, 1],
  });
}

function resolveWorldClimate(doc: AstrolabeDocument, sky: ReturnType<typeof skyboxFromWorldClimate>): number {
  if (typeof doc.stage.worldClimate === 'number' && doc.stage.worldClimate >= 223 && doc.stage.worldClimate <= 232) {
    return doc.stage.worldClimate;
  }
  if (sky === 'mountain') return 226;
  if (sky === 'desert') return 224;
  if (sky === 'swamp') return 228;
  return 231;
}

function computeAboveGroundBounds(
  doc: AstrolabeDocument,
  stageKind: AuthoringStageKind,
  stageEnv: StageEnvironment | null,
): { minX: number; maxX: number; minZ: number; maxZ: number; y: number; widthM: number; depthM: number } | null {
  if (stageKind === 'outdoor_parcel') {
    const half = stageEnv?.ground.mode === 'groundSnap' ? Math.max(8, stageEnv.ground.padHalfExtentM) : 32;
    const y = stageEnv?.ground.mode === 'groundSnap' ? stageEnv.ground.padY : 0;
    return { minX: -half, maxX: half, minZ: -half, maxZ: half, y, widthM: half * 2, depthM: half * 2 };
  }
  if (stageKind === 'classic_exterior') {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const n of listAllNodes(doc)) {
      if (n.visible === false) continue;
      const ref = n.components.find((c) => c.kind === 'rmbBlockRef');
      if (ref && ref.kind === 'rmbBlockRef') {
        const bx0 = ref.gridX * RMB_BLOCK_METRES;
        const bx1 = (ref.gridX + 1) * RMB_BLOCK_METRES;
        const bz0 = ref.gridZ * RMB_BLOCK_METRES;
        const bz1 = (ref.gridZ + 1) * RMB_BLOCK_METRES;
        if (bx0 < minX) minX = bx0;
        if (bx1 > maxX) maxX = bx1;
        if (bz0 < minZ) minZ = bz0;
        if (bz1 > maxZ) maxZ = bz1;
      }
    }
    if (!Number.isFinite(minX)) {
      const bw = stageEnv?.ground.mode === 'rmbTiles' ? Math.max(1, stageEnv.ground.blockWidth) : 1;
      const bh = stageEnv?.ground.mode === 'rmbTiles' ? Math.max(1, stageEnv.ground.blockHeight) : 1;
      minX = 0;
      minZ = 0;
      maxX = bw * RMB_BLOCK_METRES;
      maxZ = bh * RMB_BLOCK_METRES;
    }
    return { minX, maxX, minZ, maxZ, y: 0, widthM: maxX - minX, depthM: maxZ - minZ };
  }
  return null;
}

/** Synthesizes surrounding live-game or fork-accurate terrain, foliage, and editable-border metadata. */
export function buildOverworldSurroundings(opts: {
  doc: AstrolabeDocument;
  stageKind: AuthoringStageKind;
  stageEnv: StageEnvironment | null;
  enabled: boolean;
  assets: OverworldSurroundingsAssets;
  targetId?: TargetId;
  forkGround?: ForkGroundSource;
  arena2FolderId?: string | null;
}): {
  chunks: StaticChunkData[];
  billboards: BillboardGroupData[];
  spatial: SpatialMeshInstance[];
  slotInfo: OverworldSlotOverlayInfo | null;
  editableBounds: EditableBoundsOverlayInfo | null;
} {
  const { doc, stageKind, stageEnv, enabled, assets, forkGround, arena2FolderId = null } = opts;
  const targetId: TargetId = opts.targetId ?? 'dfu';
  const rawBounds = computeAboveGroundBounds(doc, stageKind, stageEnv);
  const forkState = forkGround?.getState(targetId);
  const forkMeta = forkGround?.getForkMeta(targetId);
  const forkConnected = Boolean(forkState?.connected);
  const targetShort =
    forkMeta?.shortLabel ??
    (targetId === 'bunnyfall' ? 'Bunnyfall' : targetId === 'dfo' ? 'DFO' : targetId === 'dfu' ? 'DFU' : String(targetId));
  const defaultForkStatus = forkState?.statusLabel ?? `${targetShort} (${forkConnected ? 'Linked' : 'Link Game Folder'})`;

  const makeBoundsOverlay = (seamLabel: string, usedWorker: boolean): EditableBoundsOverlayInfo | null => {
    if (!rawBounds) return null;
    const shortMode = forkConnected
      ? usedWorker
        ? `${targetShort} Live TerrainGen`
        : `${targetShort} Live Ground`
      : `${targetShort} (Link Game Folder)`;
    return {
      ...rawBounds,
      targetId,
      forkConnected,
      forkStatus: defaultForkStatus,
      seamLabel,
      label: `Editable Border · ${rawBounds.widthM.toFixed(1)} x ${rawBounds.depthM.toFixed(1)} m · ${shortMode}`,
    };
  };

  if (stageKind === 'classic_rmb_interior' || stageKind === 'interior_shell' || stageKind === 'pocket_skybox') {
    return { chunks: [], billboards: [], spatial: [], slotInfo: null, editableBounds: null };
  }
  if (!enabled) {
    return {
      chunks: [],
      billboards: [],
      spatial: [],
      slotInfo: null,
      editableBounds: makeBoundsOverlay('Surroundings hidden', false),
    };
  }

  const isDungeon = stageKind === 'dungeon';
  const isParcel = stageKind === 'outdoor_parcel';
  const sky = isDungeon ? skyboxFromWorldClimate(doc.stage.worldClimate) : (stageEnv?.atmosphere.skybox ?? 'temperate');
  const groundArchive = climateGroundArchive(sky);
  const natureArchive = climateNatureArchive(sky);
  const { px, py } = resolveOverworldPixel(doc, stageEnv, stageKind);
  const woods = assets.getWoodsFile();
  const rawWorldHeight = woods ? woods.getHeightMapValue(px, py) : 64;
  const effectiveClimate = resolveWorldClimate(doc, sky);

  let locW = 16;
  let locH = 16;
  let worldOffsetX = 0;
  let worldOffsetZ = 0;
  let baseY = 0;
  let slotInfo: OverworldSlotOverlayInfo | null = null;
  let entranceRmb: { name: string; rmb: RmbBlockData | null } | null = null;

  if (isDungeon) {
    const picked = pickDungeonAnchor(doc, (id) => assets.getArch3dMesh(id));
    baseY = Number(Math.max(picked.anchor[1] + 6.0, picked.maxY + 2.2).toFixed(2));
    worldOffsetX = picked.anchor[0] - RMB_BLOCK_METRES * 0.5;
    worldOffsetZ = picked.anchor[2] - RMB_BLOCK_METRES * 0.5;
    entranceRmb = pickEntranceBlock(doc, sky, (n) => assets.getRmbBlock(n));
    slotInfo = {
      entrancePos: [picked.anchor[0], baseY, picked.anchor[2]],
      spawnPos: picked.anchor,
      halfExtentM: RMB_BLOCK_METRES * 0.5,
      surfaceY: baseY,
      label: `Overworld Slot: ${entranceRmb.name} (${px}, ${py})`,
    };
  } else if (rawBounds) {
    if (isParcel) {
      locW = Math.max(2, Math.min(116, Math.ceil(rawBounds.widthM / TERRAIN_TILE_METRES)));
      locH = Math.max(2, Math.min(116, Math.ceil(rawBounds.depthM / TERRAIN_TILE_METRES)));
      worldOffsetX = (rawBounds.minX + rawBounds.maxX - locW * TERRAIN_TILE_METRES) * 0.5;
      worldOffsetZ = (rawBounds.minZ + rawBounds.maxZ - locH * TERRAIN_TILE_METRES) * 0.5;
    } else {
      locW = Math.max(2, Math.min(116, Math.round(rawBounds.widthM / TERRAIN_TILE_METRES)));
      locH = Math.max(2, Math.min(116, Math.round(rawBounds.depthM / TERRAIN_TILE_METRES)));
      worldOffsetX = rawBounds.minX;
      worldOffsetZ = rawBounds.minZ;
    }
    baseY = rawBounds.y;
  }

  const custOrigin = Boolean(isDungeon && entranceRmb?.name.toUpperCase().startsWith('CUST'));
  const originTileX = custOrigin ? 72 : Math.max(4, Math.min(TERRAIN_TILE_DIM - locW - 4, Math.trunc((TERRAIN_TILE_DIM - locW) * 0.5)));
  const originTileY = custOrigin ? 55 : Math.max(4, Math.min(TERRAIN_TILE_DIM - locH - 4, Math.trunc((TERRAIN_TILE_DIM - locH) * 0.5)));
  const collar = 2;
  const blendRect: LocationTileRect = {
    xMin: Math.max(1, originTileX - collar),
    xMax: Math.min(TERRAIN_TILE_DIM - 2, originTileX + locW + collar),
    yMin: Math.max(1, originTileY - collar),
    yMax: Math.min(TERRAIN_TILE_DIM - 2, originTileY + locH + collar),
  };

  const locKey = formatLocRectKey(blendRect);
  const baseRuntime = forkMeta?.baseRuntime ?? (targetId === 'bunnyfall' || targetId === 'dfo' ? targetId : 'dfu');
  const hasCustomHook = Boolean(forkMeta?.hooks?.terrainAdapter || forkMeta?.hooks?.terrainCommand?.length);
  const canUseWorker = Boolean(
    forkGround &&
      forkConnected &&
      forkState?.profile?.hasTerrainGen &&
      (hasCustomHook || ((baseRuntime === 'bunnyfall' || baseRuntime === 'dfo') && arena2FolderId)),
  );
  const liveSample = canUseWorker ? forkGround!.getLiveTerrainSample(targetId, px, py, locKey) : null;
  if (canUseWorker && !liveSample) {
    forkGround!.scheduleLiveTerrainPrefetch(targetId, arena2FolderId, px, py, blendRect, effectiveClimate);
  } else if (forkGround && !forkState?.profile?.hasTerrainGen) {
    forkGround.schedulePixelPrefetch(targetId, px, py);
  }

  let heightmap: Float32Array;
  let tilemap: Uint8Array;
  let waterMask: Uint8Array | null = null;
  let avg: number;
  let modeSummary: string;
  let liveNature: TerrainNaturePlacement[] | null = null;
  const usedWorker = Boolean(liveSample?.ok && liveSample.samples && liveSample.tilemap);

  if (usedWorker && liveSample) {
    heightmap = new Float32Array(liveSample.samples!);
    tilemap = new Uint8Array(liveSample.tilemap!);
    waterMask = liveSample.waterMask ?? null;
    avg = typeof liveSample.avg === 'number' ? liveSample.avg : calcWholePixelAvg(heightmap);
    modeSummary = `${targetShort} Live TerrainGen (${liveSample.hasErosion ? 'Erosion + ' : ''}${liveSample.hasRivers ? 'Rivers + ' : ''}${liveSample.hasRoads ? 'Roads + ' : ''}0.00m Parity)`;
    if (liveSample.naturePacked && liveSample.naturePacked.length >= 4) {
      liveNature = [];
      const p = liveSample.naturePacked;
      for (let i = 0; i + 3 < p.length; i += 4) {
        liveNature.push({ record: p[i]!, x: p[i + 1]!, y: p[i + 2]!, z: p[i + 3]! });
      }
    }
  } else {
    const baseHeightmap = woods ? generatePixelHeightmap(woods, px, py) : createFallbackHeightmap(px, py);
    const forkResult = applyForkLiveGround({
      targetId,
      woods,
      px,
      py,
      worldClimate: effectiveClimate,
      baseHeightmap,
      erosionTiles: forkGround?.getErosionTiles(targetId),
      riverNet: forkGround?.getRiverNet(targetId),
      forkConnected,
      hasLandforms: Boolean(forkState?.profile?.hasLandforms),
    });
    heightmap = forkResult.heightmap;
    const tileSourceMap = forkResult.classicHeightmap;
    waterMask = forkResult.waterMask;
    modeSummary = forkResult.modeSummary;

    avg = calcWholePixelAvg(heightmap);
    const classicAvg = calcWholePixelAvg(tileSourceMap);
    blendLocationTerrain(heightmap, avg, blendRect);
    blendLocationTerrain(tileSourceMap, classicAvg, blendRect);
    tilemap = generatePixelTilemap(tileSourceMap, px, py);
  }

  const skipMinX = originTileX;
  const skipMaxX = originTileX + locW;
  const skipMinY = originTileY;
  const skipMaxY = originTileY + locH;
  const margin = isDungeon ? 16 : 28;
  const winX0 = Math.max(1, skipMinX - margin);
  const winX1 = Math.min(TERRAIN_TILE_DIM - 2, skipMaxX + margin);
  const winY0 = Math.max(1, skipMinY - margin);
  const winY1 = Math.min(TERRAIN_TILE_DIM - 2, skipMaxY + margin);

  const hAtM = (vx: number, vz: number): number => {
    const cx = Math.max(0, Math.min(TERRAIN_HEIGHTMAP_DIM - 1, vx));
    const cz = Math.max(0, Math.min(TERRAIN_HEIGHTMAP_DIM - 1, vz));
    return (heightmap[cx * TERRAIN_HEIGHTMAP_DIM + cz]! - avg) * WORLD_HEIGHT_M;
  };
  const normAt = (vx: number, vz: number): Vec3 => {
    const dx = (hAtM(vx + 1, vz) - hAtM(vx - 1, vz)) / (2 * TERRAIN_TILE_METRES);
    const dz = (hAtM(vx, vz + 1) - hAtM(vx, vz - 1)) / (2 * TERRAIN_TILE_METRES);
    const len = Math.hypot(dx, 1, dz) || 1;
    return [-dx / len, 1 / len, -dz / len];
  };

  let seamMinM = 0;
  let seamMaxM = 0;
  for (let ty = Math.max(1, skipMinY - 4); ty <= Math.min(TERRAIN_TILE_DIM - 2, skipMaxY + 4); ty++) {
    for (let tx = Math.max(1, skipMinX - 4); tx <= Math.min(TERRAIN_TILE_DIM - 2, skipMaxX + 4); tx++) {
      const d = hAtM(tx, ty);
      if (d < seamMinM) seamMinM = d;
      if (d > seamMaxM) seamMaxM = d;
    }
  }
  const seamLabel = `${modeSummary} · Seam ${seamMinM.toFixed(1)}..+${seamMaxM.toFixed(1)} m`;

  const chunkMap = new Map<string, ChunkAcc>();
  const bbMap = new Map<string, BillboardGroupData>();
  const collPos: number[] = [];
  const collIdx: number[] = [];

  for (let ty = winY0; ty <= winY1; ty++) {
    for (let tx = winX0; tx <= winX1; tx++) {
      if (isParcel && rawBounds) {
        const wx0 = worldOffsetX + (tx - originTileX) * TERRAIN_TILE_METRES;
        const wz0 = worldOffsetZ + (ty - originTileY) * TERRAIN_TILE_METRES;
        const wx1 = wx0 + TERRAIN_TILE_METRES;
        const wz1 = wz0 + TERRAIN_TILE_METRES;
        if (
          wx0 >= rawBounds.minX + 0.02 &&
          wx1 <= rawBounds.maxX - 0.02 &&
          wz0 >= rawBounds.minZ + 0.02 &&
          wz1 <= rawBounds.maxZ - 0.02
        ) {
          continue;
        }
      } else if (tx >= skipMinX && tx < skipMaxX && ty >= skipMinY && ty < skipMaxY) {
        continue;
      }

      const isRiverWater = waterMask?.[ty * TERRAIN_TILE_DIM + tx] === 1;
      const rawTile = tilemap[ty * TERRAIN_TILE_DIM + tx]!;
      const rec = isRiverWater ? 0 : (rawTile & 0x3f) >= 56 ? 2 : rawTile & 0x3f;
      const isRotated = isRiverWater ? false : (rawTile & 0x40) !== 0;
      const isFlipped = isRiverWater ? false : (rawTile & 0x80) !== 0;
      const acc = ensureChunk(chunkMap, doc.assetMode, groundArchive, rec, false, isDungeon, isDungeon ? 0.44 : 1);
      const base = acc.pos.length / 3;
      const cBase = collPos.length / 3;
      const nearCollider = tx >= skipMinX - 10 && tx < skipMaxX + 10 && ty >= skipMinY - 10 && ty < skipMaxY + 10;

      for (const [s, t] of CORNER_QUADS) {
        const vx = tx + s;
        const vz = ty + t;
        const wx = worldOffsetX + (vx - originTileX) * TERRAIN_TILE_METRES;
        const wz = worldOffsetZ + (vz - originTileY) * TERRAIN_TILE_METRES;
        let wy = baseY + hAtM(vx, vz);
        if (isParcel && rawBounds) {
          const dx = wx < rawBounds.minX ? rawBounds.minX - wx : wx > rawBounds.maxX ? wx - rawBounds.maxX : 0;
          const dz = wz < rawBounds.minZ ? rawBounds.minZ - wz : wz > rawBounds.maxZ ? wz - rawBounds.maxZ : 0;
          const dist = Math.hypot(dx, dz);
          const collarM = 12.8;
          if (dist <= 0.02) {
            wy = baseY - 0.02;
          } else if (dist < collarM) {
            const w = 0.5 - 0.5 * Math.cos((dist / collarM) * Math.PI);
            wy = (baseY - 0.02) + (wy - (baseY - 0.02)) * w;
          }
        }
        const n = normAt(vx, vz);
        const [u, v] = mapGroundTileUv(s, t, isRotated, isFlipped);
        acc.pos.push(wx, wy, wz);
        acc.norm.push(n[0], n[1], n[2]);
        acc.uv.push(u, v);
        acc.blockIdx.push(0);
        acc.tint.push(1, 1, 1);
        if (nearCollider && !isDungeon) collPos.push(wx, wy, wz);
      }
      acc.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
      if (nearCollider && !isDungeon) collIdx.push(cBase, cBase + 2, cBase + 1, cBase, cBase + 3, cBase + 2);
    }
  }

  if (isDungeon && entranceRmb) {
    if (entranceRmb.rmb) {
      appendEntranceRmbGeometry(
        chunkMap,
        bbMap,
        doc.assetMode,
        entranceRmb.rmb,
        worldOffsetX,
        baseY,
        worldOffsetZ,
        groundArchive,
        natureArchive,
        (id) => assets.getArch3dMesh(id),
        0.44,
      );
    } else {
      pushArchModelAt(chunkMap, doc.assetMode, 43800, [worldOffsetX + 51.2, baseY, worldOffsetZ + 51.2], [1, 0, 0, 0, 1, 0, 0, 0, 1], (id) => assets.getArch3dMesh(id));
    }
  }

  if (waterMask && !liveNature) {
    for (let i = 0; i < tilemap.length; i++) {
      if (waterMask[i] === 1) tilemap[i] = 0;
    }
  }
  const nature =
    liveNature ??
    layoutSurroundingNature(heightmap, tilemap, {
      px,
      py,
      rawWorldHeight,
      isDesert: sky === 'desert',
      locationRect: blendRect,
    });
  const inWindow = nature.filter((f) => {
    const tx = f.x / TERRAIN_TILE_METRES;
    const ty = f.z / TERRAIN_TILE_METRES;
    return tx >= winX0 + 1 && tx <= winX1 - 1 && ty >= winY0 + 1 && ty <= winY1 - 1;
  });
  const stride = Math.max(1, Math.ceil(inWindow.length / 420));
  for (let i = 0; i < inWindow.length; i += stride) {
    const f = inWindow[i]!;
    const wx = worldOffsetX + (f.x - originTileX * TERRAIN_TILE_METRES);
    const wz = worldOffsetZ + (f.z - originTileY * TERRAIN_TILE_METRES);
    const wy = baseY + (f.y - avg * WORLD_HEIGHT_M);
    pushNatureItem(bbMap, doc.assetMode, natureArchive, f.record, [wx, wy, wz]);
  }

  const chunks: StaticChunkData[] = [];
  for (const c of chunkMap.values()) {
    chunks.push({
      key: c.key,
      textureKey: c.textureKey,
      archive: c.archive,
      record: c.record,
      texelUv: c.texelUv,
      alpha: c.alpha,
      emissive: 0,
      isShellOrCeiling: c.isShellOrCeiling,
      editorOnly: false,
      walkOnly: false,
      positions: new Float32Array(c.pos),
      normals: new Float32Array(c.norm),
      uvs: new Float32Array(c.uv),
      blockIndices: new Float32Array(c.blockIdx),
      tints: new Float32Array(c.tint),
      indices: new Uint32Array(c.idx),
    });
  }

  const spatial: SpatialMeshInstance[] = [];
  if (collPos.length > 0) {
    const posArr = new Float32Array(collPos);
    spatial.push({
      id: '__overworld_surroundings__',
      nodeId: '__stage_ground__',
      parentBlockId: '__stage_ground__',
      positions: posArr,
      indices: new Uint32Array(collIdx),
      bounds: computeBounds(posArr),
      isShellOrCeiling: true,
    });
  }

  return {
    chunks,
    billboards: [...bbMap.values()],
    spatial,
    slotInfo,
    editableBounds: makeBoundsOverlay(seamLabel, usedWorker),
  };
}
