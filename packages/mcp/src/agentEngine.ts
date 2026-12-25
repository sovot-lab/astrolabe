import {
  BlobStore,
  buildLiveSync,
  ClassicBsa,
  createBlankDungeonDocument,
  listAllNodes,
  ProjectStore,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type DocNode,
} from '@astrolabe/core';
import type { AstrolabeKitV1 } from '@astrolabe/spatial';
import { TARGET_PROFILES, type CompileResult, type TargetId } from '@astrolabe/targets';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import { ARCH_SNAP_TOOL_NAMES, runArchSnapTool } from './archSnapTools.ts';
import { MULTIPART_DUNGEON_TOOL_NAMES, runMultipartDungeonTool } from './multipartDungeonTools.ts';
import { WIRING_TOOL_NAMES, runWiringTool } from './wiringTools.ts';
import { PATROL_TOOL_NAMES, runPatrolTool } from './patrolTools.ts';
import { LIGHT_SOUND_TOOL_NAMES, runLightSoundTool } from './lightSoundTools.ts';
import { QUEST_SOURCE_TOOL_NAMES, runQuestSourceTool } from './questSourceTools.ts';
import { DUNGEON_BUILD_TOOL_NAMES, runDungeonBuildTool } from './dungeonBuildTools.ts';
import type { AstrolabeLiveBridge, LiveStageSync, RefusalReason } from './liveBridge.ts';
import { NODE_EDIT_TOOL_NAMES, runNodeEditTool } from './nodeEditTools.ts';
import { PARITY_TOOL_NAMES, runParityTool } from './parityTools.ts';
import { grantedKeysInOtherStages, validatePlayability } from '@astrolabe/simulation';
import { runScenarioTool, SCENARIO_TOOL_NAMES } from './scenarioTools.ts';
import {
  listDoorwayPortalsTool,
  placeOnFloorTool,
  projectBlobGetter,
  queryFloorsTool,
  simulatePlaythroughTool,
  stitchClassicBlockTool,
  testClearanceTool,
  type Arch3dMeshGetter,
} from './spatialTools.ts';
import {
  addNpcTool,
  createStageTool,
  linkStagePortalTool,
  listClassicRmbBlocksTool,
  listStagesTool,
  loadClassicRmbBlockTool,
  openBuildingInteriorTool,
  setOverworldSlotTool,
  setStageEnvironmentTool,
  switchStageTool,
  type StageToolHost,
} from './stageTools.ts';
import { READ_ONLY_TOOLS } from './toolPolicy.ts';

export interface AgentEngineOptions {
  initialDoc?: AstrolabeDocument;
  initialProject?: AstrolabeProjectV4;
  blobs?: BlobStore;
  savedKits?: ReadonlyMap<string, AstrolabeKitV1>;
  blocksBsa?: ClassicBsa;
  getArch3dMesh?: Arch3dMeshGetter;
  liveBridge?: AstrolabeLiveBridge;
}

/** Listener tag on edits applied from a human sync, so they are not echoed back over the bridge. */
const HUMAN_SYNC_TAG = 'human-sync';

export class AstrolabeAgentEngine {
  readonly projectStore: ProjectStore;
  blocksBsa: ClassicBsa | null;
  getArch3dMesh?: Arch3dMeshGetter;
  liveBridge: AstrolabeLiveBridge | null = null;
  readonly savedKits = new Map<string, AstrolabeKitV1>();
  uid = 1;
  private unsubHumanSync: (() => void) | null = null;
  private lastSyncedProjectId: string | null = null;
  private knownStageIds: Set<string>;
  private applyingHuman = false;

