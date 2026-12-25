import {
  ClassicBsa,
  type ProjectStore,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type DocComponent,
  type DocNode,
  type EdgeAxis,
  type StageEnvironment,
} from '@astrolabe/core';
import { parseSimInventory, simulateMultiStagePlaythrough, simulatePlaythrough, type PlaythroughStep } from '@astrolabe/simulation';
import {
  applyClassicStitch,
  planClassicStitch,
  resolveAnchorRoom,
  SpatialWorld,
  validateSpatialConnectivity,
  type Arch3dMeshData,
  type SpatialBlobGetter,
} from '@astrolabe/spatial';
import { LOOT_TABLES } from './componentPatchers.ts';
import { requireEnum } from './toolValidation.ts';

export type Arch3dMeshGetter = (modelId: number) => Arch3dMeshData | null;

/**
 * Blob lookup for headless spatial queries. The project's asset hashes (project.assets entries plus the land and
 * POIM hashes a stage references) resolve through the project BlobStore, so ALND land and poimMesh colliders
 * decode exactly as in the viewport.
 */
export function projectBlobGetter(store: ProjectStore): SpatialBlobGetter {
  return (hash) => (typeof hash === 'string' && hash ? store.blobs.get(hash) : undefined);
}

/** The anchor's top-level room, or the first root room when no anchor id is given. */
function anchorRoomOrFirst(doc: AstrolabeDocument, anchorNodeId?: string): DocNode | null {
  const startId = anchorNodeId && doc.nodes[anchorNodeId] ? anchorNodeId : doc.rootOrder[0];
  return startId ? resolveAnchorRoom(doc, startId) : null;
}

export function queryFloorsTool(
  doc: AstrolabeDocument,
  args: Record<string, unknown>,
  getArch3dMesh?: Arch3dMeshGetter,
  stageEnv?: StageEnvironment | null,
  getBlob?: SpatialBlobGetter,
) {
  const spatial = SpatialWorld.fromDocument(doc, getArch3dMesh, { ground: stageEnv?.ground, getBlob });
  const x = typeof args.x === 'number' && Number.isFinite(args.x) ? args.x : undefined;
  const z = typeof args.z === 'number' && Number.isFinite(args.z) ? args.z : undefined;
  const maxY = typeof args.maxY === 'number' && Number.isFinite(args.maxY) ? args.maxY : Infinity;
  const bookmarks = spatial.computeFloorBookmarks(doc);
  const floors = x !== undefined && z !== undefined ? spatial.floorsAt(x, z, { maxY, includeShell: true }) : [];
  return { ok: true, floors, bookmarks };
}

export function testClearanceTool(
  doc: AstrolabeDocument,
  args: Record<string, unknown>,
  getArch3dMesh?: Arch3dMeshGetter,
  stageEnv?: StageEnvironment | null,
  getBlob?: SpatialBlobGetter,
) {
  const posRaw = args.pos;
  if (!Array.isArray(posRaw) || posRaw.length !== 3) {
    throw new Error('test_clearance requires pos: [x, footY, z]');
  }
  const pos: [number, number, number] = [Number(posRaw[0]), Number(posRaw[1]), Number(posRaw[2])];
  if (pos.some((n) => !Number.isFinite(n))) {
    throw new Error('pos must contain finite numbers');
  }
  const radius = typeof args.radius === 'number' && Number.isFinite(args.radius) && args.radius > 0 ? args.radius : 0.34;
  const bodyHeight = typeof args.bodyHeight === 'number' && Number.isFinite(args.bodyHeight) && args.bodyHeight > 0 ? args.bodyHeight : 1.55;
  const spatial = SpatialWorld.fromDocument(doc, getArch3dMesh, { ground: stageEnv?.ground, getBlob });
  const res = spatial.testClearance(pos[0], pos[1], pos[2], { radius, bodyHeight });
  return {
    ok: true,
    clear: !res.blocked,
    blocked: res.blocked,
    hitNodeId: res.hitNodeId ?? null,
    pos,
  };
}

export function listDoorwayPortalsTool(doc: AstrolabeDocument, getArch3dMesh?: Arch3dMeshGetter, getBlob?: SpatialBlobGetter) {
  const spatial = SpatialWorld.fromDocument(doc, getArch3dMesh, { getBlob });
  const report = validateSpatialConnectivity(doc, spatial);
  return {
    ok: report.warnings.length === 0,
    portalCount: report.portals.length,
    pairedCount: report.pairs.length,
    openPortalCount: report.openPortals.length,
    ...report,
  };
}

