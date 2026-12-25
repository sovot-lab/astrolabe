import {
  buildPrimMesh, createDocumentFromClassicDungeon, decodeTerrainBlob, encodeTerrainBlob, nodeGraph, sampleTerrainHeight,
  type DocNode, type FaceUvAlign, type PrimComponent, type RoadSurfaceKind, type StageRoadSpline, type StageScene, type Vec3,
} from '@astrolabe/core';
import {
  alignNodesToPlane, applyFoundationBlendSkirt, applyWorldDataInsert, bakeRoadSplineIntoTerrain, foundationFootprint, SpatialWorld, buildInsertNodesFromWorldDataJson,
  buildKitFromSelection, BUNDLED_SUBGRAPH_KITS, createDocumentFromWorldDataJson, DUNGEON_TEXTURE_PRESETS,
  findBundledKit, generateClassicDungeonTextureTable, groundSnapNodes, isDungeonTextureTable,
  mirrorNodesAcrossAxis, parseAstrolabeKitJson, stampKitIntoStore, type BatchAlignMode, type KitCategory,
} from '@astrolabe/spatial';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import { updateNodeComponent } from './componentPatchers.ts';
import { PARITY_TOOL_DEFS } from './parityToolDefs.ts';
import {
  isPlainObject, requireEnum, requireFinite, requireIdList, requireInt, requireIntIn, requireNonEmptyString, requirePair,
} from './toolValidation.ts';
export { UPDATE_NODE_COMPONENT_KINDS, type UpdatableComponentKind } from './componentPatchers.ts';
export { PARITY_TOOL_DEFS } from './parityToolDefs.ts';
const MAX_UV_MAGNITUDE = 1000;
const MAX_CLASSIC_DUNGEON_BLOCKS = 32;
interface ClearedReference {
  nodeId: string;
  componentIndex: number;
  componentKind: string;
  field: string;
  removedTargetId: string;
}

/** Strips references to removed ids from surviving nodes in place, returning what was cleared. */
function clearDanglingReferences(stage: StageScene, removed: ReadonlySet<string>): ClearedReference[] {
  const cleared: ClearedReference[] = [];
  const drop = (nodeId: string, componentIndex: number, componentKind: string, field: string, value: string | undefined): boolean => {
    if (!value || !removed.has(value)) return false;
    cleared.push({ nodeId, componentIndex, componentKind, field, removedTargetId: value });
    return true;
  };
  for (const node of Object.values(stage.nodes)) {
    node.components.forEach((c, i) => {
      switch (c.kind) {
        case 'actionLink':
          if (drop(node.id, i, c.kind, 'targetNodeId', c.targetNodeId)) delete c.targetNodeId;
          break;
        case 'trigger':
          if (drop(node.id, i, c.kind, 'action.targetNodeId', c.action.targetNodeId)) delete c.action.targetNodeId;
          break;
        case 'scenarioBeat':
          if (drop(node.id, i, c.kind, 'targetNodeId', c.targetNodeId)) delete c.targetNodeId;
          break;
        case 'encounter':
          if (drop(node.id, i, c.kind, 'patrolPathId', c.patrolPathId)) delete c.patrolPathId;
          break;
        case 'flat':
          if (c.npcProfile && drop(node.id, i, c.kind, 'npcProfile.routeNodeId', c.npcProfile.routeNodeId)) delete c.npcProfile.routeNodeId;
          break;
        case 'scriptRule':
          if (drop(node.id, i, c.kind, 'sourceNodeId', c.sourceNodeId)) delete c.sourceNodeId;
          c.actions.forEach((a, actionIndex) => {
            if (drop(node.id, i, c.kind, `actions[${actionIndex}].targetNodeId`, a.targetNodeId)) delete a.targetNodeId;
          });
          break;
        default:
          break;
      }
    });
  }
  return cleared;
}

