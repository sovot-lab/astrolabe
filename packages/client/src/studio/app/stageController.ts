import {
  nodeGraph,
  createBlankDungeonDocument,
  applyTerrainBrush,
  decodeTerrainBlob,
  encodePoimBlob,
  encodeTerrainBlob,
  isAuthoringStageKind,
  listAllNodes,
  migrateDocumentToV4,
  type ProjectStore,
  sampleTerrainHeight,
  STAGE_KIND_RULES,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type AuthoringStageKind,
  type DocNode,
  type PoimMeshComponent,
  type PortalLinkComponent,
  type StageAmbientZone,
  type StageEnvironment,
  type StageGround,
  type StageLiquidPlane,
  type StageScene,
  type TerrainBlobData,
  type TerrainBrushMode,
  type Vec3,
} from '@astrolabe/core';
import { findArrivalSpawn, type PortalTransitionRequest } from '@astrolabe/simulation';
import {
  applyTerrainSplatBrush,
  createStageFromClassicRmbBlock,
  createStageFromClassicRmbInterior,
  rmbSourceFromAsset,
  extractGlbTextures,
  generateScatterPlacements,
  makeRmbBuildingExitTag,
  parseGlbToPoim,
  parseObjToPoim,
  SpatialWorld,
} from '@astrolabe/spatial';
import type { CompileResult } from '@astrolabe/targets';
import type { AssetSource } from '../assetSource.ts';
import { mergeStageAndClassicLiquids } from '../render/classicWaterPlanes.ts';
import { computeOverworldPrefetchArgs } from '../render/overworldTerrain.ts';
import type { WebGL2DungeonViewport } from '../webglViewport.ts';
import { applyLiveStageSync, type LiveStageSync } from '../liveClient.ts';
import { copiedDoorNodeIds, findBuildingInterior } from './buildingDoors.ts';
import { makePortalNode } from './stagePortals.ts';
import { createSculptableGround } from './sculptableLand.ts';
import { sha256HexSync } from './sha256.ts';
import type { AutosaveManager } from './autosave.ts';
import type { EditorSessionStore } from './editorSessionStore.ts';
import { replaceWhenConfirmed } from './sessionGuards.ts';

export interface StageControllerHost {
  readonly store: ProjectStore;
  readonly assets: AssetSource;
  readonly renderer: WebGL2DungeonViewport;
  readonly autosave: AutosaveManager;
  readonly session: EditorSessionStore;
  compileResult: CompileResult | null;
  inspectorOpen: boolean;
  libraryOpen: boolean;
  missingPopoverOpen: boolean;
  recoverySnapshot: unknown;
  preWalkStageId?: string | null;
  setLastDocId(id: string): void;
  cancelPlacement(silent?: boolean): void;
  syncUi(): void;
  showToast(msg: string): void;
  selectNodes(ids: string[]): void;
  setSuppressRender?(suppress: boolean): void;
}

export type ExtendedTerrainBrushMode = TerrainBrushMode | 'paintSplat' | 'scatter';

export interface SculptBrushControllerState {
  active: boolean;
  mode: ExtendedTerrainBrushMode;
  radiusM: number;
  strength: number;
  targetHeight: number;
  splatIndex?: number;
  scatterPreset?: 'trees' | 'bushes' | 'rocks';
  scatterCount?: number;
}

const SCULPT_UNDO_LABEL = 'Sculpt terrain';
const SPLAT_UNDO_LABEL = 'Paint terrain splat';
const SCATTER_NODE_NAMES = { trees: 'Tree', bushes: 'Bush', rocks: 'Rock' } as const;
const SCATTER_UNDO_LABEL = 'Scatter nature';
const GLB_MAGIC = 0x46546c67;

/** Coordinates multi-stage ProjectStore state, classic RMB stage imports, and Walk Mode portal jumps. */
export class StageController {
  private readonly host: StageControllerHost;
  private sculptBrushState: SculptBrushControllerState = {
    active: false,
    mode: 'raise',
    radiusM: 6,
    strength: 0.4,
    targetHeight: 0,
  };
  private sculptSplatIndex = 0;
  private sculptScatterPreset: 'trees' | 'bushes' | 'rocks' = 'trees';
  private sculptScatterCount = 6;
  private sculptStroke: { stageId: string; data: TerrainBlobData; pushed: boolean; label: string } | null = null;
  private landSampleCache: { hash: string; data: TerrainBlobData } | null = null;
  private scatterCounter = 0;

  constructor(host: StageControllerHost) {
    this.host = host;
    this.syncActiveStageEnvironment();
  }

  /** Re-applies the active stage environment to the renderer and the Walk playtest runtime (used after Undo/Redo). */
  syncActiveStageEnvironment(): void {
    const cur = this.projectStore.currentStage;
    this.host.renderer.applyStageEnvironment(cur.kind, cur.environment, cur.id);
    this.syncWalkEnvironment();
  }

  /** Store-change hook: Undo and Redo steps can swap the stage environment, so re-apply it. Returns true when it synced. */
  syncAfterHistoryStep(label: string | undefined): boolean {
    if (!label || !/^(Undo|Redo): /.test(label)) return false;
    this.syncActiveStageEnvironment();
    return true;
  }

  /** Pushes active stage liquids and ambient zones to the Walk playtest runtime. */
  syncWalkEnvironment(): void {
    this.syncWalkLiquids();
    this.syncWalkAmbientZones();
  }