  constructor(options: AgentEngineOptions = {}) {
    const blobs = options.blobs ? BlobStore.fromRecord(options.blobs.toRecord()) : new BlobStore();
    this.projectStore = new ProjectStore(options.initialProject ?? options.initialDoc ?? createBlankDungeonDocument({ title: 'Blank Dungeon' }), blobs);
    this.knownStageIds = new Set(this.projectStore.snapshot.stageOrder);
    if (options.savedKits) {
      for (const [k, v] of options.savedKits) this.savedKits.set(k, structuredClone(v));
    }
    this.blocksBsa = options.blocksBsa ?? null;
    this.getArch3dMesh = options.getArch3dMesh;
    this.projectStore.subscribe((project, activeStageId, label, origin, tag, stageId) => {
      if (tag === HUMAN_SYNC_TAG || this.applyingHuman || !this.liveBridge) return;
      const editedStageId = stageId && project.stages[stageId] ? stageId : activeStageId;
      const type = this.lastSyncedProjectId === project.id ? 'doc_transact' : 'doc_replace';
      this.lastSyncedProjectId = project.id;
      const removedStageIds = [...this.knownStageIds].filter((id) => !project.stages[id]);
      this.knownStageIds = new Set(project.stageOrder);
      this.liveBridge.broadcastSync({
        ...buildLiveSync(project, { type, label, origin, revision: this.projectStore.version, activeStageId, stageId: editedStageId }),
        ...(removedStageIds.length ? { removedStageIds } : {}),
      });
    });
    if (options.liveBridge) this.attachLiveBridge(options.liveBridge);
  }

  /** Compiles the current stage of the whole v4 project so fork hooks see every stage. */
  private compileActive(target: TargetId): Promise<CompileResult> {
    return TARGET_PROFILES[target].compile(this.projectStore.snapshot, {
      stageId: this.projectStore.currentStageId,
      assetMode: this.projectStore.assetMode,
      getBlob: (hash) => this.projectStore.blobs.get(hash),
    });
  }

  private stageHost(): StageToolHost {
    return {
      projectStore: this.projectStore,
      blocksBsa: this.blocksBsa,
      getArch3dMesh: this.getArch3dMesh,
      nextId: (prefix) => this.nextId(prefix),
      requireVec3: (raw, label, pos) => this.requireVec3(raw, label, pos),
    };
  }

  private authoringHost(): AuthoringToolHost {
    return {
      projectStore: this.projectStore,
      blocksBsa: this.blocksBsa,
      getArch3dMesh: this.getArch3dMesh,
      savedKits: this.savedKits,
      nextId: (prefix) => this.nextId(prefix),
      nextIdIn: (nodes, prefix) => this.nextIdIn(nodes, prefix),
      getNode: (nodeId) => this.getNode(nodeId),
      requireVec3: (raw, label, pos) => this.requireVec3(raw, label, pos),
      compileActive: (target) => this.compileActive(target),
      getTarget: (target) => this.getTarget(target),
      callTool: (toolName, toolArgs) => this.callTool(toolName, toolArgs),
      createStagedEngine: () => {
        const staged = new AstrolabeAgentEngine({
          initialProject: this.projectStore.snapshot,
          blobs: this.projectStore.blobs,
          savedKits: this.savedKits,
          blocksBsa: this.blocksBsa ?? undefined,
          getArch3dMesh: this.getArch3dMesh,
        });
        staged.uid = this.uid;
        staged.projectStore.assetMode = this.projectStore.assetMode;
        staged.projectStore.switchStage(this.projectStore.currentStageId, { origin: 'agent' });
        return staged;
      },
      syncStagedUid: (staged) => {
        if (typeof staged.uid === 'number' && staged.uid > this.uid) this.uid = staged.uid;
      },
    };
  }

  get revision(): number {
    return this.projectStore.version;
  }

  get documentId(): string {
    return this.projectStore.activeDoc.id;
  }

  attachLiveBridge(bridge: AstrolabeLiveBridge): void {
    this.unsubHumanSync?.();
    this.liveBridge = bridge;
    bridge.blobs = this.projectStore.blobs;
    bridge.snapshot = () => this.liveSnapshot();
    this.unsubHumanSync = bridge.onHumanSync((msg, floor) => this.syncFromHuman(msg, floor));
  }