function deleteNodes(host: AuthoringToolHost, args: Record<string, unknown>) {
  const requested = requireIdList(args.nodeIds, 'nodeIds');
  const store = host.projectStore;
  const stageId = typeof args.stageId === 'string' && args.stageId ? args.stageId : store.currentStageId;
  const stage = store.snapshot.stages[stageId];
  if (!stage) throw new Error(`Stage '${stageId}' not found`);
  const missingIds = requested.filter((id) => !Object.hasOwn(stage.nodes, id));
  const present = requested.filter((id) => Object.hasOwn(stage.nodes, id));
  if (present.length === 0) {
    return { ok: false, error: 'NODES_NOT_FOUND', message: `None of the ${requested.length} node id(s) exist in stage '${stageId}'.`, missingIds };
  }
  const roots = present.filter((id) => {
    for (let p = stage.nodes[id]!.parentId; p; p = stage.nodes[p]?.parentId ?? null) if (present.includes(p)) return false;
    return true;
  });
  let removed: string[] = [];
  let cleared: ClearedReference[] = [];
  const unlinkedNodeIds: string[] = [];
  const label = roots.length === 1 ? `Delete ${stage.nodes[roots[0]!]!.name}` : `Delete ${roots.length} nodes`;
  store.transactStage(label, (draft) => {
    removed = roots.flatMap((id) => nodeGraph.deleteSubtree(draft, id));
    const gone = new Set(removed);
    cleared = clearDanglingReferences(draft, gone);
    const groups = new Map<string, string[]>();
    for (const n of Object.values(draft.nodes)) if (n.linkGroupId) groups.set(n.linkGroupId, [...(groups.get(n.linkGroupId) ?? []), n.id]);
    for (const members of groups.values()) {
      if (members.length >= 2) continue;
      for (const id of members) {
        delete draft.nodes[id]!.linkGroupId;
        unlinkedNodeIds.push(id);
      }
    }
    if (draft.focusNodeId && gone.has(draft.focusNodeId)) draft.focusNodeId = undefined;
  }, { origin: 'agent', stageId });
  const rootSet = new Set(roots);
  return {
    ok: true,
    stageId,
    removedRootIds: roots,
    removedDescendantIds: removed.filter((id) => !rootSet.has(id)),
    removedCount: removed.length,
    missingIds,
    clearedReferences: cleared,
    unlinkedNodeIds,
    undoLabel: label,
    revision: store.version,
  };
}

function deleteStage(host: AuthoringToolHost, args: Record<string, unknown>) {
  const store = host.projectStore;
  const stageId = requireNonEmptyString(args.stageId, 'stageId');
  const project = store.snapshot;
  const stage = project.stages[stageId];
  if (!stage) return { ok: false, error: 'STAGE_NOT_FOUND', message: `Stage '${stageId}' not found.` };
  if (project.stageOrder.length <= 1) {
    return { ok: false, error: 'LAST_STAGE_PROTECTED', message: 'A project must keep at least one stage; the last remaining stage cannot be deleted.' };
  }
  if (stageId === project.entryStageId) {
    return { ok: false, error: 'ENTRY_STAGE_PROTECTED', message: `Stage '${stageId}' is the project entry stage and cannot be deleted.` };
  }
  const nodeCount = Object.keys(stage.nodes).length;
  if (nodeCount > 0 && args.confirm !== true) {
    return { ok: false, error: 'CONFIRM_REQUIRED', message: `Stage '${stageId}' holds ${nodeCount} node(s) and stage deletion cannot be undone; pass confirm: true.`, nodeCount };
  }
  const danglingPortals: Array<{ stageId: string; nodeId: string }> = [];
  const orphanedInteriors: string[] = [];
  for (const otherId of project.stageOrder) {
    if (otherId === stageId) continue;
    const other = project.stages[otherId]!;
    if (other.interior?.parentStageId === stageId) orphanedInteriors.push(otherId);
    for (const node of Object.values(other.nodes)) {
      if (node.components.some((c) => c.kind === 'portalLink' && c.targetStageId === stageId)) danglingPortals.push({ stageId: otherId, nodeId: node.id });
    }
  }
  if (!store.deleteStage(stageId, { origin: 'agent' })) return { ok: false, error: 'DELETE_FAILED', message: `Stage '${stageId}' could not be deleted.` };
  return {
    ok: true,
    deletedStageId: stageId,
    removedNodeCount: nodeCount,
    activeStageId: store.currentStageId,
    entryStageId: store.snapshot.entryStageId,
    remainingStageIds: [...store.snapshot.stageOrder],
    danglingPortals,
    orphanedInteriors,
    undoable: false,
    revision: store.version,
  };
}

