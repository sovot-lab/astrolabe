import {
  ClassicBsa,
  degToFileRot,
  STAGE_SKYBOX_PRESETS,
  STAGE_WEATHER_KINDS,
  type ProjectStore,
  type AuthoringStageKind,
  type DocNode,
  type PortalLinkComponent,
  type SpawnComponent,
  type StageEnvironment,
  type StageScene,
  type Vec3,
} from '@astrolabe/core';
import {
  appendClassicRmbBlockToStage,
  createStageFromClassicRmbBlock,
  createStageFromClassicRmbInterior,
  rmbSourceFromAsset,
  makeRmbBuildingExitTag,
  rmbHasInterior,
  type Arch3dMeshData,
} from '@astrolabe/spatial';
import { parseConditionalLines, requireEnum, requireFinite, requireInt } from './toolValidation.ts';

export interface StageToolHost {
  readonly projectStore: ProjectStore;
  blocksBsa: ClassicBsa | null;
  getArch3dMesh?: (modelId: number) => Arch3dMeshData | null;
  nextId(prefix: string): string;
  requireVec3(raw: unknown, label: string, positive?: boolean): Vec3;
}

const VALID_STAGE_KINDS = new Set<AuthoringStageKind>([
  'dungeon',
  'outdoor_parcel',
  'pocket_skybox',
  'interior_shell',
  'classic_exterior',
  'classic_rmb_interior',
]);

const VALID_SKYBOXES: ReadonlySet<StageEnvironment['atmosphere']['skybox']> = new Set(STAGE_SKYBOX_PRESETS);
const VALID_WEATHERS: ReadonlySet<StageEnvironment['atmosphere']['weather']> = new Set(STAGE_WEATHER_KINDS);

const VALID_PORTAL_KINDS = new Set<PortalLinkComponent['portalKind']>([
  'dungeon_door',
  'building_door',
  'gate',
  'ladder',
  'teleporter',
]);

function stageSummary(st: StageScene) {
  return {
    id: st.id,
    name: st.name,
    kind: st.kind,
    nodeCount: Object.keys(st.nodes).length,
    rootCount: st.rootOrder.length,
    skybox: st.environment.atmosphere.skybox,
    weather: st.environment.atmosphere.weather,
    timeOfDayHours: st.environment.atmosphere.timeOfDayHours,
    groundMode: st.environment.ground.mode,
    interior: st.interior ?? null,
  };
}

function addNodeToStage(projectStore: ProjectStore, stageId: string, node: DocNode, label: string): void {
  projectStore.transactStage(label, (draft) => {
    draft.nodes[node.id] = node;
    if (node.parentId === null) {
      draft.rootOrder.push(node.id);
    } else {
      (draft.children[node.parentId] ??= []).push(node.id);
    }
    draft.children[node.id] ??= [];
  }, { stageId, origin: 'agent' });
}

export function listStagesTool(host: StageToolHost) {
  const snap = host.projectStore.snapshot;
  return {
    ok: true,
    entryStageId: snap.entryStageId,
    activeStageId: host.projectStore.currentStageId,
    stages: snap.stageOrder
      .map((id) => snap.stages[id])
      .filter((s): s is StageScene => Boolean(s))
      .map(stageSummary),
  };
}