export function stitchClassicBlockTool(
  store: ProjectStore,
  blocksBsa: ClassicBsa | null,
  args: Record<string, unknown>,
) {
  if (!blocksBsa) {
    return {
      ok: false,
      error: 'BLOCKS_BSA_REQUIRED',
      message: 'BLOCKS.BSA must be mounted before stitching classic blocks.',
    };
  }
  const doc = store.activeDoc;
  const anchor = anchorRoomOrFirst(doc, typeof args.anchorNodeId === 'string' ? args.anchorNodeId : undefined);
  if (!anchor) {
    return { ok: false, error: 'ANCHOR_NOT_FOUND', message: 'Anchor room or block was not found.' };
  }
  const edgeRaw = typeof args.edge === 'string' ? args.edge.toUpperCase() : 'E';
  if (edgeRaw !== 'N' && edgeRaw !== 'E' && edgeRaw !== 'S' && edgeRaw !== 'W') {
    throw new Error(`Invalid stitch edge '${String(args.edge)}'; expected N, E, S, or W`);
  }
  const edge = edgeRaw as EdgeAxis;
  const plan = planClassicStitch(doc, blocksBsa, anchor.id, edge, {
    preferredBlockName: typeof args.blockName === 'string' ? args.blockName : undefined,
  });
  if (!plan.ok) return plan;

  let applied = { rootId: '', importedNodes: 0 };
  store.transact(
    `Stitch classic ${plan.blockName} (${edge})`,
    (draft) => {
      applied = applyClassicStitch(draft, plan);
    },
    { origin: 'agent' },
  );
  return {
    ok: true,
    nodeId: applied.rootId,
    blockName: plan.blockName,
    gridX: plan.gridX,
    gridZ: plan.gridZ,
    edge,
    importedNodes: applied.importedNodes,
    primNodesAdded: 0,
    revision: store.version,
  };
}