  /** Pushes active stage liquid planes and flooded classic RDB water planes to Walk Mode runtime. */
  syncWalkLiquids(): void {
    const cur = this.projectStore.currentStage;
    const walk = this.host.renderer.walkRuntime as { setStageLiquids?: (liquids: readonly StageLiquidPlane[]) => void } | undefined;
    walk?.setStageLiquids?.(mergeStageAndClassicLiquids(this.host.store.activeDoc, cur.environment.liquids));
  }

  /** Pushes active stage ambient zones to Walk Mode runtime when supported. */
  syncWalkAmbientZones(): void {
    const zones = this.projectStore.currentStage.environment.atmosphere.ambientZones ?? [];
    const walk = this.host.renderer.walkRuntime as { setAmbientZones?: (zones: readonly StageAmbientZone[]) => void } | undefined;
    walk?.setAmbientZones?.(zones);
  }

  /** The host's single authoritative store. */
  get projectStore(): ProjectStore {
    return this.host.store;
  }

  get currentStage(): StageScene {
    return this.projectStore.currentStage;
  }

  getSnapshot(): {
    entryStageId: string;
    activeStageId: string;
    stages: StageScene[];
    currentStage: StageScene;
  } {
    const snap = this.projectStore.snapshot;
    const stages = snap.stageOrder
      .map((id) => snap.stages[id])
      .filter((s): s is StageScene => Boolean(s));
    return {
      entryStageId: snap.entryStageId,
      activeStageId: this.projectStore.currentStageId,
      stages,
      currentStage: this.projectStore.currentStage,
    };
  }

  /** Replaces the full project store from an in-memory document or unpacked v4 project. */
  replaceProject(raw: AstrolabeProjectV4 | AstrolabeDocument | Record<string, unknown>, label: string): void {
    this.host.assets.clearMissingAssets();
    this.host.renderer.walkRuntime?.ambientMixer?.clearMusicCache?.();
    this.host.session.setAssetMode(this.host.assets.connected ? 'arena2' : 'fallback');
    this.projectStore.replaceProject(raw, label, { assetMode: this.host.session.assetMode });
    this.syncActiveStageEnvironment();
  }

  private scheduleAutosave(): void {
    this.host.autosave.scheduleSave(() => this.projectStore.snapshot, (h) => this.projectStore.blobs.get(h));
  }

  /** Applies one validated astrolabe-live/2 sync: the stage list, then msg.stageId only, then the agent's active stage. */
  applyRemoteSync(msg: LiveStageSync): void {
    const badKind = msg.stages.map((s) => s.kind).find((k) => !isAuthoringStageKind(k));
    if (badKind !== undefined) {
      this.host.showToast(`Ignored live stage update with unknown stage kind '${String(badKind)}'`);
      return;
    }
    const remoteIds = new Set(msg.stages.map((s) => s.id));
    const snap = this.projectStore.snapshot;
    if (!snap.stageOrder.some((id) => remoteIds.has(id))) {
      this.host.assets.clearMissingAssets();
    }
    for (const info of msg.stages) {
      if (info.id === msg.stageId) continue;
      if (!snap.stages[info.id]) {
        this.projectStore.createStage({
          id: info.id,
          name: info.name,
          kind: info.kind,
          switchTo: false,
        });
      } else {
        this.projectStore.renameStage(info.id, info.name);
      }
    }
    applyLiveStageSync(this.projectStore, msg);
    if (msg.removedStageIds?.includes(this.projectStore.currentStageId)) this.leaveWalk();
    for (const id of msg.removedStageIds ?? []) this.projectStore.deleteStage(id, { origin: 'agent' });
    const kept: string[] = [];
    for (const existingId of [...snap.stageOrder]) {
      if (remoteIds.has(existingId) || this.projectStore.snapshot.stageOrder.length <= 1) continue;
      // A remote stage list never deletes local work: only empty stages missing from it are removed.
      if (Object.keys(this.projectStore.snapshot.stages[existingId]?.nodes ?? {}).length > 0) {
        kept.push(this.projectStore.snapshot.stages[existingId]!.name);
        continue;
      }
      this.projectStore.deleteStage(existingId);
    }
    if (kept.length > 0) {
      this.host.showToast(`Kept local stage${kept.length > 1 ? 's' : ''} with content not on the agent: ${kept.join(', ')}`);
    }
    if (this.projectStore.snapshot.stages[msg.activeStageId]) {
      // A walking player stays on the stage; leaving Walk Mode switches to this one.
      if (this.host.session.is('walk')) this.host.preWalkStageId = msg.activeStageId;
      else this.projectStore.switchStage(msg.activeStageId);
    }
    const next = this.projectStore.currentStage;
    this.host.renderer.applyStageEnvironment(next.kind, next.environment, next.id);
  }