export function createStageTool(host: StageToolHost, args: Record<string, unknown>) {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Stage ${host.projectStore.snapshot.stageOrder.length + 1}`;
  const rawKind = String(args.kind ?? 'outdoor_parcel') as AuthoringStageKind;
  if (!VALID_STAGE_KINDS.has(rawKind)) {
    throw new Error(`Invalid stage kind '${String(args.kind)}'`);
  }
  const skybox = args.skybox === undefined ? undefined : requireEnum<StageEnvironment['atmosphere']['skybox']>(args.skybox, VALID_SKYBOXES, 'skybox');
  const weather = args.weather === undefined ? undefined : requireEnum<StageEnvironment['atmosphere']['weather']>(args.weather, VALID_WEATHERS, 'weather');
  const stage = host.projectStore.createStage({
    id: typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined,
    name,
    kind: rawKind,
    switchTo: args.switchTo !== false,
  }, { origin: 'agent' });
  host.projectStore.transactStage(`Initialize stage ${name}`, (draft) => {
    if (skybox) draft.environment.atmosphere.skybox = skybox;
    if (weather) draft.environment.atmosphere.weather = weather;
    if (typeof args.timeOfDayHours === 'number' && Number.isFinite(args.timeOfDayHours)) {
      draft.environment.atmosphere.timeOfDayHours = Math.max(0, Math.min(24, args.timeOfDayHours));
    }
    if (args.includeSpawn !== false) {
      const spId = host.projectStore.allocId(`${stage.id}-spawn`);
      draft.nodes[spId] = {
        id: spId,
        parentId: null,
        name: 'Stage Entry Spawn',
        kind: 'spawn',
        t: [0, 0, rawKind === 'dungeon' || rawKind === 'interior_shell' ? 0 : 4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
      };
      draft.rootOrder.push(spId);
      draft.focusNodeId = spId;
    }
  }, { stageId: stage.id, origin: 'agent' });
  return {
    ok: true,
    stage: stageSummary(host.projectStore.snapshot.stages[stage.id]!),
    activeStageId: host.projectStore.currentStageId,
    revision: host.projectStore.version,
  };
}

export function switchStageTool(host: StageToolHost, args: Record<string, unknown>) {
  const stageId = String(args.stageId ?? '');
  if (!stageId || !host.projectStore.switchStage(stageId, { origin: 'agent' })) {
    throw new Error(`Stage '${stageId}' not found`);
  }
  const cur = host.projectStore.currentStage;
  return {
    ok: true,
    activeStageId: cur.id,
    stage: stageSummary(cur),
    revision: host.projectStore.version,
  };
}

export function setStageEnvironmentTool(host: StageToolHost, args: Record<string, unknown>) {
  const stageId = typeof args.stageId === 'string' && args.stageId.trim() ? args.stageId.trim() : host.projectStore.currentStageId;
  if (!Object.hasOwn(host.projectStore.snapshot.stages, stageId)) {
    throw new Error(`Stage '${stageId}' not found`);
  }
  host.projectStore.transactStage('Set stage environment', (draft) => {
    const atmo = draft.environment.atmosphere;
    if (args.skybox !== undefined) {
      const s = String(args.skybox) as StageEnvironment['atmosphere']['skybox'];
      if (!VALID_SKYBOXES.has(s)) throw new Error(`Invalid skybox preset '${s}'`);
      atmo.skybox = s;
    }
    if (args.weather !== undefined) {
      const w = String(args.weather) as StageEnvironment['atmosphere']['weather'];
      if (!VALID_WEATHERS.has(w)) throw new Error(`Invalid weather '${w}'`);
      atmo.weather = w;
    }
    if (args.timeOfDayHours !== undefined) {
      atmo.timeOfDayHours = args.timeOfDayHours === null ? null : Math.max(0, Math.min(24, requireFinite(args.timeOfDayHours, 'timeOfDayHours')));
    }
    if (args.groundMode !== undefined) {
      const gm = String(args.groundMode);
      if (gm === 'groundSnap') {
        draft.environment.ground = {
          mode: 'groundSnap',
          padHalfExtentM: typeof args.padHalfExtentM === 'number' ? Math.max(8, args.padHalfExtentM) : 64,
          padY: typeof args.padY === 'number' ? args.padY : 0,
          snapObjects: true,
        };
      } else if (gm === 'rmbTiles') {
        draft.environment.ground = { mode: 'rmbTiles', blockWidth: 1, blockHeight: 1 };
      } else if (gm === 'grid') {
        draft.environment.ground = { mode: 'grid', y: 0 };
      } else {
        throw new Error(`Invalid groundMode '${gm}'`);
      }
    } else if (draft.environment.ground.mode === 'groundSnap') {
      if (typeof args.padHalfExtentM === 'number') draft.environment.ground.padHalfExtentM = Math.max(8, args.padHalfExtentM);
      if (typeof args.padY === 'number') draft.environment.ground.padY = args.padY;
    }
  }, { stageId, origin: 'agent' });
  return {
    ok: true,
    stage: stageSummary(host.projectStore.snapshot.stages[stageId]!),
    revision: host.projectStore.version,
  };
}

export function listClassicRmbBlocksTool(host: StageToolHost, args: Record<string, unknown>) {
  if (!host.blocksBsa) {
    return { ok: false, error: 'BLOCKS_BSA_REQUIRED', message: 'BLOCKS.BSA must be mounted to list .RMB blocks.', blocks: [] };
  }
  const q = typeof args.filter === 'string' ? args.filter.trim().toUpperCase() : '';
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(200, Math.round(args.limit))) : 50;
  const all = host.blocksBsa.entries
    .map((e, index) => ({ index, name: e.name, size: e.size }))
    .filter((e) => e.name.toUpperCase().endsWith('.RMB') && (!q || e.name.toUpperCase().includes(q)));
  return {
    ok: true,
    totalCount: all.length,
    blocks: all.slice(0, limit),
  };
}

export function loadClassicRmbBlockTool(host: StageToolHost, args: Record<string, unknown>) {
  if (!host.blocksBsa) {
    return { ok: false, error: 'BLOCKS_BSA_REQUIRED', message: 'BLOCKS.BSA must be mounted to load .RMB blocks.' };
  }
  const blockName = String(args.blockName ?? '').trim().toUpperCase();
  if (!blockName) throw new Error('load_classic_rmb_block requires blockName');
  const gridX = typeof args.gridX === 'number' && Number.isFinite(args.gridX) ? Math.trunc(args.gridX) : 0;
  const gridZ = typeof args.gridZ === 'number' && Number.isFinite(args.gridZ) ? Math.trunc(args.gridZ) : 0;
  const skybox = typeof args.skybox === 'string' && VALID_SKYBOXES.has(args.skybox as StageEnvironment['atmosphere']['skybox'])
    ? (args.skybox as StageEnvironment['atmosphere']['skybox'])
    : undefined;

  if (args.appendToCurrentStage === true) {
    const cur = host.projectStore.currentStage;
    let blockNodeId = '';
    host.projectStore.transactStage(`Append ${blockName} at (${gridX}, ${gridZ})`, (draft) => {
      draft.kind = 'classic_exterior';
      if (draft.environment.ground.mode !== 'rmbTiles') {
        draft.environment.ground = { mode: 'rmbTiles', blockWidth: 1, blockHeight: 1 };
      }
      if (draft.environment.atmosphere.skybox === 'dungeon_dark') {
        draft.environment.atmosphere.skybox = skybox ?? 'temperate';
        draft.environment.atmosphere.timeOfDayHours = 12;
      }
      blockNodeId = appendClassicRmbBlockToStage(draft, host.blocksBsa!, blockName, gridX, gridZ, (p) => host.projectStore.allocId(p));
    }, { origin: 'agent' });
    return {
      ok: true,
      stageId: cur.id,
      blockNodeId,
      blockName,
      gridX,
      gridZ,
      revision: host.projectStore.version,
    };
  }

  const built = createStageFromClassicRmbBlock(host.blocksBsa, blockName, {
    stageId: typeof args.stageId === 'string' && args.stageId.trim() ? args.stageId.trim() : undefined,
    stageName: typeof args.stageName === 'string' && args.stageName.trim() ? args.stageName.trim() : blockName,
    gridX,
    gridZ,
    skybox,
  });

  if (args.replaceProject === true) {
    const proj = host.projectStore.snapshot;
    host.projectStore.blobs.clear();
    host.projectStore.replaceProject({
      ...proj,
      id: `rmb-${blockName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      title: built.name,
      entryStageId: built.id,
      stageOrder: [built.id],
      stages: { [built.id]: built },
      assets: {},
    }, `Load RMB ${blockName}`, { origin: 'agent', assetMode: 'arena2' });
  } else {
    const created = host.projectStore.createStage({
      id: built.id,
      name: built.name,
      kind: built.kind,
      environment: built.environment,
      switchTo: true,
    }, { origin: 'agent' });
    host.projectStore.transactStage(`Import RMB ${blockName}`, (draft) => {
      draft.metadata = built.metadata;
      draft.nodes = built.nodes;
      draft.rootOrder = built.rootOrder;
      draft.children = built.children;
      draft.focusNodeId = built.focusNodeId;
    }, { stageId: created.id, origin: 'agent' });
  }
  const st = host.projectStore.currentStage;
  const buildings = Object.values(st.nodes)
    .filter((n) => typeof n.meta?.buildingIndex === 'number')
    .map((n) => ({
      nodeId: n.id,
      buildingIndex: Number(n.meta!.buildingIndex),
      hasClassicInterior: Boolean(n.meta!.hasClassicInterior),
      name: n.name,
      t: n.t,
    }));
  return {
    ok: true,
    stageId: st.id,
    blockName,
    nodeCount: Object.keys(st.nodes).length,
    buildingCount: buildings.length,
    populatedInteriors: buildings.filter((b) => b.hasClassicInterior).length,
    emptyInteriors: buildings.filter((b) => !b.hasClassicInterior).length,
    buildings,
    revision: host.projectStore.version,
  };
}