interface DungeonPlacement {
  blockName: string;
  x: number;
  z: number;
  isStartingBlock: boolean;
}

function parsePlacements(args: Record<string, unknown>): DungeonPlacement[] {
  const raw: unknown[] = Array.isArray(args.blocks)
    ? args.blocks
    : Array.isArray(args.blockNames)
      ? args.blockNames.map((name, i) => ({ blockName: name, x: i, z: 0 }))
      : [];
  if (raw.length === 0 || raw.length > MAX_CLASSIC_DUNGEON_BLOCKS) {
    throw new Error(`open_classic_dungeon requires 1..${MAX_CLASSIC_DUNGEON_BLOCKS} blocks (blocks: [{ blockName, x, z }] or blockNames: [...])`);
  }
  const cells = new Set<string>();
  const out = raw.map((b, i): DungeonPlacement => {
    if (!isPlainObject(b)) throw new Error(`blocks[${i}] must be an object`);
    const blockName = requireNonEmptyString(b.blockName, `blocks[${i}].blockName`).toUpperCase();
    if (!/^[A-Z0-9_]{1,12}\.RDB$/.test(blockName)) throw new Error(`blocks[${i}].blockName '${blockName}' must be an .RDB block name`);
    const x = requireIntIn(b.x ?? 0, `blocks[${i}].x`, -64, 64);
    const z = requireIntIn(b.z ?? 0, `blocks[${i}].z`, -64, 64);
    if (cells.has(`${x},${z}`)) throw new Error(`blocks[${i}] reuses grid cell (${x}, ${z})`);
    cells.add(`${x},${z}`);
    return { blockName, x, z, isStartingBlock: b.isStartingBlock === true };
  });
  const starts = out.filter((p) => p.isStartingBlock).length;
  if (starts > 1) throw new Error('open_classic_dungeon allows exactly one isStartingBlock');
  if (starts === 0) out[0]!.isStartingBlock = true;
  return out;
}

/** Renames imported ids that already exist in another stage so node ids stay unique across the project. */
function uniqueAcrossProject(host: AuthoringToolHost, stageId: string, nodes: Record<string, DocNode>, rootOrder: string[], children: Record<string, string[]>) {
  const project = host.projectStore.snapshot;
  const taken = (id: string) => project.stageOrder.some((s) => s !== stageId && Object.hasOwn(project.stages[s]?.nodes ?? {}, id));
  if (!Object.keys(nodes).some(taken)) return { nodes, rootOrder, children };
  const map = new Map<string, string>();
  for (const id of Object.keys(nodes)) {
    let cand = `${stageId}-${id}`;
    for (let n = 2; taken(cand) || Object.hasOwn(nodes, cand); n++) cand = `${stageId}-${id}-${n}`;
    map.set(id, cand);
  }
  const re = (id: string) => map.get(id) ?? id;
  const outNodes: Record<string, DocNode> = {};
  for (const [id, n] of Object.entries(nodes)) outNodes[re(id)] = { ...n, id: re(id), parentId: n.parentId ? re(n.parentId) : null };
  const outChildren: Record<string, string[]> = {};
  for (const [id, ids] of Object.entries(children)) outChildren[re(id)] = ids.map(re);
  return { nodes: outNodes, rootOrder: rootOrder.map(re), children: outChildren };
}