  /** Every stage of the project as sync messages, the active stage last, for a client that just connected. */
  private liveSnapshot(): LiveStageSync[] {
    const project = this.projectStore.snapshot;
    const active = this.projectStore.currentStageId;
    this.knownStageIds = new Set(project.stageOrder);
    return [...project.stageOrder.filter((id) => id !== active), active].map((stageId) =>
      buildLiveSync(project, { type: 'doc_replace', label: stageId === active ? 'Agent snapshot' : '', origin: 'agent', revision: this.projectStore.version, activeStageId: active, stageId }),
    );
  }

  /** Applies a validated human_sync to msg.stageId only, then drops the stages the human deleted; other stages and the active stage stay. */
  syncFromHuman(msg: LiveStageSync, floor = this.liveBridge?.lastSentRevision ?? 0): { ok: true; revision: number; changed: boolean } | { ok: false; error: string; reason: RefusalReason } {
    const reject = (reason: RefusalReason, error: string) => {
      if (this.liveBridge) this.liveBridge.lastRejectedSync = error;
      return { ok: false as const, error, reason };
    };
    if (msg.projectId !== this.projectStore.snapshot.id) return reject('project', `human_sync is for project '${msg.projectId}', not '${this.projectStore.snapshot.id}'`);
    if (msg.revision < floor) return reject('stale', `human_sync is based on revision ${msg.revision}, behind ${floor}`);
    this.applyingHuman = true;
    try {
      let changed = this.projectStore.applyStageSync(msg.stage, msg.label || 'Human edit', { origin: 'human', tag: HUMAN_SYNC_TAG, meta: msg.projectMeta });
      for (const id of msg.removedStageIds ?? []) changed = this.projectStore.deleteStage(id, { origin: 'human' }) || changed;
      this.knownStageIds = new Set(this.projectStore.snapshot.stageOrder);
      if (this.liveBridge) this.liveBridge.lastRejectedSync = null;
      return { ok: true, revision: this.projectStore.version, changed };
    } finally {
      this.applyingHuman = false;
    }
  }

  protected nextId(prefix: string): string {
    return this.nextIdIn(this.projectStore.activeDoc.nodes, prefix);
  }

  protected nextIdIn(nodes: Record<string, DocNode>, prefix: string): string {
    let id = `${prefix}-${this.uid++}`;
    while (Object.hasOwn(nodes, id)) {
      id = `${prefix}-${this.uid++}`;
    }
    return id;
  }

  protected getNode(nodeId: string): DocNode {
    if (!Object.hasOwn(this.projectStore.activeDoc.nodes, nodeId)) {
      throw new Error(`Node '${nodeId}' not found`);
    }
    return this.projectStore.activeDoc.nodes[nodeId]!;
  }

  protected requireVec3(raw: unknown, label: string, positive = false): [number, number, number] {
    if (!Array.isArray(raw) || raw.length !== 3) {
      throw new Error(`${label} must be a 3-number array`);
    }
    const out: [number, number, number] = [Number(raw[0]), Number(raw[1]), Number(raw[2])];
    if (out.some((n) => !Number.isFinite(n) || (positive && n <= 0))) {
      throw new Error(`${label} must contain finite${positive ? ' positive' : ''} numbers`);
    }
    return out;
  }