/**
 * The interior already made for this building: the one its own door leads to, else one that no other
 * copy of the building has a door to.
 */
function findInterior(
  parent: StageScene,
  building: DocNode | undefined,
  stages: StageScene[],
  matches: (s: StageScene) => boolean,
  sameBuilding: (n: DocNode) => boolean,
): StageScene | undefined {
  const doors = Object.values(parent.nodes).flatMap((n) =>
    n.components.flatMap((c) => (c.kind === 'portalLink' ? [{ under: n.parentId, to: c.targetStageId }] : [])),
  );
  const candidates = stages.filter(matches);
  const own = candidates.find((s) => doors.some((d) => d.under === building?.id && d.to === s.id));
  const elsewhere = (s: StageScene) =>
    doors.some((d) => d.to === s.id && d.under !== null && d.under !== building?.id && parent.nodes[d.under] && sameBuilding(parent.nodes[d.under]!));
  return own ?? candidates.find((s) => !elsewhere(s));
}

function interiorResult(host: StageToolHost, stageId: string) {
  const stage = host.projectStore.snapshot.stages[stageId]!;
  const all = Object.values(stage.nodes);
  return {
    ok: true,
    stageId: stage.id,
    stageKind: stage.kind,
    hasClassicInterior: Boolean(stage.interior?.hasClassicInterior),
    nodeCount: all.length,
    peopleCount: all.filter((n) => n.components.some((c) => c.kind === 'flat' && c.npcProfile)).length,
    portalCount: all.filter((n) => n.components.some((c) => c.kind === 'portalLink')).length,
    revision: host.projectStore.version,
  };
}