function openClassicDungeon(host: AuthoringToolHost, args: Record<string, unknown>) {
  if (!host.blocksBsa) {
    return { ok: false, error: 'BLOCKS_BSA_REQUIRED', message: 'BLOCKS.BSA must be mounted before opening a classic dungeon.' };
  }
  const bsa = host.blocksBsa;
  const placements = parsePlacements(args);
  const missing = placements.filter((p) => bsa.findByName(p.blockName) === undefined).map((p) => p.blockName);
  if (missing.length > 0) {
    return { ok: false, error: 'BLOCK_NOT_FOUND', message: `Block(s) not found in BLOCKS.BSA: ${missing.join(', ')}.`, missingBlocks: missing };
  }
  const store = host.projectStore;
  const stageId = typeof args.stageId === 'string' && args.stageId ? args.stageId : store.currentStageId;
  if (!store.snapshot.stages[stageId]) throw new Error(`Stage '${stageId}' not found`);
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim().slice(0, 64) : `${placements[0]!.blockName.replace(/\.RDB$/, '')} Dungeon`;
  const doc = createDocumentFromClassicDungeon(bsa, {
    name,
    regionIndex: args.regionIndex === undefined ? 17 : requireIntIn(args.regionIndex, 'regionIndex', 0, 61),
    locationIndex: args.locationIndex === undefined ? 0 : requireInt(args.locationIndex, 'locationIndex', 0),
  }, placements);
  const graph = uniqueAcrossProject(host, stageId, doc.nodes, doc.rootOrder, doc.children);
  store.transactStage(`Open classic dungeon ${name}`, (draft) => {
    draft.nodes = graph.nodes;
    draft.rootOrder = graph.rootOrder;
    draft.children = graph.children;
    draft.blockSnapshots = doc.blockSnapshots;
    draft.metadata = { ...doc.stage };
    draft.name = name;
    draft.kind = 'dungeon';
    delete draft.qrcOverride;
    draft.focusNodeId = graph.rootOrder.find((id) => graph.nodes[id]?.components.some((c) => c.kind === 'gridCell' && c.isStartingBlock)) ?? graph.rootOrder[0];
  }, { origin: 'agent', stageId });
  if (args.switchTo !== false) store.switchStage(stageId, { origin: 'agent' });
  return {
    ok: true,
    stageId,
    name,
    blockCount: placements.length,
    blocks: placements,
    rootIds: graph.rootOrder,
    nodeCount: Object.keys(graph.nodes).length,
    revision: store.version,
  };
}

function parseFaceUv(raw: unknown, label: string): FaceUvAlign {
  if (!isPlainObject(raw)) throw new Error(`${label} must be an object with scale, offset, and/or angle`);
  const uv: FaceUvAlign = {};
  if (raw.scale !== undefined) uv.scale = requirePair(raw.scale, `${label}.scale`, { nonZero: true, maxAbs: MAX_UV_MAGNITUDE });
  if (raw.offset !== undefined) uv.offset = requirePair(raw.offset, `${label}.offset`, { maxAbs: MAX_UV_MAGNITUDE });
  if (raw.angle !== undefined) {
    const a = requireFinite(raw.angle, `${label}.angle`);
    uv.angle = ((a % 360) + 360) % 360;
  }
  return uv;
}

function setPrimFaceUvs(host: AuthoringToolHost, args: Record<string, unknown>) {
  const nodeId = String(args.nodeId ?? '');
  const node = host.getNode(nodeId);
  const primIndex = node.components.findIndex((c) => c.kind === 'prim');
  if (primIndex < 0) throw new Error(`Node '${nodeId}' does not have a prim component`);
  const prim = node.components[primIndex] as PrimComponent;
  const faceCount = buildPrimMesh(prim).faces.length;
  const rawFaces = args.faceIndices !== undefined ? args.faceIndices : [args.faceIndex];
  if (!Array.isArray(rawFaces) || rawFaces.length === 0) throw new Error('set_prim_face_uvs requires faceIndex or a non-empty faceIndices array');
  const faces = [...new Set(rawFaces.map((f, i) => requireIntIn(f, `faceIndices[${i}]`, 0, Math.max(0, faceCount - 1))))];
  const clear = args.clear === true;
  const uv = clear || args.uv === undefined ? undefined : parseFaceUv(args.uv, 'uv');
  const hasTexture = args.textureArchive !== undefined || args.textureRecord !== undefined;
  if (!clear && !uv && !hasTexture) throw new Error('set_prim_face_uvs requires uv, textureArchive/textureRecord, or clear: true');
  let texture: [number, number] | undefined;
  if (hasTexture) {
    texture = [
      requireIntIn(args.textureArchive ?? prim.textureArchive, 'textureArchive', 0, 510),
      requireIntIn(args.textureRecord ?? prim.textureRecord, 'textureRecord', 0, 255),
    ];
  }
  const faceUvs: Record<number, FaceUvAlign> = { ...(prim.faceUvs ?? {}) };
  const faceTextures: Record<number, [number, number]> = { ...(prim.faceTextures ?? {}) };
  for (const f of faces) {
    if (clear) {
      delete faceUvs[f];
      if (!hasTexture) delete faceTextures[f];
    } else if (uv) {
      faceUvs[f] = { ...(faceUvs[f] ?? {}), ...uv };
    }
    if (texture) faceTextures[f] = texture;
  }
  const next: PrimComponent = {
    ...prim,
    faceUvs: Object.keys(faceUvs).length > 0 ? faceUvs : undefined,
    faceTextures: Object.keys(faceTextures).length > 0 ? faceTextures : undefined,
  };
  host.projectStore.updateNode(
    nodeId,
    { components: node.components.map((c, i) => (i === primIndex ? next : c)) },
    `Set face UVs on ${node.name}`,
    { origin: 'agent' },
  );
  return {
    ok: true,
    nodeId,
    faceIndices: faces,
    faceCount,
    faceUvs: Object.fromEntries(faces.map((f) => [f, next.faceUvs?.[f] ?? null])),
    faceTextures: Object.fromEntries(faces.map((f) => [f, next.faceTextures?.[f] ?? null])),
    revision: host.projectStore.version,
  };
}
export const PARITY_TOOL_NAMES: ReadonlySet<string> = new Set([...PARITY_TOOL_DEFS.map((t) => t.name), 'update_node_component']);