  private commitActiveStageView(preserveWalkMode = false, selectId?: string | null): void {
    const cur = this.projectStore.currentStage;
    const viewDoc = this.projectStore.activeDoc;
    if (!preserveWalkMode) this.host.session.leaveMode('walk');
    this.host.cancelPlacement(true);
    this.host.session.leaveMode('pickTarget');
    this.clearSculptBrush();
    const pickId = selectId !== undefined ? selectId : (cur.focusNodeId ?? cur.rootOrder[0] ?? null);
    this.host.session.selectOnly(pickId);
    this.host.renderer.applyStageEnvironment(cur.kind, cur.environment, cur.id);
    this.syncWalkLiquids();
    this.syncWalkAmbientZones();
    if (!preserveWalkMode) {
      this.host.renderer.frameDocument(viewDoc);
    }
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  /** Leaving Walk Mode restores the stage it started on, so it must run before the store changes stage. */
  private leaveWalk(): void {
    this.host.session.leaveMode('walk');
  }

  switchStage(stageId: string): boolean {
    this.leaveWalk();
    if (!this.projectStore.switchStage(stageId)) return false;
    const st = this.projectStore.currentStage;
    this.commitActiveStageView(false);
    this.host.showToast(`Stage: ${st.name}`);
    return true;
  }

  createNewStage(kind: AuthoringStageKind, name?: string): StageScene {
    this.leaveWalk();
    const count = this.projectStore.snapshot.stageOrder.length + 1;
    const label = name?.trim() || `${kind.replace(/_/g, ' ')} #${count}`;
    const st = this.projectStore.createStage({ name: label, kind, switchTo: true });
    this.projectStore.transactStage(`Initialize ${label}`, (draft) => {
      const spawnId = this.projectStore.allocId(`${st.id}-spawn`);
      draft.nodes[spawnId] = {
        id: spawnId,
        parentId: null,
        name: 'Stage Spawn',
        kind: 'spawn',
        t: [0, 0, kind === 'dungeon' || kind === 'interior_shell' ? 0 : 4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
      };
      draft.rootOrder.push(spawnId);
      draft.focusNodeId = spawnId;
    });
    this.commitActiveStageView(false, null);
    this.host.showToast(`Created stage: ${st.name}`);
    return this.projectStore.currentStage;
  }

  deleteStage(stageId: string): boolean {
    this.leaveWalk();
    if (!this.projectStore.deleteStage(stageId)) return false;
    const st = this.projectStore.currentStage;
    this.commitActiveStageView(false);
    this.host.showToast(`Removed stage (now on ${st.name})`);
    return true;
  }

  updateStageEnvironment(patch: {
    name?: string;
    skybox?: StageEnvironment['atmosphere']['skybox'];
    weather?: StageEnvironment['atmosphere']['weather'];
    timeOfDayHours?: number | null;
    groundMode?: StageGround['mode'];
    padHalfExtentM?: number;
    padY?: number;
  }): void {
    const st = this.projectStore.currentStage;
    if (patch.name !== undefined && patch.name.trim()) {
      this.projectStore.renameStage(st.id, patch.name.trim());
    }
    // A rename alone is one undo step.
    if (Object.keys(patch).every((key) => key === 'name')) {
      this.scheduleAutosave();
      this.host.syncUi();
      return;
    }
    const switchingToLand = patch.groundMode === 'land';
    if (patch.groundMode !== undefined && !switchingToLand) this.clearSculptBrush();
    const land = switchingToLand ? createSculptableGround(this.projectStore.blobs) : null;
    this.projectStore.transactStage('Update stage environment', (draft) => {
      const atmo = draft.environment.atmosphere;
      if (patch.skybox !== undefined) atmo.skybox = patch.skybox;
      if (patch.weather !== undefined) atmo.weather = patch.weather;
      if (patch.timeOfDayHours !== undefined) atmo.timeOfDayHours = patch.timeOfDayHours;
      if (patch.groundMode !== undefined) {
        if (land) {
          draft.environment.ground = land.ground;
        } else if (patch.groundMode === 'groundSnap') {
          draft.environment.ground = {
            mode: 'groundSnap',
            padHalfExtentM: patch.padHalfExtentM ?? 64,
            padY: patch.padY ?? 0,
            snapObjects: true,
          };
        } else if (patch.groundMode === 'rmbTiles') {
          draft.environment.ground = { mode: 'rmbTiles', blockWidth: 1, blockHeight: 1 };
        } else {
          draft.environment.ground = { mode: 'grid', y: 0 };
        }
      } else if (draft.environment.ground.mode === 'groundSnap') {
        if (typeof patch.padHalfExtentM === 'number' && Number.isFinite(patch.padHalfExtentM)) {
          draft.environment.ground.padHalfExtentM = Math.max(8, Math.min(512, patch.padHalfExtentM));
        }
        if (typeof patch.padY === 'number' && Number.isFinite(patch.padY)) {
          draft.environment.ground.padY = patch.padY;
        }
      }
    });
    if (land) {
      this.landSampleCache = { hash: land.hash, data: land.data };
      this.host.renderer.invalidateScene();
      this.host.showToast('Enabled 33x33 sculptable land');
    }
    const next = this.projectStore.currentStage;
    this.host.renderer.applyStageEnvironment(next.kind, next.environment, next.id);
    this.syncWalkLiquids();
    this.syncWalkAmbientZones();
    this.scheduleAutosave();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  /** Replaces active stage liquid planes undoably and refreshes renderer and Walk Mode state. */
  updateStageLiquids(nextLiquids: StageLiquidPlane[]): void {
    const clean = nextLiquids.map((l) => ({
      ...l,
      t: [l.t[0], l.t[1], l.t[2]] as Vec3,
      size: [Math.max(0.5, l.size[0]), Math.max(0.5, l.size[1])] as [number, number],
      depth: Math.max(0.25, l.depth),
      color: [l.color[0], l.color[1], l.color[2], Math.max(0.05, Math.min(1, l.color[3]))] as [number, number, number, number],
    }));
    this.projectStore.transactStage('Update stage liquids', (draft) => {
      draft.environment.liquids = clean;
    });
    const next = this.projectStore.currentStage;
    this.host.renderer.applyStageEnvironment(next.kind, next.environment, next.id);
    this.syncWalkLiquids();
    this.host.renderer.invalidateScene();
    this.scheduleAutosave();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  /** Replaces active stage ambient zones undoably and refreshes Walk Mode state. */
  updateStageAmbientZones(nextZones: StageAmbientZone[]): void {
    const clean: StageAmbientZone[] = nextZones.map((z) => ({
      ...z,
      key: z.key.trim() || 'zone',
      center: [z.center[0], z.center[1], z.center[2]] as Vec3,
      ...(z.shape === 'box'
        ? { halfExtents: [Math.max(0.5, z.halfExtents?.[0] ?? 4), Math.max(0.5, z.halfExtents?.[1] ?? 3), Math.max(0.5, z.halfExtents?.[2] ?? 4)] as Vec3, radius: undefined }
        : { radius: Math.max(0.5, z.radius ?? 6), halfExtents: undefined }),
      falloffMeters: Math.max(0, z.falloffMeters ?? 0),
      ambientSound: z.ambientSound?.trim() || undefined,
      musicTrack: z.musicTrack?.trim() || undefined,
      fogOverride: z.fogOverride ? { ...z.fogOverride, color: [...z.fogOverride.color] as Vec3 } : undefined,
      lightOverride: z.lightOverride
        ? {
            ...z.lightOverride,
            ...(z.lightOverride.ambientColor ? { ambientColor: [...z.lightOverride.ambientColor] as Vec3 } : {}),
          }
        : undefined,
    }));
    this.projectStore.transactStage('Update ambient zones', (draft) => {
      draft.environment.atmosphere.ambientZones = clean.length > 0 ? clean : undefined;
    });
    const next = this.projectStore.currentStage;
    this.host.renderer.applyStageEnvironment(next.kind, next.environment, next.id);
    this.syncWalkAmbientZones();
    this.host.renderer.invalidateScene();
    this.scheduleAutosave();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  /** Creates a 33x33 flat ALND heightmap in BlobStore and switches active stage ground to mode 'land'. */
  enableSculptableLand(): string {
    const { ground, hash, data } = createSculptableGround(this.projectStore.blobs);
    this.projectStore.transactStage('Enable sculptable land', (draft) => {
      draft.environment.ground = ground;
    });
    this.landSampleCache = { hash, data };
    const next = this.projectStore.currentStage;
    this.host.renderer.applyStageEnvironment(next.kind, next.environment, next.id);
    this.host.renderer.invalidateScene();
    this.scheduleAutosave();
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    this.host.showToast('Enabled 33x33 sculptable land');
    return hash;
  }

  /** Samples active stage ALND heightmap in meters, caching the decoded blob by hash. */
  sampleActiveLandHeight(worldX: number, worldZ: number): number | null {
    const ground = this.projectStore.currentStage.environment.ground;
    if (ground.mode !== 'land') {
      this.landSampleCache = null;
      return null;
    }
    let cached = this.landSampleCache;
    if (!cached || cached.hash !== ground.terrainBlobHash) {
      const raw = this.projectStore.blobs.get(ground.terrainBlobHash);
      if (!raw) return null;
      try {
        cached = { hash: ground.terrainBlobHash, data: decodeTerrainBlob(raw) };
        this.landSampleCache = cached;
      } catch {
        return null;
      }
    }
    return sampleTerrainHeight(cached.data, worldX, worldZ, ground.config.origin);
  }

  getSculptBrush(): SculptBrushControllerState {
    const base: SculptBrushControllerState = { ...this.sculptBrushState };
    if (base.mode === 'paintSplat') base.splatIndex = this.sculptSplatIndex;
    if (base.mode === 'scatter') {
      base.scatterPreset = this.sculptScatterPreset;
      base.scatterCount = this.sculptScatterCount;
    }
    return base;
  }

  private clearSculptBrush(): void {
    this.sculptBrushState = { ...this.sculptBrushState, active: false };
    this.sculptStroke = null;
    (this.host.renderer as { sculptBrush?: SculptBrushControllerState | null }).sculptBrush = null;
  }

  setSculptBrush(brush: SculptBrushControllerState): void {
    if (brush.splatIndex !== undefined) {
      this.sculptSplatIndex = Math.max(0, Math.min(15, Math.trunc(brush.splatIndex)));
    }
    if (brush.scatterPreset !== undefined) {
      this.sculptScatterPreset = brush.scatterPreset;
    }
    if (brush.scatterCount !== undefined) {
      this.sculptScatterCount = Math.max(1, Math.min(24, Math.trunc(brush.scatterCount)));
    }
    this.sculptBrushState = {
      active: Boolean(brush.active) && this.projectStore.currentStage.environment.ground.mode === 'land',
      mode: brush.mode,
      radiusM: Math.max(1, Math.min(32, brush.radiusM)),
      strength: Math.max(0.05, Math.min(2, brush.strength)),
      targetHeight: brush.targetHeight,
    };
    const r = this.host.renderer as { sculptBrush?: SculptBrushControllerState | null };
    r.sculptBrush = this.sculptBrushState.active ? this.getSculptBrush() : null;
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  /** Applies one terrain sculpt, splat paint, or nature scatter dab; drag strokes coalesce into one undo entry. */
  applyTerrainSculptStroke(worldPos: Vec3, finished: boolean, strengthScale = 1): number {
    const cur = this.projectStore.currentStage;
    const ground = cur.environment.ground;
    if (ground.mode !== 'land') {
      this.sculptStroke = null;
      return 0;
    }
    const brush = this.sculptBrushState;
    if (brush.mode === 'scatter') {
      const isInitialDab = !this.sculptStroke || this.sculptStroke.stageId !== cur.id || this.sculptStroke.label !== SCATTER_UNDO_LABEL;
      if (!isInitialDab) {
        if (finished) this.sculptStroke = null;
        return 0;
      }
      let data: TerrainBlobData | null = null;
      if (this.landSampleCache?.hash === ground.terrainBlobHash) {
        data = this.landSampleCache.data;
      } else {
        const raw = this.projectStore.blobs.get(ground.terrainBlobHash);
        if (!raw) {
          if (finished) this.sculptStroke = null;
          return 0;
        }
        data = decodeTerrainBlob(raw);
        this.landSampleCache = { hash: ground.terrainBlobHash, data };
      }
      this.sculptStroke = { stageId: cur.id, data, pushed: false, label: SCATTER_UNDO_LABEL };
      const preset = this.sculptScatterPreset;
      const count = this.sculptScatterCount;
      const seed = (
        Math.imul(Math.round(worldPos[0] * 100), 73856093) ^
        Math.imul(Math.round(worldPos[2] * 100), 19349663) ^
        Math.imul(++this.scatterCounter, 83492791)
      ) >>> 0;
      const placements = generateScatterPlacements(data, ground.config.origin, worldPos[0], worldPos[2], {
        preset,
        radiusM: brush.radiusM,
        count,
        seed,
      });
      if (placements.length > 0) {
        this.projectStore.transactStage(SCATTER_UNDO_LABEL, (draft) => {
          let groupId = draft.rootOrder.find((id) => draft.nodes[id]?.name === 'Nature Scatter' && draft.nodes[id]?.kind === 'room');
          if (!groupId) {
            groupId = this.projectStore.allocId('nature-scatter');
            draft.nodes[groupId] = {
              id: groupId,
              parentId: null,
              name: 'Nature Scatter',
              kind: 'room',
              t: [0, 0, 0],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [],
            };
            draft.rootOrder.push(groupId);
            draft.children[groupId] = [];
          }
          const groupChildren = (draft.children[groupId] ??= []);
          for (const p of placements) {
            const nodeId = this.projectStore.allocId(`scatter-${preset}`);
            draft.nodes[nodeId] = {
              id: nodeId,
              parentId: groupId,
              name: `${SCATTER_NODE_NAMES[preset]} ${groupChildren.length + 1}`,
              kind: 'flat',
              t: [p.position[0], p.position[1], p.position[2]],
              r: [0, p.yawDeg, 0],
              s: [p.scale, p.scale, p.scale],
              components: [{
                kind: 'flat',
                textureArchive: p.textureArchive,
                textureRecord: p.textureRecord,
                flags: 0,
                magnitude: 1,
              }],
            };
            groupChildren.push(nodeId);
            draft.children[nodeId] = [];
          }
        });
        this.sculptStroke.pushed = true;
        this.host.renderer.invalidateScene();
        this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
        this.host.showToast(`Scattered ${placements.length} ${preset}`);
      }
      if (finished) {
        this.sculptStroke = null;
        this.scheduleAutosave();
        this.host.syncUi();
      }
      return placements.length;
    }

    if (strengthScale <= 0) {
      if (finished) {
        this.sculptStroke = null;
        this.scheduleAutosave();
        this.host.syncUi();
      }
      return 0;
    }

    const undoLabel = brush.mode === 'paintSplat' ? SPLAT_UNDO_LABEL : SCULPT_UNDO_LABEL;
    if (!this.sculptStroke || this.sculptStroke.stageId !== cur.id || this.sculptStroke.label !== undoLabel) {
      const raw = this.projectStore.blobs.get(ground.terrainBlobHash);
      if (!raw) {
        if (finished) this.sculptStroke = null;
        return 0;
      }
      this.sculptStroke = {
        stageId: cur.id,
        data: decodeTerrainBlob(raw),
        pushed: false,
        label: undoLabel,
      };
    }

    const stroke = this.sculptStroke;
    const res = brush.mode === 'paintSplat'
      ? applyTerrainSplatBrush(stroke.data, worldPos[0], worldPos[2], ground.config.origin, {
          splatIndex: this.sculptSplatIndex,
          radiusM: brush.radiusM,
        })
      : applyTerrainBrush(stroke.data, worldPos[0], worldPos[2], ground.config.origin, {
          mode: brush.mode,
          radiusM: brush.radiusM,
          strength: Math.max(0.01, Math.min(4, brush.strength * strengthScale)),
          targetHeight: brush.mode === 'flatten' ? brush.targetHeight : undefined,
        });

    if (res.modifiedCells > 0) {
      stroke.data = res.data;
      const bytes = encodeTerrainBlob(res.data);
      const nextHash = sha256HexSync(bytes);
      this.projectStore.blobs.putSyncHash(nextHash, bytes);
      this.landSampleCache = { hash: nextHash, data: res.data };

      this.host.setSuppressRender?.(true);
      try {
        if (stroke.pushed && this.projectStore.undoLabel === stroke.label) {
          this.projectStore.undo();
        }
        this.projectStore.transactStage(stroke.label, (draft) => {
          if (draft.environment.ground.mode === 'land') {
            draft.environment.ground.terrainBlobHash = nextHash;
          }
        });
        stroke.pushed = true;
      } finally {
        this.host.setSuppressRender?.(false);
      }

      const next = this.projectStore.currentStage;
      this.host.renderer.applyStageEnvironment(next.kind, next.environment, next.id);
      this.host.renderer.invalidateScene();
      this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    }

    if (finished) {
      this.sculptStroke = null;
      this.scheduleAutosave();
      this.host.syncUi();
    }
    return res.modifiedCells;
  }

  /** Parses an .obj or .glb mesh into POIM, stores it (plus embedded GLB textures) in BlobStore, and places a 'poim' node. */
  async importCustomMeshFile(
    name: string,
    bytes: Uint8Array,
  ): Promise<{ nodeId: string; assetHash: string; vertexCount: number; triangleCount: number; extractedTextures?: number }> {
    const cleanName = name.trim() || 'Custom Mesh';
    if (cleanName.toLowerCase().endsWith('.gltf')) throw new Error('Text .gltf files are not supported. Export the model as a .glb file.');
    const isGlb =
      cleanName.toLowerCase().endsWith('.glb') ||
      (bytes.byteLength >= 4 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC);
    const label = cleanName.replace(/\.(obj|glb)$/i, '') || 'Custom Mesh';
    const mesh = isGlb
      ? parseGlbToPoim(bytes, label)
      : parseObjToPoim(new TextDecoder('utf-8').decode(bytes), label);
    const encoded = encodePoimBlob(mesh);
    const assetHash = await this.projectStore.blobs.put(encoded);
    const extracted = isGlb ? extractGlbTextures(bytes) : [];
    let materialOverrides: PoimMeshComponent['materialOverrides'];
    if (extracted.length > 0) {
      materialOverrides = {};
      for (const tex of extracted) {
        const textureSha = await this.projectStore.blobs.put(tex.bytes);
        materialOverrides[tex.materialIndex] = {
          ...materialOverrides[tex.materialIndex],
          textureSha,
        };
      }
    }
    const nodeId = this.projectStore.allocId('poim');
    const comp: PoimMeshComponent = {
      kind: 'poimMesh',
      assetHash,
      physicsShape: 'prim',
      doubleSided: false,
      ...(materialOverrides ? { materialOverrides } : {}),
    };
    const ct = this.host.renderer.camera.target;
    const node: DocNode = {
      id: nodeId,
      parentId: null,
      name: label,
      kind: 'poim',
      t: [Number(ct[0].toFixed(2)), Number(ct[1].toFixed(2)), Number(ct[2].toFixed(2))],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [comp],
    };
    this.projectStore.addNode(node);
    this.host.selectNodes([nodeId]);
    this.host.renderer.invalidateScene();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
    const vertexCount = mesh.positions.length / 3;
    const triangleCount = mesh.indices.length / 3;
    const texNote = extracted.length > 0 ? `, ${extracted.length} tex` : '';
    this.host.showToast(`Imported ${label} (${vertexCount} verts, ${triangleCount} tris${texNote})`);
    return { nodeId, assetHash, vertexCount, triangleCount, extractedTextures: extracted.length };
  }

  /** Updates overworld pixel, climate, and surface entrance block metadata on the active stage. */
  updateOverworldSlot(patch: {
    pixelX?: number;
    pixelY?: number;
    regionIndex?: number;
    worldClimate?: number;
    entranceBlock?: string;
    showSurroundings?: boolean;
  }): void {
    const cur = this.projectStore.currentStage;
    this.projectStore.transactStage('Update overworld slot', (draft) => {
      const nextMeta = { ...draft.metadata };
      if (typeof patch.pixelX === 'number' && Number.isFinite(patch.pixelX)) {
        nextMeta.pixelX = Math.max(0, Math.min(999, Math.trunc(patch.pixelX)));
      }
      if (typeof patch.pixelY === 'number' && Number.isFinite(patch.pixelY)) {
        nextMeta.pixelY = Math.max(0, Math.min(499, Math.trunc(patch.pixelY)));
      }
      if (typeof patch.regionIndex === 'number' && Number.isFinite(patch.regionIndex)) {
        nextMeta.regionIndex = Math.trunc(patch.regionIndex);
      } else if (patch.pixelX !== undefined || patch.pixelY !== undefined) {
        const detectedRegion = this.host.assets.getRegionAt(nextMeta.pixelX, nextMeta.pixelY);
        if (detectedRegion >= 0) nextMeta.regionIndex = detectedRegion;
      }
      if (typeof patch.worldClimate === 'number' && Number.isFinite(patch.worldClimate)) {
        nextMeta.worldClimate = Math.trunc(patch.worldClimate);
      } else if (patch.pixelX !== undefined || patch.pixelY !== undefined) {
        nextMeta.worldClimate = this.host.assets.getClimateAt(nextMeta.pixelX, nextMeta.pixelY);
      }
      if (typeof patch.entranceBlock === 'string') {
        nextMeta.entranceBlock = patch.entranceBlock.trim().toUpperCase();
      }
      draft.metadata = nextMeta;
    });
    if (typeof patch.showSurroundings === 'boolean') {
      this.host.session.setReadability({ overworldSurroundings: patch.showSurroundings });
    } else if (patch.pixelX !== undefined || patch.pixelY !== undefined || patch.entranceBlock !== undefined) {
      if (cur.kind === 'dungeon') {
        this.host.session.setReadability({ overworldSurroundings: true });
      }
    }
    this.host.renderer.invalidateScene();
    const nextCur = this.projectStore.currentStage;
    const pf = computeOverworldPrefetchArgs(this.host.store.activeDoc, nextCur.kind, nextCur.environment);
    void this.host.assets.forkGround.ensurePixelReady(this.host.assets.activeTargetId, pf.px, pf.py, {
      arena2FolderId: this.host.assets.folder?.id ?? null,
      locationRect: pf.locationRect,
      climateType: pf.climateType,
    });
    this.host.syncUi();
    this.host.renderer.render(this.host.store.activeDoc, this.host.compileResult);
  }

  /** Creates or opens a linked classic exterior stage from the active dungeon's slotted .RMB block. */
  openSlottedExteriorStage(): boolean {
    this.leaveWalk();
    const cur = this.projectStore.currentStage;
    const bsa = this.host.assets.getBlocksBsa();
    if (!bsa) {
      this.host.showToast('Connect ARENA2 first to open the slotted exterior stage');
      return false;
    }
    const rawBlock = cur.metadata.entranceBlock?.trim().toUpperCase();
    const blockName = rawBlock && rawBlock.endsWith('.RMB') && bsa.findByName(rawBlock) !== undefined
      ? rawBlock
      : 'CUSTAA30.RMB';
    const existing = this.projectStore.snapshot.stageOrder
      .map((id) => this.projectStore.snapshot.stages[id])
      .find((s) => s && s.kind === 'classic_exterior' && s.metadata.entranceBlock === blockName);
    if (existing) {
      return this.switchStage(existing.id);
    }
    const extStage = createStageFromClassicRmbBlock(bsa, blockName, {
      stageId: `${cur.id}-overworld`,
      stageName: `${blockName} Overworld`,
    });
    const door = makePortalNode(this.projectStore.allocId('portal'), cur.name, cur.id, [51.2, 0, 51.2], 'dungeon_door');
    this.projectStore.createStage({
      id: extStage.id,
      name: extStage.name,
      kind: 'classic_exterior',
      environment: extStage.environment,
      switchTo: true,
      content: {
        nodes: { ...extStage.nodes, [door.id]: door },
        rootOrder: [...extStage.rootOrder, door.id],
        children: { ...extStage.children, [door.id]: [] },
        focusNodeId: extStage.focusNodeId,
        metadata: {
          ...extStage.metadata,
          pixelX: cur.metadata.pixelX,
          pixelY: cur.metadata.pixelY,
          regionIndex: cur.metadata.regionIndex,
          worldClimate: cur.metadata.worldClimate,
          entranceBlock: blockName,
        },
      },
    });
    this.commitActiveStageView(false, extStage.focusNodeId ?? null);
    this.host.showToast(`Opened slotted overworld ${blockName}`);
    return true;
  }

  loadClassicRmbBlock(blockName: string): boolean {
    const bsa = this.host.assets.getBlocksBsa();
    if (!bsa) {
      this.host.showToast('Connect ARENA2 first to load classic .RMB blocks');
      return false;
    }
    const stage = createStageFromClassicRmbBlock(bsa, blockName);
    replaceWhenConfirmed(this.host, () => this.installClassicRmbStage(blockName, stage));
    return true;
  }

  private installClassicRmbStage(blockName: string, stage: StageScene): void {
    this.leaveWalk();
    this.host.assets.clearMissingAssets();
    const proj = migrateDocumentToV4(createBlankDungeonDocument());
    proj.id = `rmb-${blockName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    proj.title = blockName;
    proj.entryStageId = stage.id;
    proj.stageOrder = [stage.id];
    proj.stages = { [stage.id]: stage };
    this.projectStore.blobs.clear();
    this.host.renderer.walkRuntime?.ambientMixer?.clearMusicCache?.();
    this.host.session.setAssetMode('arena2');
    this.projectStore.replaceProject(proj, `Open ${blockName}`, { assetMode: 'arena2' });
    this.host.setLastDocId(this.projectStore.snapshot.id);
    this.host.libraryOpen = false;
    this.host.autosave.replaced(this.projectStore.snapshot);
    this.commitActiveStageView(false, stage.focusNodeId ?? null);
    this.host.showToast(`Opened classic exterior ${blockName}`);
  }

  /** Opens a selected RMB building's classic interior or creates an editable interior shell on empty buildings. */
  openOrCreateBuildingInterior(buildingNodeId: string): boolean {
    this.leaveWalk();
    const cur = this.projectStore.currentStage;
    const node = cur.nodes[buildingNodeId];
    if (!node) return false;
    const rmbBlockName = typeof node.meta?.rmbBlockName === 'string' ? node.meta.rmbBlockName : null;
    const buildingIndex = typeof node.meta?.buildingIndex === 'number' ? node.meta.buildingIndex : null;
    if (!rmbBlockName || buildingIndex === null) return false;

    const existing = findBuildingInterior(this.projectStore.snapshot, cur, node);
    if (existing) return this.switchStage(existing);

    const storedKey = node.meta?.rmbSnapshotKey;
    const bsa = typeof storedKey === 'string' ? rmbSourceFromAsset(storedKey, (hash) => this.projectStore.blobs.get(hash)) : this.host.assets.getBlocksBsa();
    if (!bsa) {
      this.host.showToast(storedKey ? `The stored data of ${rmbBlockName} is missing. Import its .RMB.json file again.` : 'Connect ARENA2 to open this interior.');
      return false;
    }

    const intStage = createStageFromClassicRmbInterior(bsa, rmbBlockName, buildingIndex, {
      parentStageId: cur.id,
      buildingNodeId: node.id,
      getArch3dMesh: (id) => this.host.assets.getArch3dMesh(id),
    });

    const created = this.projectStore.createStage({
      id: intStage.id,
      name: intStage.name,
      kind: intStage.kind,
      environment: intStage.environment,
      interior: intStage.interior,
      switchTo: false,
      content: { nodes: intStage.nodes, rootOrder: intStage.rootOrder, children: intStage.children, focusNodeId: intStage.focusNodeId },
    });

    const copied = copiedDoorNodeIds(this.projectStore.snapshot, cur, node);
    // Attach an exterior return spawn + entrance portal on the building root in the parent exterior stage.
    const parentStageId = cur.id;
    const exitSpawnTag = makeRmbBuildingExitTag(rmbBlockName, buildingIndex, node.id);
    const bPos: Vec3 = [node.t[0], Math.max(0, node.t[1]), node.t[2] + 3.2];
    this.projectStore.transactStage(
      `Link interior ${rmbBlockName} #${buildingIndex}`,
      (draft) => {
        for (const id of copied) nodeGraph.deleteSubtree(draft, id);
        const doorId = this.projectStore.allocId(`portal-int-${buildingIndex}`);
        const returnSpawnId = this.projectStore.allocId(`spawn-ext-${buildingIndex}`);
        draft.nodes[doorId] = {
          id: doorId,
          parentId: node.id,
          name: `Enter ${rmbBlockName} #${buildingIndex}`,
          kind: 'exit',
          t: bPos,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [
            {
              kind: 'portalLink',
              targetStageId: created.id,
              targetSpawnTag: 'entry',
              portalKind: 'building_door',
              bidirectional: true,
              buildingIndex,
            },
          ],
        };
        draft.nodes[returnSpawnId] = {
          id: returnSpawnId,
          parentId: node.id,
          name: `Return Threshold #${buildingIndex}`,
          kind: 'spawn',
          t: bPos,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ kind: 'spawn', tag: exitSpawnTag, isStarting: false }],
        };
        draft.children[node.id] = [...(draft.children[node.id] ?? []), doorId, returnSpawnId];
      },
      { stageId: parentStageId, origin: 'human' },
    );

    this.projectStore.switchStage(created.id);
    this.commitActiveStageView(false, intStage.focusNodeId ?? null);
    this.host.inspectorOpen = true;
    this.host.showToast(
      intStage.kind === 'classic_rmb_interior'
        ? `Opened classic interior (#${buildingIndex})`
        : `Created editable interior shell (#${buildingIndex})`,
    );
    return true;
  }

  /** Crosses a PortalLink while remaining in Walk Mode, preserving collected keys and inventory state. */
  traversePortalInWalkMode(req: PortalTransitionRequest): boolean {
    const targetStage = this.projectStore.snapshot.stages[req.targetStageId];
    if (!targetStage) {
      this.host.showToast(`Missing portal target stage '${req.targetStageId}'`);
      return false;
    }

    const walk = this.host.renderer.walkRuntime;
    walk.sim.resetForStageSwitch(targetStage.id);
    this.projectStore.switchStage(targetStage.id);
    this.commitActiveStageView(true, null);

    const targetDoc = this.host.store.activeDoc;
    const all = listAllNodes(targetDoc).filter((n) => n.visible !== false);
    const anySpawn = findArrivalSpawn(all, req.targetSpawnTag);

    const rule = STAGE_KIND_RULES[targetStage.kind];
    if (anySpawn) {
      const floors = this.host.renderer.spatialWorld.floorsAt(anySpawn.t[0], anySpawn.t[2], {
        maxY: anySpawn.t[1] + 2.0,
        includeShell: true,
      });
      const y = floors[0]?.y ?? Math.max(rule.fallbackFloorY, anySpawn.t[1]);
      this.host.renderer.camera.walkPos = [anySpawn.t[0], y + 1.65, anySpawn.t[2]];
    } else {
      const sp = this.host.renderer.spatialWorld.findWalkSpawn(targetDoc, [0, 2, 0], [0, 0, 0], { eyeHeight: 1.65 });
      this.host.renderer.camera.walkPos = [...sp.pos];
    }

    walk.velY = 0;
    walk.grounded = true;
    walk.setMessage(`Entered ${targetStage.name}`);
    this.host.syncUi();
    this.host.renderer.render(targetDoc, this.host.compileResult);
    return true;
  }

  /** Attaches or creates a default Stage Spawn + PortalLink inside a stage when missing. */
  ensurePortalNode(
    sourceStageId: string,
    targetStageId: string,
    pos: Vec3,
    portalKind: PortalLinkComponent['portalKind'] = 'dungeon_door',
    lockKeyId?: string,
  ): string {
    const id = this.projectStore.allocId('portal');
    const targetName = this.projectStore.snapshot.stages[targetStageId]?.name ?? targetStageId;
    const node = makePortalNode(id, targetName, targetStageId, pos, portalKind, lockKeyId);
    if (sourceStageId === this.projectStore.currentStageId) {
      this.host.store.addNode(node);
    } else {
      this.projectStore.transactStage(`Add portal to ${targetName}`, (draft) => {
        draft.nodes[node.id] = node;
        if (node.parentId === null) {
          draft.rootOrder.push(node.id);
        } else {
          (draft.children[node.parentId] ??= []).push(node.id);
        }
        draft.children[node.id] ??= [];
      }, { stageId: sourceStageId });
    }
    return id;
  }
}

export { sha256HexSync, SpatialWorld };