export function openBuildingInteriorTool(host: StageToolHost, args: Record<string, unknown>) {
  const buildingNodeId = typeof args.buildingNodeId === 'string' ? args.buildingNodeId.trim() : '';
  const parentStageId = typeof args.parentStageId === 'string' && args.parentStageId.trim()
    ? args.parentStageId.trim()
    : host.projectStore.currentStageId;
  const named = buildingNodeId ? host.projectStore.snapshot.stages[parentStageId]?.nodes[buildingNodeId] : undefined;
  if (buildingNodeId && typeof named?.meta?.buildingIndex !== 'number') throw new Error(`Building node '${buildingNodeId}' not found in stage '${parentStageId}'`);
  const buildingIndex = Number(named?.meta?.buildingIndex ?? args.buildingIndex);
  if (!Number.isInteger(buildingIndex) || buildingIndex < 0) {
    throw new Error('open_building_interior requires non-negative integer buildingIndex');
  }
  const parentStage = host.projectStore.snapshot.stages[parentStageId];
  if (!parentStage) throw new Error(`Parent stage '${parentStageId}' not found`);

  let blockName = String(named?.meta?.rmbBlockName ?? (typeof args.blockName === 'string' ? args.blockName.trim().toUpperCase() : ''));
  if (!blockName) {
    const refNode = Object.values(parentStage.nodes).find((n) => n.components.some((c) => c.kind === 'rmbBlockRef'));
    const ref = refNode?.components.find((c) => c.kind === 'rmbBlockRef');
    blockName = ref && ref.kind === 'rmbBlockRef' ? ref.blockName : '';
  }
  if (!blockName) {
    throw new Error('Could not resolve blockName for parent stage; pass blockName explicitly.');
  }

  const snap = host.projectStore.snapshot;
  const allParentNodes = Object.values(parentStage.nodes);
  const sameBuilding = (n: DocNode) => n.meta?.rmbBlockName === blockName && n.meta?.buildingIndex === buildingIndex;
  const bNode = named ?? allParentNodes.find(sameBuilding) ?? allParentNodes.find((n) => n.meta?.buildingIndex === buildingIndex);
  const existing = findInterior(parentStage, bNode, snap.stageOrder.map((id) => snap.stages[id]!), (s) =>
    s.interior?.parentStageId === parentStageId && s.interior.rmbBlockName === blockName && s.interior.buildingIndex === buildingIndex,
    sameBuilding,
  );
  if (existing) {
    if (args.switchTo !== false) host.projectStore.switchStage(existing.id, { origin: 'agent' });
    return interiorResult(host, existing.id);
  }

  const refs = allParentNodes.flatMap((n) => n.components.filter((c) => c.kind === 'rmbBlockRef'));
  const storedKey = bNode?.meta?.rmbSnapshotKey ?? refs.find((c) => c.blockName === blockName)?.snapshotKey;
  const source = typeof storedKey === 'string' ? rmbSourceFromAsset(storedKey, (hash) => host.projectStore.blobs.get(hash)) : host.blocksBsa;
  if (!source) {
    return storedKey
      ? { ok: false, error: 'RMB_SOURCE_MISSING', message: `The stored data of ${blockName} is missing. Import its .RMB.json file again.` }
      : { ok: false, error: 'BLOCKS_BSA_REQUIRED', message: 'BLOCKS.BSA must be mounted to open classic interiors.' };
  }
  const built = createStageFromClassicRmbInterior(source, blockName, buildingIndex, {
    parentStageId,
    buildingNodeId: bNode?.id,
    getArch3dMesh: host.getArch3dMesh,
  });

  if (built.kind === 'interior_shell' && args.createIfEmpty === false) {
    return {
      ok: false,
      error: 'EMPTY_CLASSIC_INTERIOR',
      message: `Building #${buildingIndex} in ${blockName} has an empty interior record and createIfEmpty is false.`,
    };
  }

  const created = host.projectStore.createStage({
    id: built.id,
    name: built.name,
    kind: built.kind,
    environment: built.environment,
    interior: built.interior,
    switchTo: args.switchTo !== false,
  }, { origin: 'agent' });
  host.projectStore.transactStage(`Populate interior ${built.name}`, (draft) => {
    draft.metadata = built.metadata;
    draft.nodes = built.nodes;
    draft.rootOrder = built.rootOrder;
    draft.children = built.children;
    draft.focusNodeId = built.focusNodeId;
  }, { stageId: created.id, origin: 'agent' });

  const doorPos: Vec3 = bNode ? [bNode.t[0], Math.max(0, bNode.t[1]), bNode.t[2] + 3.2] : [51.2, 0, 51.2];
  addNodeToStage(host.projectStore, parentStageId, {
    id: host.projectStore.allocId(`portal-int-${buildingIndex}`),
    parentId: bNode?.id ?? null,
    name: `Enter ${blockName} #${buildingIndex}`,
    kind: 'exit',
    t: doorPos,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{
      kind: 'portalLink',
      targetStageId: created.id,
      targetSpawnTag: 'entry',
      portalKind: 'building_door',
      bidirectional: true,
      buildingIndex,
    }],
  }, 'Link building exterior portal');
  addNodeToStage(host.projectStore, parentStageId, {
    id: host.projectStore.allocId(`spawn-ext-${buildingIndex}`),
    parentId: bNode?.id ?? null,
    name: `Return Spawn #${buildingIndex}`,
    kind: 'spawn',
    t: doorPos,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'spawn', tag: makeRmbBuildingExitTag(blockName, buildingIndex, bNode?.id), isStarting: false }],
  }, 'Add exterior return threshold');
  return interiorResult(host, created.id);
}