  protected getTarget(target?: string): TargetId {
    const id = (target ?? 'dfu') as TargetId;
    if (!Object.hasOwn(TARGET_PROFILES, id)) {
      throw new Error(`Unknown target '${String(target)}'`);
    }
    return id;
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (!READ_ONLY_TOOLS.has(name) && args.expectedRevision !== undefined) {
      const expected = Number(args.expectedRevision);
      if (!Number.isInteger(expected) || expected !== this.projectStore.version) {
        return {
          ok: false,
          error: 'REVISION_CONFLICT',
          expectedRevision: args.expectedRevision,
          currentRevision: this.projectStore.version,
          documentId: this.projectStore.activeDoc.id,
        };
      }
    }
    if (DUNGEON_BUILD_TOOL_NAMES.has(name)) {
      return runDungeonBuildTool(this.authoringHost(), name, args);
    }
    if (SCENARIO_TOOL_NAMES.has(name)) {
      return runScenarioTool(this.authoringHost(), name, args);
    }
    if (ARCH_SNAP_TOOL_NAMES.has(name)) {
      return runArchSnapTool(this.authoringHost(), name, args);
    }
    if (MULTIPART_DUNGEON_TOOL_NAMES.has(name)) {
      return runMultipartDungeonTool(this.authoringHost(), name, args);
    }
    if (WIRING_TOOL_NAMES.has(name)) {
      return runWiringTool(this.authoringHost(), name, args);
    }
    if (PATROL_TOOL_NAMES.has(name)) {
      return runPatrolTool(this.authoringHost(), name, args);
    }
    if (LIGHT_SOUND_TOOL_NAMES.has(name)) {
      return runLightSoundTool(this.authoringHost(), name, args);
    }
    if (QUEST_SOURCE_TOOL_NAMES.has(name)) {
      return runQuestSourceTool(this.authoringHost(), name, args);
    }
    if (PARITY_TOOL_NAMES.has(name)) {
      return runParityTool(this.authoringHost(), name, args);
    }
    if (NODE_EDIT_TOOL_NAMES.has(name)) {
      return runNodeEditTool(this.authoringHost(), name, args);
    }
    switch (name) {
      case 'doc_summary': {
        const doc = this.projectStore.activeDoc;
        return {
          id: doc.id,
          documentId: doc.id,
          revision: this.projectStore.version,
          title: doc.title,
          assetMode: doc.assetMode,
          stage: doc.stage,
          nodeCount: Object.keys(doc.nodes).length,
          rootCount: doc.rootOrder.length,
          canUndo: this.projectStore.canUndo(),
          canRedo: this.projectStore.canRedo(),
          ...(this.liveBridge?.lastRejectedSync ? { lastRejectedSync: this.liveBridge.lastRejectedSync } : {}),
        };
      }
      case 'list_nodes': {
        const kind = typeof args.kind === 'string' ? args.kind : undefined;
        const parentId = typeof args.parentId === 'string' ? args.parentId : undefined;
        const nodes = listAllNodes(this.projectStore.activeDoc).filter((n) => {
          if (kind && n.kind !== kind) return false;
          if (parentId && n.parentId !== parentId) return false;
          return true;
        });
        return nodes.map((n) => ({
          id: n.id,
          parentId: n.parentId,
          name: n.name,
          kind: n.kind,
          t: n.t,
          r: n.r,
          visible: n.visible ?? true,
          components: n.components.map((c) => c.kind),
        }));
      }
      case 'get_door_sockets': {
        const out = [];
        for (const n of listAllNodes(this.projectStore.activeDoc)) {
          for (const c of n.components) {
            if (c.kind === 'doorSocket') {
              out.push({ nodeId: n.id, nodeName: n.name, edge: c.edge, slot: c.slot, t: n.t });
            }
          }
        }
        return out;
      }
      case 'check_playability': {
        const project = this.projectStore.snapshot;
        return validatePlayability(this.projectStore.activeDoc, {
          externalKeyIds: grantedKeysInOtherStages(project, this.projectStore.currentStageId),
        });
      }
      case 'target_lint': {
        const target = this.getTarget(args.target as string | undefined);
        const res = await this.compileActive(target);
        return {
          target,
          summary: res.summary,
          ledger: res.ledger,
          diagnostics: res.diagnostics.map((d) => ({
            id: d.id,
            code: d.code,
            severity: d.severity,
            nodeId: d.nodeId,
            message: d.message,
            remediationLabel: d.remediation?.label ?? null,
          })),
        };
      }
      case 'compile_target': {
        const target = this.getTarget(args.target as string | undefined);
        const res = await this.compileActive(target);
        const dec = new TextDecoder();
        return {
          target,
          summary: res.summary,
          files: res.files.map((f) => ({
            path: f.path,
            bytes: f.bytes.byteLength,
            mime: f.mime,
            preview: f.bytes.byteLength <= 4096 ? dec.decode(f.bytes).slice(0, 600) : undefined,
          })),
        };
      }
      case 'undo':
        return { ok: this.projectStore.undo() };
      case 'redo':
        return { ok: this.projectStore.redo() };
      case 'query_floors':
        return queryFloorsTool(this.projectStore.activeDoc, args, this.getArch3dMesh, this.projectStore.currentStage.environment, projectBlobGetter(this.projectStore));
      case 'test_clearance':
        return testClearanceTool(this.projectStore.activeDoc, args, this.getArch3dMesh, this.projectStore.currentStage.environment, projectBlobGetter(this.projectStore));
      case 'list_doorway_portals':
        return listDoorwayPortalsTool(this.projectStore.activeDoc, this.getArch3dMesh, projectBlobGetter(this.projectStore));
      case 'stitch_classic_block':
        return stitchClassicBlockTool(this.projectStore, this.blocksBsa, args);
      case 'place_on_floor':
        return placeOnFloorTool(this.projectStore, (p) => this.nextId(p), args, this.getArch3dMesh, this.projectStore.currentStage.environment);
      case 'simulate_playthrough':
        return simulatePlaythroughTool(
          this.projectStore.activeDoc,
          args,
          this.getArch3dMesh,
          this.projectStore.snapshot,
          this.projectStore.currentStage.environment,
          projectBlobGetter(this.projectStore),
        );
      case 'list_stages':
        return listStagesTool(this.stageHost());
      case 'create_stage':
        return createStageTool(this.stageHost(), args);
      case 'switch_stage':
        return switchStageTool(this.stageHost(), args);
      case 'set_stage_environment':
        return setStageEnvironmentTool(this.stageHost(), args);
      case 'list_classic_rmb_blocks':
        return listClassicRmbBlocksTool(this.stageHost(), args);
      case 'load_classic_rmb_block':
        return loadClassicRmbBlockTool(this.stageHost(), args);
      case 'open_building_interior':
        return openBuildingInteriorTool(this.stageHost(), args);
      case 'link_stage_portal':
        return linkStagePortalTool(this.stageHost(), args);
      case 'add_npc':
        return addNpcTool(this.stageHost(), args);
      case 'set_overworld_slot':
        return setOverworldSlotTool(this.stageHost(), args);
      case 'set_camera':
      case 'set_view_mode':
      case 'select_nodes':
      case 'project_anchors': {
        if (!this.liveBridge || this.liveBridge.clientCount === 0) {
          return {
            ok: false,
            mode: 'headless',
            reason: 'No live Astrolabe client connected to the WebSocket bridge.',
          };
        }
        const res = await this.liveBridge.requestStudioCommand(name, args);
        return { ...res, mode: 'live' };
      }
      case 'capture_view': {
        if (!this.liveBridge || this.liveBridge.clientCount === 0) {
          return {
            ok: false,
            mode: 'headless',
            reason: 'No live Astrolabe client connected to the WebSocket bridge.',
          };
        }
        const lightingMode =
          args.lightingMode === 'lit' || args.lightingMode === 'torchlight' || args.lightingMode === 'fullbright'
            ? args.lightingMode
            : undefined;
        const sliceY = typeof args.sliceY === 'number' && Number.isFinite(args.sliceY) ? args.sliceY : undefined;
        const fullWindow = Boolean(args.fullWindow);
        const res = await this.liveBridge.requestCapture({ lightingMode, sliceY, fullWindow });
        return { ...res, mode: 'live' };
      }
      default:
        throw new Error(`Unknown MCP tool '${name}'`);
    }
  }
}