export function placeOnFloorTool(
  store: ProjectStore,
  nextId: (prefix: string) => string,
  args: Record<string, unknown>,
  getArch3dMesh?: Arch3dMeshGetter,
  stageEnv?: StageEnvironment | null,
) {
  const getBlob = projectBlobGetter(store);
  const x = Number(args.x);
  const z = Number(args.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) {
    throw new Error('place_on_floor requires finite numeric x and z');
  }
  const kindRaw = String(args.kind ?? 'encounter');
  const maxY = typeof args.maxY === 'number' && Number.isFinite(args.maxY) ? args.maxY : Infinity;
  const force = Boolean(args.force);
  const radius = typeof args.radius === 'number' && Number.isFinite(args.radius) && args.radius > 0 ? args.radius : 0.34;
  const doc = store.activeDoc;
  const spatial = SpatialWorld.fromDocument(doc, getArch3dMesh, { ground: stageEnv?.ground, getBlob });

  const floors = spatial.floorsAt(x, z, { maxY, includeShell: true });
  if (floors.length === 0) {
    return {
      ok: false,
      error: 'NO_FLOOR_AT_XZ',
      message: `No walkable floor surface found at (${x}, ${z}).`,
    };
  }

  // Prefer actual interior/walkable floors over outer roof tops or low-headroom wall tops.
  const walkableFloors = floors.length === 1
    ? floors
    : floors.filter((f, idx) => {
        const ceil = spatial.raycast([x, f.y + 0.5, z], [0, 1, 0], {
          includeShell: true,
          includeBillboards: false,
          walkMode: true,
          maxDist: 28,
        });
        if (ceil) return ceil.point[1] >= f.y + 1.8;
        // Bottom-most floor without overhead roof is valid if above surfaces were open structures.
        return idx === floors.length - 1;
      });
  const candidates = walkableFloors.length > 0 ? walkableFloors : [floors[floors.length - 1]!];

  let chosenY = candidates[0]!.y;
  const clearHit = candidates.find((f) => !spatial.testClearance(x, f.y, z, { radius }).blocked);
  if (clearHit) {
    chosenY = clearHit.y;
  } else if (!force) {
    const firstCheck = spatial.testClearance(x, candidates[0]!.y, z, { radius });
    return {
      ok: false,
      error: 'CLIPPED_PLACEMENT',
      message: `Clearance check blocked at (${x}, ${candidates[0]!.y.toFixed(2)}, ${z}) by '${firstCheck.hitNodeId ?? 'geometry'}'.`,
      hitNodeId: firstCheck.hitNodeId ?? null,
      candidateFloors: candidates,
    };
  }

  const pos: [number, number, number] = [Number(x.toFixed(2)), Number(chosenY.toFixed(2)), Number(z.toFixed(2))];
  const parentId = typeof args.parentId === 'string' && args.parentId ? args.parentId : null;
  if (parentId && !Object.hasOwn(doc.nodes, parentId)) throw new Error(`Parent node '${parentId}' not found`);
  let components: DocComponent[];
  let nodeKind: DocNode['kind'] = 'flat';
  let defaultName = 'Floor Asset';

  if (kindRaw === 'encounter') {
    nodeKind = 'encounter';
    const enemyId = typeof args.enemyId === 'number' && Number.isFinite(args.enemyId) ? Math.max(0, Math.round(args.enemyId)) : 15;
    const enemyName = typeof args.enemyName === 'string' && args.enemyName.trim() ? args.enemyName.trim() : 'Skeleton Guardian';
    defaultName = enemyName;
    components = [{
      kind: 'encounter',
      enemyId,
      enemyName,
      displayName: typeof args.displayName === 'string' && args.displayName.trim() ? args.displayName.trim() : enemyName,
      count: typeof args.count === 'number' && Number.isFinite(args.count) ? Math.max(1, Math.round(args.count)) : 1,
      levelTier: typeof args.levelTier === 'number' && Number.isFinite(args.levelTier) ? Math.max(1, Math.round(args.levelTier)) : 3,
      hp: typeof args.hp === 'number' && Number.isFinite(args.hp) ? Math.max(1, Math.round(args.hp)) : undefined,
      dropsKeyId: typeof args.dropsKeyId === 'string' ? args.dropsKeyId : undefined,
      behavior: (typeof args.behavior === 'string' ? args.behavior : 'guard') as 'guard' | 'patrol' | 'ambush' | 'boss',
    }];
  } else if (kindRaw === 'loot') {
    nodeKind = 'loot';
    const containerName = typeof args.containerName === 'string' && args.containerName.trim() ? args.containerName.trim() : 'Reliquary Chest';
    defaultName = containerName;
    components = [{
      kind: 'loot',
      containerName,
      lootTable: args.lootTable === undefined ? 'gold' : requireEnum(args.lootTable, LOOT_TABLES, 'lootTable'),
      grantsKeyId: typeof args.grantsKeyId === 'string' ? args.grantsKeyId : undefined,
      keyId: typeof args.keyId === 'string' ? args.keyId : undefined,
    }];
  } else if (kindRaw === 'light') {
    nodeKind = 'light';
    defaultName = 'Floor Brazier';
    pos[1] = Number((chosenY + 2.2).toFixed(2));
    components = [{ kind: 'light', radius: typeof args.lightRadius === 'number' ? args.lightRadius : 8.5, color: '#ffa94d', unknown1: 0, unknown2: 0 }];
  } else if (kindRaw === 'trigger') {
    nodeKind = 'trigger';
    defaultName = 'Floor Trigger';
    components = [{
      kind: 'trigger',
      shape: 'box',
      halfExtents: [1.8, 1.5, 1.8],
      radius: 1.8,
      action: { kind: 'message', message: typeof args.message === 'string' ? args.message : 'Entered floor zone.' },
    }];
  } else if (kindRaw === 'archRef') {
    nodeKind = 'block';
    const modelId = typeof args.modelId === 'number' && Number.isFinite(args.modelId) ? Math.round(args.modelId) : 45001;
    defaultName = typeof args.description === 'string' && args.description.trim() ? args.description.trim() : `Arch3D #${modelId}`;
    components = [{ kind: 'archRef', modelId, description: defaultName }];
  } else {
    nodeKind = 'flat';
    const textureArchive = typeof args.textureArchive === 'number' ? Math.round(args.textureArchive) : 210;
    const textureRecord = typeof args.textureRecord === 'number' ? Math.round(args.textureRecord) : 1;
    defaultName = `Flat ${textureArchive}:${textureRecord}`;
    components = [{ kind: 'flat', textureArchive, textureRecord }];
  }

  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : defaultName;
  const id = nextId(`floor-${kindRaw}`);
  store.addNode({
    id,
    parentId,
    name,
    kind: nodeKind,
    t: pos,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components,
  }, { origin: 'agent' });

  return { ok: true, nodeId: id, name, kind: nodeKind, pos, floorY: chosenY, revision: store.version };
}

export function simulatePlaythroughTool(
  doc: AstrolabeDocument,
  args: Record<string, unknown>,
  getArch3dMesh?: Arch3dMeshGetter,
  project?: AstrolabeProjectV4,
  activeStageEnv?: StageEnvironment | null,
  getBlob?: SpatialBlobGetter,
) {
  const spatial = SpatialWorld.fromDocument(doc, getArch3dMesh, { ground: activeStageEnv?.ground, getBlob });
  const steps = Array.isArray(args.steps) ? (args.steps as PlaythroughStep[]) : undefined;
  const initialInventory = args.initialInventory === undefined ? undefined : parseSimInventory(args.initialInventory);
  const single = simulatePlaythrough(doc, spatial, steps, { initialInventory });
  if (!steps && project && (project.stageOrder.length > 1 || args.multiStage === true)) {
    const multiStage = simulateMultiStagePlaythrough(project, { getArch3dMesh, getBlob, initialInventory });
    return {
      ...single,
      ok: multiStage.ok,
      multiStage,
    };
  }
  return single;
}