export function linkStagePortalTool(host: StageToolHost, args: Record<string, unknown>) {
  const sourceStageId = typeof args.sourceStageId === 'string' && args.sourceStageId.trim()
    ? args.sourceStageId.trim()
    : host.projectStore.currentStageId;
  const targetStageId = String(args.targetStageId ?? '').trim();
  const { stages } = host.projectStore.snapshot;
  if (!Object.hasOwn(stages, sourceStageId)) throw new Error(`Source stage '${sourceStageId}' not found`);
  if (!Object.hasOwn(stages, targetStageId)) throw new Error(`Target stage '${targetStageId}' not found`);

  const portalKind = (typeof args.portalKind === 'string' ? args.portalKind : 'dungeon_door') as PortalLinkComponent['portalKind'];
  if (!VALID_PORTAL_KINDS.has(portalKind)) throw new Error(`Invalid portalKind '${portalKind}'`);

  const t = args.t !== undefined ? host.requireVec3(args.t, 't') : ([0, 0, 0] as Vec3);
  const targetSpawnTag = typeof args.targetSpawnTag === 'string' && args.targetSpawnTag.trim() ? args.targetSpawnTag.trim() : 'entry';
  const lockKeyId = typeof args.lockKeyId === 'string' && args.lockKeyId.trim() ? args.lockKeyId.trim() : undefined;
  const bidirectional = args.bidirectional !== false;
  const targetStage = host.projectStore.snapshot.stages[targetStageId]!;
  const sourceStage = host.projectStore.snapshot.stages[sourceStageId]!;

  const retPos = bidirectional && args.returnPos !== undefined ? host.requireVec3(args.returnPos, 'returnPos') : ([0, 0, 2] as Vec3);
  const portalNodeId = host.projectStore.allocId('portal');
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Portal to ${targetStage.name}`;
  addNodeToStage(host.projectStore, sourceStageId, {
    id: portalNodeId,
    parentId: null,
    name,
    kind: 'exit',
    t,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      { kind: 'exit', tag: 'portal' },
      {
        kind: 'portalLink',
        targetStageId,
        targetSpawnTag,
        portalKind,
        bidirectional,
        ...(lockKeyId ? { lockKeyId } : {}),
      },
    ],
  }, `Link portal -> ${targetStage.name}`);

  let returnPortalNodeId: string | null = null;
  if (bidirectional) {
    const returnTag = typeof args.returnSpawnTag === 'string' && args.returnSpawnTag.trim()
      ? args.returnSpawnTag.trim()
      : `from-${targetStageId}`;
    const hasReturnSpawn = Object.values(sourceStage.nodes).some((n) =>
      n.components.some((c) => c.kind === 'spawn' && (c as SpawnComponent).tag === returnTag),
    );
    if (!hasReturnSpawn) {
      addNodeToStage(host.projectStore, sourceStageId, {
        id: host.projectStore.allocId('portal-spawn'),
        parentId: null,
        name: `Arrival (${returnTag})`,
        kind: 'spawn',
        t: [t[0], t[1], t[2] + 1.5],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'spawn', tag: returnTag, isStarting: false }],
      }, `Add return arrival ${returnTag}`);
    }
    returnPortalNodeId = host.projectStore.allocId('portal-ret');
    addNodeToStage(host.projectStore, targetStageId, {
      id: returnPortalNodeId,
      parentId: null,
      name: `Return to ${sourceStage.name}`,
      kind: 'exit',
      t: retPos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'exit', tag: 'return' },
        {
          kind: 'portalLink',
          targetStageId: sourceStageId,
          targetSpawnTag: returnTag,
          portalKind,
          bidirectional: true,
        },
      ],
    }, `Add return portal -> ${sourceStage.name}`);
  }
  return {
    ok: true,
    sourceStageId,
    targetStageId,
    portalNodeId,
    returnPortalNodeId,
    revision: host.projectStore.version,
  };
}

export function addNpcTool(host: StageToolHost, args: Record<string, unknown>) {
  const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : '';
  if (!name) throw new Error('add_npc requires a non-empty name');
  const t = host.requireVec3(args.t, 't');
  const yawDeg = args.yawDeg === undefined
    ? 0
    : typeof args.yawDeg === 'number' && Number.isFinite(args.yawDeg)
      ? args.yawDeg
      : (() => { throw new Error('yawDeg must be a finite number'); })();
  const heightM = args.heightM === undefined
    ? 1.75
    : typeof args.heightM === 'number' && Number.isFinite(args.heightM) && args.heightM > 0
      ? Math.max(0.5, args.heightM)
      : (() => { throw new Error('heightM must be a positive finite number'); })();
  const textureArchive = typeof args.textureArchive === 'number' ? Math.round(args.textureArchive) : 184;
  const textureRecord = typeof args.textureRecord === 'number' ? Math.round(args.textureRecord) : 0;
  const lines = Array.isArray(args.lines) ? args.lines.map((l) => String(l)) : [];
  let routeNodeId: string | undefined;
  if (args.routeNodeId !== undefined) {
    if (typeof args.routeNodeId !== 'string') throw new Error('routeNodeId must be a string');
    const trimmed = args.routeNodeId.trim();
    if (trimmed) routeNodeId = trimmed;
  }
  const conditionalLines = args.conditionalLines !== undefined
    ? parseConditionalLines(args.conditionalLines)
    : undefined;
  const parentId = typeof args.parentId === 'string' && args.parentId.trim() ? args.parentId.trim() : null;
  if (parentId && !host.projectStore.activeDoc.nodes[parentId]) {
    throw new Error(`Parent node '${parentId}' not found`);
  }

  const nodeId = host.nextId('agent-npc');
  host.projectStore.addNode({
    id: nodeId,
    parentId,
    name,
    kind: 'flat',
    t,
    r: degToFileRot([0, yawDeg, 0]),
    s: [1, 1, 1],
    components: [{
      kind: 'flat',
      textureArchive,
      textureRecord,
      npcProfile: {
        name,
        lines,
        ...(routeNodeId ? { routeNodeId } : {}),
        heightM,
        yawDeg,
        ...(conditionalLines !== undefined ? { conditionalLines } : {}),
      },
    }],
  }, { origin: 'agent' });

  return {
    ok: true,
    nodeId,
    name,
    t,
    textureArchive,
    textureRecord,
    ...(routeNodeId ? { routeNodeId } : {}),
    heightM,
    yawDeg,
    ...(conditionalLines !== undefined ? { conditionalLines } : {}),
    revision: host.projectStore.version,
  };
}

export function setOverworldSlotTool(host: StageToolHost, args: Record<string, unknown>) {
  const cur = host.projectStore.currentStage;
  host.projectStore.transactStage('Set overworld slot', (draft) => {
    const meta = { ...draft.metadata };
    if (args.pixelX !== undefined) meta.pixelX = Math.max(0, Math.min(999, Math.trunc(requireFinite(args.pixelX, 'pixelX'))));
    if (args.pixelY !== undefined) meta.pixelY = Math.max(0, Math.min(499, Math.trunc(requireFinite(args.pixelY, 'pixelY'))));
    if (args.regionIndex !== undefined) {
      meta.regionIndex = requireInt(args.regionIndex, 'regionIndex', 0);
      if (meta.regionIndex > 61) throw new Error('Invalid regionIndex: expected integer <= 61');
    }
    if (args.worldClimate !== undefined) {
      meta.worldClimate = requireInt(args.worldClimate, 'worldClimate', 223);
      if (meta.worldClimate > 232) throw new Error('Invalid worldClimate: expected integer from 223 to 232');
    }
    if (typeof args.entranceBlock === 'string' && args.entranceBlock.trim()) {
      meta.entranceBlock = args.entranceBlock.trim().toUpperCase();
    }
    if (typeof args.name === 'string' && args.name.trim()) {
      meta.name = args.name.trim();
    }
    draft.metadata = meta;
  }, { origin: 'agent' });
  const updated = host.projectStore.currentStage;
  return {
    ok: true,
    stageId: updated.id,
    metadata: updated.metadata,
    revision: host.projectStore.version,
  };
}