function runImportWorldDataJson(host: AuthoringToolHost, args: Record<string, unknown>) {
  const rawArg = args.json;
  const parsed = typeof rawArg === 'string' ? (JSON.parse(rawArg.replace(/^\uFEFF/, '')) as unknown) : rawArg;
  const filename = typeof args.filename === 'string' && args.filename.trim() ? args.filename.trim() : 'import.json';
  const mode = args.mode === undefined ? 'insert' : requireEnum<'new' | 'insert'>(args.mode, new Set(['new', 'insert']), 'mode');
  const gridX = typeof args.gridX === 'number' && Number.isFinite(args.gridX) ? Math.round(args.gridX) : undefined;
  const gridZ = typeof args.gridZ === 'number' && Number.isFinite(args.gridZ) ? Math.round(args.gridZ) : undefined;
  if (mode === 'new') {
    const built = createDocumentFromWorldDataJson(parsed, filename);
    host.projectStore.blobs.clear();
    if (built.kind === 'rmb') host.projectStore.blobs.putSyncHash(built.asset.hash, built.asset.bytes);
    host.projectStore.replaceProject(built.kind === 'rmb' ? built.project : built.doc, `Import ${built.blockName}`, { origin: 'agent' });
    return {
      ok: true,
      mode: 'new',
      kind: built.kind,
      blockName: built.blockName,
      rootNodeId: built.doc.rootOrder[0] ?? null,
      nodeCount: Object.keys(built.doc.nodes).length,
      revision: host.projectStore.version,
    };
  }
  const inserted = buildInsertNodesFromWorldDataJson(parsed, filename, host.projectStore.activeDoc, { gridX, gridZ, skybox: host.projectStore.currentStage.environment.atmosphere.skybox });
  if (inserted.kind === 'rmb') host.projectStore.blobs.putSyncHash(inserted.asset.hash, inserted.asset.bytes);
  host.projectStore.transact(`Insert ${inserted.blockName}`, (doc) => applyWorldDataInsert(doc, inserted), { origin: 'agent' });
  return {
    ok: true,
    mode: 'insert',
    kind: inserted.kind,
    blockName: inserted.blockName,
    rootNodeId: inserted.rootNode.id,
    childCount: inserted.children.length,
    revision: host.projectStore.version,
  };
}

function runSetDungeonTextureTable(host: AuthoringToolHost, args: Record<string, unknown>) {
  let table: number[] | null = null;
  if (Array.isArray(args.textureTable)) {
    if (!isDungeonTextureTable(args.textureTable)) {
      throw new Error('Invalid textureTable: expected 6 integer archive IDs in [0, 511].');
    }
    table = [...args.textureTable];
  } else if (typeof args.preset === 'string') {
    const found = DUNGEON_TEXTURE_PRESETS.find((p) => p.id === args.preset);
    if (!found) {
      throw new Error(`Unknown textureTable preset '${args.preset}'.`);
    }
    table = [...found.table];
  } else if (typeof args.locationSeed === 'number' && Number.isFinite(args.locationSeed)) {
    table = generateClassicDungeonTextureTable(Math.round(args.locationSeed), host.projectStore.activeDoc.stage.worldClimate);
  } else {
    throw new Error('Provide one of preset, locationSeed, or textureTable.');
  }
  host.projectStore.updateStageMetadata({ textureTable: table }, { origin: 'agent' });
  return { ok: true, textureTable: table, revision: host.projectStore.version };
}

function runListKits(host: AuthoringToolHost, args: Record<string, unknown>) {
  const category = typeof args.category === 'string' && args.category.trim() ? args.category.trim() : null;
  const rows: Array<{
    id: string;
    name: string;
    category: KitCategory;
    description: string;
    nodeCount: number;
    source: 'bundled' | 'saved';
  }> = [];
  for (const kit of BUNDLED_SUBGRAPH_KITS) {
    if (category && kit.category !== category) continue;
    rows.push({
      id: kit.id,
      name: kit.name,
      category: kit.category,
      description: kit.description,
      nodeCount: kit.nodeCount,
      source: 'bundled',
    });
  }
  if (host.savedKits) {
    for (const kit of host.savedKits.values()) {
      if (category && kit.category !== category) continue;
      rows.push({
        id: kit.id,
        name: kit.name,
        category: kit.category,
        description: kit.description,
        nodeCount: kit.nodeCount,
        source: 'saved',
      });
    }
  }
  return { ok: true, count: rows.length, kits: rows };
}

function runSaveKit(host: AuthoringToolHost, args: Record<string, unknown>) {
  if (!Array.isArray(args.nodeIds) || !args.nodeIds.every((id) => typeof id === 'string' && id.trim().length > 0)) {
    throw new Error('nodeIds must be a non-empty array of node ID strings.');
  }
  const name = requireNonEmptyString(args.name, 'name');
  const category = args.category !== undefined
    ? requireEnum<KitCategory>(args.category, new Set(['Mechanism', 'Encounter', 'Trap', 'Portal', 'Custom']), 'category')
    : undefined;
  const kit = buildKitFromSelection(host.projectStore.activeDoc, args.nodeIds as string[], {
    id: typeof args.id === 'string' ? args.id : undefined,
    name,
    category,
    description: typeof args.description === 'string' ? args.description : undefined,
  }, host.projectStore.blobs);
  host.savedKits?.set(kit.id, kit);
  return { ok: true, kit };
}

function runStampKit(host: AuthoringToolHost, args: Record<string, unknown>) {
  const position: Vec3 = args.position !== undefined ? host.requireVec3(args.position, 'position') : [0, 0, 0];
  const parentId = args.parentId === undefined ? null : args.parentId === null ? null : requireNonEmptyString(args.parentId, 'parentId');
  let resolved;
  if (args.kit !== undefined) {
    resolved = parseAstrolabeKitJson(args.kit);
  } else if (typeof args.kitId === 'string' && args.kitId.trim()) {
    const id = args.kitId.trim();
    resolved = host.savedKits?.get(id) ?? findBundledKit(id);
    if (!resolved) throw new Error(`Kit '${id}' not found.`);
  } else {
    throw new Error('Provide either kitId or inline kit payload.');
  }
  const stamped = stampKitIntoStore(host.projectStore, resolved, position, { parentId, origin: 'agent' });
  return {
    ok: true,
    kitId: resolved.id,
    rootIds: stamped.rootIds,
    allNodeIds: stamped.allNodeIds,
    count: stamped.allNodeIds.length,
    revision: host.projectStore.version,
  };
}

async function runAddRoadSpline(host: AuthoringToolHost, args: Record<string, unknown>) {
  if (!Array.isArray(args.points) || args.points.length < 2) {
    throw new Error('points must contain at least 2 [x, y, z] positions.');
  }
  const points = args.points.map((p, i) => host.requireVec3(p, `points[${i}]`));
  const surface = args.surface !== undefined
    ? requireEnum<RoadSurfaceKind>(args.surface, new Set(['road', 'track', 'stone']), 'surface')
    : 'road';
  const widthM = args.widthM !== undefined ? requireFinite(args.widthM, 'widthM', 0.5, false) : 4.0;
  const blendWidthM = args.blendWidthM !== undefined ? requireFinite(args.blendWidthM, 'blendWidthM', 0.25, false) : 3.0;
  const curRoads = host.projectStore.currentStage.environment.roads ?? [];
  const id = typeof args.id === 'string' && args.id.trim() ? args.id.trim() : host.nextId('road');
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Road ${curRoads.length + 1}`;
  const road: StageRoadSpline = { id, name, surface, widthM, blendWidthM, points };

  let bakedCells = 0;
  const ground = host.projectStore.currentStage.environment.ground;
  let nextGround = ground;
  if (args.bakeToLand === true) {
    if (ground.mode !== 'land') throw new Error('bakeToLand requires ALND land ground mode.');
    const raw = host.projectStore.blobs.get(ground.terrainBlobHash);
    if (!raw) throw new Error('Terrain blob not found for bakeToLand.');
    const baked = bakeRoadSplineIntoTerrain(decodeTerrainBlob(raw), ground.config.origin, road);
    bakedCells = baked.modifiedCells;
    const hash = await host.projectStore.blobs.put(encodeTerrainBlob(baked.data));
    nextGround = { mode: 'land', config: { ...ground.config }, terrainBlobHash: hash };
  }

  host.projectStore.transactStage(`Add road spline '${name}'`, (draft) => {
    const existing = [...(draft.environment.roads ?? [])];
    const idx = existing.findIndex((r) => r.id === id);
    if (idx >= 0) existing[idx] = road;
    else existing.push(road);
    draft.environment.roads = existing;
    if (args.bakeToLand === true) draft.environment.ground = nextGround;
  }, { origin: 'agent' });

  return { ok: true, road, bakedCells, revision: host.projectStore.version };
}

async function runBlendFoundationSkirt(host: AuthoringToolHost, args: Record<string, unknown>) {
  const ground = host.projectStore.currentStage.environment.ground;
  if (ground.mode !== 'land') throw new Error('blend_foundation_skirt requires ALND land ground mode.');
  const raw = host.projectStore.blobs.get(ground.terrainBlobHash);
  if (!raw) throw new Error('Terrain blob not found.');
  const skirtWidthM = args.skirtWidthM !== undefined ? requireFinite(args.skirtWidthM, 'skirtWidthM', 0.25, false) : 5.0;

  let footprint: { minX: number; maxX: number; minZ: number; maxZ: number; targetY: number };
  if (isPlainObject(args.bounds)) {
    footprint = {
      minX: requireFinite(args.bounds.minX, 'bounds.minX'),
      maxX: requireFinite(args.bounds.maxX, 'bounds.maxX'),
      minZ: requireFinite(args.bounds.minZ, 'bounds.minZ'),
      maxZ: requireFinite(args.bounds.maxZ, 'bounds.maxZ'),
      targetY: requireFinite(args.bounds.targetY, 'bounds.targetY'),
    };
  } else if (typeof args.nodeId === 'string' && args.nodeId.trim()) {
    const node = host.getNode(args.nodeId.trim());
    const world = SpatialWorld.fromDocument(host.projectStore.activeDoc, host.getArch3dMesh, { getBlob: (h) => host.projectStore.blobs.get(h) });
    footprint = foundationFootprint(node, world);
  } else {
    throw new Error('Provide either nodeId or bounds.');
  }

  const res = applyFoundationBlendSkirt(decodeTerrainBlob(raw), ground.config.origin, footprint, skirtWidthM);
  const hash = await host.projectStore.blobs.put(encodeTerrainBlob(res.data));
  host.projectStore.transactStage('Blend foundation skirt', (draft) => {
    draft.environment.ground = { mode: 'land', config: { ...ground.config }, terrainBlobHash: hash };
  }, { origin: 'agent' });
  return { ok: true, footprint, skirtWidthM, modifiedCells: res.modifiedCells, revision: host.projectStore.version };
}

const BATCH_LAYOUT_OPS = new Set([
  'align_floor', 'align_min_x', 'align_max_x', 'align_min_z', 'align_max_z', 'ground_snap', 'mirror_x', 'mirror_z',
]);

function runBatchLayoutNodes(host: AuthoringToolHost, args: Record<string, unknown>) {
  const nodeIds = requireIdList(args.nodeIds, 'nodeIds');
  const op = requireEnum<string>(args.operation, BATCH_LAYOUT_OPS, 'operation');
  const nodes = nodeIds.map((id) => host.getNode(id));
  const floorY = args.floorY !== undefined ? requireFinite(args.floorY, 'floorY') : undefined;

  if (op === 'mirror_x' || op === 'mirror_z') {
    const axis = op === 'mirror_x' ? 'x' : 'z';
    const mirrored = mirrorNodesAcrossAxis(nodes, axis);
    const updated = host.projectStore.batchUpdateNodes(nodeIds, (n) => {
      const m = mirrored[n.id];
      return m ? { ...n, t: m.t, r: m.r, q: m.q, components: m.components ?? n.components } : n;
    }, `Batch ${op}`, { origin: 'agent' });
    const notMirrored = Object.keys(mirrored).filter((id) => mirrored[id]!.rotatedOnly);
    return {
      ok: true,
      operation: op,
      updatedCount: updated,
      nodeIds: Object.keys(mirrored),
      ...(notMirrored.length > 0
        ? { notMirrored, warning: 'These nodes were moved and turned, but their shapes could not be mirrored. Check them by hand.' }
        : {}),
      revision: host.projectStore.version,
    };
  }

  const world = SpatialWorld.fromDocument(host.projectStore.activeDoc, host.getArch3dMesh, { getBlob: (h) => host.projectStore.blobs.get(h) });
  const boundsOf = (id: string) => world.nodeBounds(id);

  if (op === 'ground_snap') {
    const ground = host.projectStore.currentStage.environment.ground;
    let cachedLand: ReturnType<typeof decodeTerrainBlob> | null = null;
    if (ground.mode === 'land') {
      const raw = host.projectStore.blobs.get(ground.terrainBlobHash);
      if (raw) cachedLand = decodeTerrainBlob(raw);
    }
    const nextPos = groundSnapNodes(nodes, (x, z) => {
      if (ground.mode === 'land' && cachedLand) return sampleTerrainHeight(cachedLand, x, z, ground.config.origin);
      if (ground.mode === 'groundSnap') return ground.padY;
      return floorY ?? (ground.mode === 'grid' ? ground.y : undefined) ?? 0;
    }, boundsOf);
    const updated = host.projectStore.batchUpdateNodes(nodeIds, (n) => (nextPos[n.id] ? { ...n, t: nextPos[n.id]! } : n), 'Batch ground_snap', { origin: 'agent' });
    return { ok: true, operation: op, updatedCount: updated, positions: nextPos, revision: host.projectStore.version };
  }

  const modeMap: Record<string, BatchAlignMode> = {
    align_floor: 'floor',
    align_min_x: 'minX',
    align_max_x: 'maxX',
    align_min_z: 'minZ',
    align_max_z: 'maxZ',
  };
  const nextPos = alignNodesToPlane(nodes, modeMap[op]!, { floorY, boundsOf });
  const updated = host.projectStore.batchUpdateNodes(nodeIds, (n) => (nextPos[n.id] ? { ...n, t: nextPos[n.id]! } : n), `Batch ${op}`, { origin: 'agent' });
  return { ok: true, operation: op, updatedCount: updated, positions: nextPos, revision: host.projectStore.version };
}

/** Executes the parity tools and the full-kind update_node_component. */
export async function runParityTool(host: AuthoringToolHost, name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'update_node_component':
      return updateNodeComponent(host, args);
    case 'import_worlddata_json':
      return runImportWorldDataJson(host, args);
    case 'set_dungeon_texture_table':
      return runSetDungeonTextureTable(host, args);
    case 'list_kits':
      return runListKits(host, args);
    case 'save_kit':
      return runSaveKit(host, args);
    case 'stamp_kit':
      return runStampKit(host, args);
    case 'add_road_spline':
      return runAddRoadSpline(host, args);
    case 'blend_foundation_skirt':
      return runBlendFoundationSkirt(host, args);
    case 'batch_layout_nodes':
      return runBatchLayoutNodes(host, args);
    case 'delete_nodes':
      return deleteNodes(host, args);
    case 'delete_stage':
      return deleteStage(host, args);
    case 'open_classic_dungeon':
      return openClassicDungeon(host, args);
    case 'set_prim_face_uvs':
      return setPrimFaceUvs(host, args);
    default:
      throw new Error(`Unknown parity tool '${name}'`);
  }
}
