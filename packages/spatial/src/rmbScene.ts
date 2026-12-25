import {
  ClassicBsa,
  defaultStageEnvironment,
  mat3ToFileRot,
  mat3ToQuat,
  METRES_PER_UNIT,
  parseRmbBlock,
  RMB_BLOCK_METRES,
  RMB_NATURE_ARCHIVE_MAX,
  RMB_NATURE_ARCHIVE_MIN,
  RMB_NATURE_FLATS_OFFSET_Y,
  rmbBuildingTransform,
  rmbEulerToMat3,
  rmbExteriorFlatWorldPos,
  rmbExteriorModelWorldTransform,
  rmbMiscFlatWorldPos,
  rmbMiscModelWorldTransform,
  type AuthoringStageKind,
  type DocNode,
  type Mat3,
  type RmbBlockData,
  type RmbBuildingSubRecord,
  type RmbModelRecord,
  type StageEnvironment,
  type StageScene,
  type Vec3,
} from '@astrolabe/core';
import type { Arch3dMeshData } from './types.ts';

export type StageSkyboxId = StageEnvironment['atmosphere']['skybox'];

const DOOR_MODEL_BASE_ID = 9000;
const DOOR_MODEL_COUNT = 5;
const PROP_MODEL_TYPE = 3;
const FLOOR_MODEL_TYPE = 5;
const EDITOR_FLATS_ARCHIVE = 199;
const MARKER_ENTER = 8;

/** A parsed exterior block, from BLOCKS.BSA or from a project asset named by snapshotKey. */
export interface RmbBlockSource {
  bsaIndex: number;
  blockName: string;
  rmb: RmbBlockData;
  snapshotKey?: string;
}

/** Returns true when a classic building sub-record contains explicit interior geometry or inhabitants. */
export function rmbHasInterior(sub: RmbBuildingSubRecord): boolean {
  return (
    sub.interior.block3dObjectRecords.length > 0 ||
    sub.interior.blockFlatObjectRecords.length > 0 ||
    sub.interior.blockPeopleRecords.length > 0 ||
    sub.interior.blockDoorRecords.length > 0
  );
}

/** Maps a skybox preset to the classic exterior ground texture archive (desert/mountain/temperate/swamp). */
export function climateGroundArchive(skybox?: StageSkyboxId): number {
  if (skybox === 'desert') return 2;
  if (skybox === 'mountain') return 102;
  if (skybox === 'swamp') return 402;
  return 302;
}

/** Maps a skybox preset to the classic exterior nature billboard archive (500..511). */
export function climateNatureArchive(skybox?: StageSkyboxId): number {
  if (skybox === 'desert') return 503;
  if (skybox === 'mountain') return 508;
  if (skybox === 'swamp') return 502;
  return 504;
}

function insertStageNode(stage: StageScene, node: DocNode): void {
  stage.nodes[node.id] = node;
  if (node.parentId === null) {
    stage.rootOrder.push(node.id);
  } else {
    (stage.children[node.parentId] ??= []).push(node.id);
  }
  stage.children[node.id] ??= [];
}

function resolveRmbBlock(
  bsa: ClassicBsa | RmbBlockSource,
  blockNameOrIndex: string | number,
): RmbBlockSource {
  if ('rmb' in bsa) return bsa;
  const bsaIndex =
    typeof blockNameOrIndex === 'number'
      ? Math.trunc(blockNameOrIndex)
      : (bsa.findByName(blockNameOrIndex.toUpperCase()) ?? -1);
  if (bsaIndex < 0 || bsaIndex >= bsa.entries.length) {
    throw new Error(`Classic RMB block '${String(blockNameOrIndex)}' not found in BLOCKS.BSA`);
  }
  const entry = bsa.entries[bsaIndex]!;
  if (!entry.name.toUpperCase().endsWith('.RMB')) {
    throw new Error(`Classic block '${entry.name}' is not an .RMB block`);
  }
  const rmb = parseRmbBlock(bsa.record(bsaIndex), entry.name);
  return { bsaIndex, blockName: entry.name, rmb };
}

function r(v: number): number {
  return Number(v.toFixed(3));
}

function offsetVec3(v: Vec3, base: Vec3): Vec3 {
  return [r(v[0] + base[0]), r(v[1] + base[1]), r(v[2] + base[2])];
}

function cleanSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'rmb';
}

function lowestYMetres(modelId: number, getArch3dMesh?: (modelId: number) => Arch3dMeshData | null): number {
  const mesh = getArch3dMesh?.(modelId);
  if (!mesh || mesh.positions.length < 3) return 0;
  let minY = Infinity;
  for (let i = 1; i < mesh.positions.length; i += 3) {
    const y = mesh.positions[i]!;
    if (Number.isFinite(y) && y < minY) minY = y;
  }
  return Number.isFinite(minY) ? minY * METRES_PER_UNIT : 0;
}

function modelScale(obj: RmbModelRecord): Vec3 {
  return [obj.xScale || 1, obj.yScale || 1, obj.zScale || 1];
}

function modelRotation(mat: Mat3, yaw: number, obj: RmbModelRecord): Vec3 {
  return obj.xRotation || obj.zRotation ? mat3ToFileRot(mat) : [0, yaw & 0x7ff, 0];
}

function populateRmbIntoStage(
  stage: StageScene,
  { bsaIndex, blockName, rmb, snapshotKey }: RmbBlockSource,
  gridX: number,
  gridZ: number,
  natureArchive: number,
  allocId?: (prefix: string) => string,
): string {
  const origin: Vec3 = [r(gridX * RMB_BLOCK_METRES), 0, r(gridZ * RMB_BLOCK_METRES)];
  const key = snapshotKey ? { snapshotKey } : {};
  const slug = cleanSlug(blockName);
  const tag = `${slug}-${gridX}-${gridZ}`;
  const mkId = (suffix: string) => {
    const cand = allocId ? allocId(`${tag}-${suffix}`) : `${tag}-${suffix}`;
    if (!Object.hasOwn(stage.nodes, cand)) return cand;
    let n = 2;
    while (Object.hasOwn(stage.nodes, `${cand}-${n}`)) n++;
    return `${cand}-${n}`;
  };

  const blockId = mkId('block');
  insertStageNode(stage, {
    id: blockId,
    parentId: null,
    name: `${blockName} (${gridX}, ${gridZ})`,
    kind: 'block',
    t: origin,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'rmbBlockRef',
        blockName,
        bsaIndex,
        gridX,
        gridZ,
        ...key,
        buildingCount: rmb.subRecords.length,
      },
    ],
  });

  for (let bi = 0; bi < rmb.subRecords.length; bi++) {
    const sub = rmb.subRecords[bi]!;
    const bInfo = rmb.fldHeader.buildingDataList[bi];
    const hasInt = rmbHasInterior(sub);
    const bXform = rmbBuildingTransform(sub);
    const bOrigin = offsetVec3(bXform.origin, origin);
    const bldId = mkId(`b-${bi}`);

    insertStageNode(stage, {
      id: bldId,
      parentId: blockId,
      name: `Building #${bi} (${hasInt ? 'Interior' : 'Empty Shell'})`,
      kind: 'room',
      t: bOrigin,
      r: [0, sub.yRotation & 0x7ff, 0],
      q: mat3ToQuat(bXform.mat),
      s: [1, 1, 1],
      meta: {
        rmbBlockName: blockName,
        buildingIndex: bi,
        hasClassicInterior: hasInt,
        buildingType: bInfo?.buildingType ?? 0,
        nameSeed: bInfo?.nameSeed ?? 0,
        ...(snapshotKey ? { rmbSnapshotKey: snapshotKey } : {}),
      },
      components: [],
    });

    for (let mi = 0; mi < sub.exterior.block3dObjectRecords.length; mi++) {
      const obj = sub.exterior.block3dObjectRecords[mi]!;
      const xf = rmbExteriorModelWorldTransform(sub, obj);
      insertStageNode(stage, {
        id: mkId(`b-${bi}-m-${mi}`),
        parentId: bldId,
        name: `Model #${obj.modelIdNum}`,
        kind: 'mesh',
        t: offsetVec3(xf.t, origin),
        r: modelRotation(xf.mat, sub.yRotation + obj.yRotation, obj),
        q: mat3ToQuat(xf.mat),
        s: modelScale(obj),
        components: [
          { kind: 'archRef', modelId: obj.modelIdNum },
          {
            kind: 'classicPin',
            bsaIndex,
            blockName,
            ...key,
            rootIndex: bi,
            objectIndex: mi,
            mode: 'adopt',
            rmbPath: { section: 'buildingExterior', buildingIndex: bi, list: 'models', recordIndex: mi },
          },
        ],
      });
    }

    for (let fi = 0; fi < sub.exterior.blockFlatObjectRecords.length; fi++) {
      const obj = sub.exterior.blockFlatObjectRecords[fi]!;
      if (obj.textureArchive === EDITOR_FLATS_ARCHIVE) continue;
      const isNat = obj.textureArchive >= RMB_NATURE_ARCHIVE_MIN && obj.textureArchive <= RMB_NATURE_ARCHIVE_MAX;
      const archive = isNat ? natureArchive : obj.textureArchive;
      const localPos = rmbExteriorFlatWorldPos(sub, obj);
      insertStageNode(stage, {
        id: mkId(`b-${bi}-f-${fi}`),
        parentId: bldId,
        name: `Flat ${archive}:${obj.textureRecord}`,
        kind: 'flat',
        t: offsetVec3(localPos, origin),
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'flat',
            textureArchive: archive,
            textureRecord: obj.textureRecord,
            flags: obj.flags,
          },
          {
            kind: 'classicPin',
            bsaIndex,
            blockName,
            ...key,
            rootIndex: bi,
            objectIndex: fi,
            mode: 'adopt',
            rmbPath: { section: 'buildingExterior', buildingIndex: bi, list: 'flats', recordIndex: fi },
          },
        ],
      });
    }

    for (let pi = 0; pi < sub.exterior.blockPeopleRecords.length; pi++) {
      const person = sub.exterior.blockPeopleRecords[pi]!;
      const localPos = rmbExteriorFlatWorldPos(sub, person);
      insertStageNode(stage, {
        id: mkId(`b-${bi}-npc-${pi}`),
        parentId: bldId,
        name: `Townsperson #${pi + 1}`,
        kind: 'flat',
        t: offsetVec3(localPos, origin),
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'flat',
            textureArchive: person.textureArchive,
            textureRecord: person.textureRecord,
            flags: person.flags,
            npcProfile: { name: `Townsperson #${pi + 1}`, lines: [], heightM: 1.75 },
          },
          {
            kind: 'classicPin',
            bsaIndex,
            blockName,
            ...key,
            rootIndex: bi,
            objectIndex: pi,
            mode: 'adopt',
            rmbPath: { section: 'buildingExterior', buildingIndex: bi, list: 'people', recordIndex: pi },
          },
        ],
      });
    }
  }

  for (let mi = 0; mi < rmb.misc3dObjectRecords.length; mi++) {
    const obj = rmb.misc3dObjectRecords[mi]!;
    const xf = rmbMiscModelWorldTransform(obj);
    insertStageNode(stage, {
      id: mkId(`misc-m-${mi}`),
      parentId: blockId,
      name: `Prop #${obj.modelIdNum}`,
      kind: 'mesh',
      t: offsetVec3(xf.t, origin),
      r: modelRotation(xf.mat, obj.yRotation, obj),
      q: mat3ToQuat(xf.mat),
      s: modelScale(obj),
      components: [
        { kind: 'archRef', modelId: obj.modelIdNum },
        {
          kind: 'classicPin',
          bsaIndex,
          blockName,
          ...key,
          rootIndex: -1,
          objectIndex: mi,
          mode: 'adopt',
          rmbPath: { section: 'miscModel', recordIndex: mi },
        },
      ],
    });
  }

  for (let fi = 0; fi < rmb.miscFlatObjectRecords.length; fi++) {
    const obj = rmb.miscFlatObjectRecords[fi]!;
    const isNat = obj.textureArchive >= RMB_NATURE_ARCHIVE_MIN && obj.textureArchive <= RMB_NATURE_ARCHIVE_MAX;
    const archive = isNat ? natureArchive : obj.textureArchive;
    const localPos = rmbMiscFlatWorldPos(obj);
    insertStageNode(stage, {
      id: mkId(`misc-f-${fi}`),
      parentId: blockId,
      name: `Billboard ${archive}:${obj.textureRecord}`,
      kind: 'flat',
      t: offsetVec3(localPos, origin),
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'flat',
          textureArchive: archive,
          textureRecord: obj.textureRecord,
          flags: obj.flags,
        },
        {
          kind: 'classicPin',
          bsaIndex,
          blockName,
          ...key,
          rootIndex: -1,
          objectIndex: fi,
          mode: 'adopt',
          rmbPath: { section: 'miscFlat', recordIndex: fi },
        },
      ],
    });
  }

  const scenery = rmb.fldHeader.groundData.groundScenery;
  for (let ty = 0; ty < 16; ty++) {
    for (let tx = 0; tx < 16; tx++) {
      const item = scenery[tx]?.[15 - ty];
      if (!item || item.textureRecord < 1) continue;
      insertStageNode(stage, {
        id: mkId(`sc-${tx}-${ty}`),
        parentId: blockId,
        name: `Foliage ${natureArchive}:${item.textureRecord}`,
        kind: 'flat',
        t: [
          r(origin[0] + tx * 6.4),
          r(origin[1] + Math.max(0, RMB_NATURE_FLATS_OFFSET_Y * METRES_PER_UNIT)),
          r(origin[2] + (ty + 1) * 6.4),
        ],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'flat',
            textureArchive: natureArchive,
            textureRecord: item.textureRecord,
          },
          {
            kind: 'classicPin',
            bsaIndex,
            blockName,
            ...key,
            rootIndex: -1,
            objectIndex: ty * 16 + tx,
            mode: 'adopt',
            rmbPath: { section: 'groundScenery', x: tx, z: ty },
          },
        ],
      });
    }
  }

  return blockId;
}

/** Converts a classic ARENA2 .RMB exterior block into an editable StageScene. */
export function createStageFromClassicRmbBlock(
  bsa: ClassicBsa | RmbBlockSource,
  blockNameOrIndex: string | number,
  opts?: {
    stageId?: string;
    stageName?: string;
    gridX?: number;
    gridZ?: number;
    skybox?: StageSkyboxId;
  },
): StageScene {
  const source = resolveRmbBlock(bsa, blockNameOrIndex);
  const { blockName } = source;
  const gridX = Math.trunc(opts?.gridX ?? 0);
  const gridZ = Math.trunc(opts?.gridZ ?? 0);
  const env = defaultStageEnvironment('classic_exterior');
  if (opts?.skybox) env.atmosphere.skybox = opts.skybox;

  const stage: StageScene = {
    id: opts?.stageId ?? `rmb-${cleanSlug(blockName)}`,
    name: opts?.stageName ?? blockName,
    kind: 'classic_exterior',
    metadata: {
      name: opts?.stageName ?? blockName,
      regionIndex: 17,
      locationType: 0,
      dungeonType: 0,
      worldClimate: 231,
      pixelX: 0,
      pixelY: 0,
      discovered: true,
      entranceBlock: blockName,
      idRange: 700,
      dungeonNumber: 0,
    },
    environment: env,
    nodes: {},
    rootOrder: [],
    children: {},
  };

  const natureArchive = climateNatureArchive(env.atmosphere.skybox);
  const blockId = populateRmbIntoStage(stage, source, gridX, gridZ, natureArchive);

  insertStageNode(stage, {
    id: `${cleanSlug(blockName)}-spawn`,
    parentId: blockId,
    name: 'Arrival Spawn',
    kind: 'spawn',
    t: [r(gridX * RMB_BLOCK_METRES + 51.2), 0, r(gridZ * RMB_BLOCK_METRES + 6.4)],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
  });

  stage.focusNodeId = blockId;
  return stage;
}

/** Appends a classic .RMB block into an existing exterior StageScene on the 102.4 m block grid. */
export function appendClassicRmbBlockToStage(
  stage: StageScene,
  bsa: ClassicBsa | RmbBlockSource,
  blockNameOrIndex: string | number,
  gridX: number,
  gridZ: number,
  allocId?: (prefix: string) => string,
): string {
  const source = resolveRmbBlock(bsa, blockNameOrIndex);
  const gx = Math.trunc(gridX);
  const gz = Math.trunc(gridZ);
  const natureArchive = climateNatureArchive(stage.environment.atmosphere.skybox);
  const blockId = populateRmbIntoStage(stage, source, gx, gz, natureArchive, allocId);
  stage.focusNodeId = blockId;
  if (stage.environment.ground.mode === 'rmbTiles') {
    stage.environment.ground.blockWidth = Math.max(stage.environment.ground.blockWidth, gx + 1);
    stage.environment.ground.blockHeight = Math.max(stage.environment.ground.blockHeight, gz + 1);
  }
  return blockId;
}

/** The nodes of one placed block, with ids that are free in the target. */
export function rmbInsertNodes(
  source: RmbBlockSource,
  gridX: number,
  gridZ: number,
  taken: Record<string, DocNode>,
  skybox?: StageSkyboxId,
): { rootNode: DocNode; children: DocNode[] } {
  const scratch = { nodes: { ...taken }, rootOrder: [], children: {} } as unknown as StageScene;
  const rootId = populateRmbIntoStage(scratch, source, Math.trunc(gridX), Math.trunc(gridZ), climateNatureArchive(skybox));
  const children = Object.values(scratch.nodes).filter((n) => n.id !== rootId && !Object.hasOwn(taken, n.id));
  return { rootNode: scratch.nodes[rootId]!, children };
}

/** The building node id keeps two placements of one block apart. Saved projects hold tags without it. */
export function makeRmbBuildingExitTag(rmbBlockName: string, buildingIndex: number, buildingNodeId?: string): string {
  const tag = `building-exit-${rmbBlockName.replace(/\.rmb$/i, '').toLowerCase()}-${buildingIndex}`;
  return buildingNodeId ? `${tag}-${buildingNodeId}` : tag;
}

/** Opens a classic building interior or synthesizes an editable interior shell when classic interior records are empty. */

export function createStageFromClassicRmbInterior(
  bsa: ClassicBsa | RmbBlockSource,
  blockNameOrIndex: string | number,
  buildingIndex: number,
  opts?: {
    parentStageId?: string;
    stageId?: string;
    /** The exterior building this interior returns to. */
    buildingNodeId?: string;
    getArch3dMesh?: (modelId: number) => Arch3dMeshData | null;
  },
): StageScene {
  const { bsaIndex, blockName, rmb, snapshotKey } = resolveRmbBlock(bsa, blockNameOrIndex);
  const key = snapshotKey ? { snapshotKey } : {};
  const interiorMeta = { rmbBlockName: blockName, buildingIndex: Math.trunc(buildingIndex), ...(snapshotKey ? { rmbSnapshotKey: snapshotKey } : {}) };
  const bi = Math.trunc(buildingIndex);
  const sub = rmb.subRecords[bi];
  if (!sub) {
    throw new Error(`Building index ${bi} out of range (0..${rmb.subRecords.length - 1}) in '${blockName}'`);
  }

  const hasClassic = rmbHasInterior(sub);
  const kind: AuthoringStageKind = hasClassic ? 'classic_rmb_interior' : 'interior_shell';
  const stageId = opts?.stageId ?? `${cleanSlug(blockName)}-int-${bi}`;
  const name = `${blockName} Interior #${bi}`;
  const stage: StageScene = {
    id: stageId,
    name,
    kind,
    metadata: {
      name,
      regionIndex: 17,
      locationType: 0,
      dungeonType: 0,
      worldClimate: 231,
      pixelX: 0,
      pixelY: 0,
      discovered: true,
      entranceBlock: blockName,
      idRange: 700,
      dungeonNumber: 0,
    },
    environment: defaultStageEnvironment(kind),
    interior: {
      parentStageId: opts?.parentStageId,
      rmbBlockName: blockName,
      buildingIndex: bi,
      hasClassicInterior: hasClassic,
    },
    nodes: {},
    rootOrder: [],
    children: {},
  };

  const mkId = (suffix: string) => `${cleanSlug(stageId)}-${suffix}`;
  const exitTag = makeRmbBuildingExitTag(blockName, bi, opts?.buildingNodeId);

  if (!hasClassic) {
    const shellRootId = mkId('shell');
    insertStageNode(stage, {
      id: shellRootId,
      parentId: null,
      name: `${blockName} #${bi} Room Shell`,
      kind: 'room',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      ...(snapshotKey ? { meta: { ...interiorMeta, hasClassicInterior: false } } : {}),
      components: [],
    });
    const parts: Array<{ id: string; name: string; size: Vec3; t: Vec3; arch: number; rec: number }> = [
      { id: mkId('floor'), name: 'Interior Floor', size: [8, 0.3, 8], t: [0, -0.3, 0], arch: 74, rec: 4 },
      { id: mkId('wall-n'), name: 'North Wall', size: [8, 3.2, 0.4], t: [0, 0, -4.0], arch: 74, rec: 2 },
      { id: mkId('wall-w'), name: 'West Wall', size: [0.4, 3.2, 8], t: [-4.0, 0, 0], arch: 74, rec: 2 },
      { id: mkId('wall-e'), name: 'East Wall', size: [0.4, 3.2, 8], t: [4.0, 0, 0], arch: 74, rec: 2 },
    ];
    for (const p of parts) {
      insertStageNode(stage, {
        id: p.id,
        parentId: shellRootId,
        name: p.name,
        kind: 'prim',
        t: p.t,
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'prim', shape: 'box', size: p.size, textureArchive: p.arch, textureRecord: p.rec }],
      });
    }
    insertStageNode(stage, {
      id: mkId('spawn'),
      parentId: shellRootId,
      name: 'Interior Entry',
      kind: 'spawn',
      t: [0, 0, 1.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
    });
    if (opts?.parentStageId) {
      insertStageNode(stage, {
        id: mkId('exit'),
        parentId: shellRootId,
        name: 'Exit to Exterior',
        kind: 'exit',
        t: [0, 0, 3.4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'exit', tag: 'exterior' },
          {
            kind: 'portalLink',
            targetStageId: opts.parentStageId,
            targetSpawnTag: exitTag,
            portalKind: 'building_door',
            bidirectional: true,
            buildingIndex: bi,
          },
        ],
      });
    }
    stage.focusNodeId = shellRootId;
    return stage;
  }

  const intRootId = mkId('root');
  insertStageNode(stage, {
    id: intRootId,
    parentId: null,
    name: `${blockName} Interior #${bi}`,
    kind: 'room',
    t: [0, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    meta: { ...interiorMeta, hasClassicInterior: true },
    components: [],
  });

  for (let mi = 0; mi < sub.interior.block3dObjectRecords.length; mi++) {
    const obj = sub.interior.block3dObjectRecords[mi]!;
    const lowY = lowestYMetres(obj.modelIdNum, opts?.getArch3dMesh);
    const py =
      obj.objectType === PROP_MODEL_TYPE
        ? obj.yPos * METRES_PER_UNIT - lowY
        : obj.objectType === FLOOR_MODEL_TYPE
          ? -obj.yPos * METRES_PER_UNIT - lowY
          : -obj.yPos * METRES_PER_UNIT;
    const pos: Vec3 = [r(obj.xPos * METRES_PER_UNIT), r(py), r(obj.zPos * METRES_PER_UNIT)];
    const mat = rmbEulerToMat3([obj.xRotation ?? 0, obj.yRotation, obj.zRotation ?? 0]);
    // The height also depends on the mesh, which an export does not have, so the pin keeps the start position.
    const meshHeight = snapshotKey !== undefined && (obj.objectType === PROP_MODEL_TYPE || obj.objectType === FLOOR_MODEL_TYPE);
    insertStageNode(stage, {
      id: mkId(`m-${mi}`),
      parentId: intRootId,
      name: `Interior Model #${obj.modelIdNum}`,
      kind: 'mesh',
      t: pos,
      r: modelRotation(mat, obj.yRotation, obj),
      ...(obj.xRotation || obj.zRotation ? { q: mat3ToQuat(mat) } : {}),
      s: modelScale(obj),
      components: [
        { kind: 'archRef', modelId: obj.modelIdNum },
        {
          kind: 'classicPin',
          bsaIndex,
          blockName,
          ...key,
          rootIndex: bi,
          objectIndex: mi,
          mode: 'adopt',
          rmbPath: { section: 'buildingInterior', buildingIndex: bi, list: 'models', recordIndex: mi },
          ...(meshHeight ? { fields: { _origT: [...pos] } } : {}),
        },
      ],
    });
  }

  let hasExitPortal = false;
  for (let di = 0; di < sub.interior.blockDoorRecords.length; di++) {
    const door = sub.interior.blockDoorRecords[di]!;
    const doorModelId = DOOR_MODEL_BASE_ID + (Math.abs(door.doorModelIndex) % DOOR_MODEL_COUNT);
    const comps: DocNode['components'] = [
      { kind: 'archRef', modelId: doorModelId },
      {
        kind: 'classicPin',
        bsaIndex,
        blockName,
        ...key,
        rootIndex: bi,
        objectIndex: di,
        mode: 'adopt',
        rmbPath: { section: 'buildingInterior', buildingIndex: bi, list: 'doors', recordIndex: di },
      },
    ];
    if (di === 0 && opts?.parentStageId) {
      comps.push({
        kind: 'portalLink',
        targetStageId: opts.parentStageId,
        targetSpawnTag: exitTag,
        portalKind: 'building_door',
        bidirectional: true,
        buildingIndex: bi,
      });
      hasExitPortal = true;
    }
    insertStageNode(stage, {
      id: mkId(`door-${di}`),
      parentId: intRootId,
      name: `Interior Door #${di + 1}`,
      kind: 'mesh',
      t: [r(door.xPos * METRES_PER_UNIT), r(-door.yPos * METRES_PER_UNIT), r(door.zPos * METRES_PER_UNIT)],
      r: [0, door.yRotation & 0x7ff, 0],
      s: [1, 1, 1],
      components: comps,
    });
  }

  for (let pi = 0; pi < sub.interior.blockPeopleRecords.length; pi++) {
    const person = sub.interior.blockPeopleRecords[pi]!;
    insertStageNode(stage, {
      id: mkId(`npc-${pi}`),
      parentId: intRootId,
      name: `Resident #${pi + 1}`,
      kind: 'flat',
      t: [r(person.xPos * METRES_PER_UNIT), r(-person.yPos * METRES_PER_UNIT), r(person.zPos * METRES_PER_UNIT)],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'flat',
          textureArchive: person.textureArchive,
          textureRecord: person.textureRecord,
          flags: person.flags,
          npcProfile: { name: `Resident #${pi + 1}`, lines: [], heightM: 1.75 },
        },
        {
          kind: 'classicPin',
          bsaIndex,
          blockName,
          ...key,
          rootIndex: bi,
          objectIndex: pi,
          mode: 'adopt',
          rmbPath: { section: 'buildingInterior', buildingIndex: bi, list: 'people', recordIndex: pi },
        },
      ],
    });
  }

  let hasSpawn = false;
  let enterPos: Vec3 | null = null;
  for (let fi = 0; fi < sub.interior.blockFlatObjectRecords.length; fi++) {
    const flat = sub.interior.blockFlatObjectRecords[fi]!;
    const pos: Vec3 = [r(flat.xPos * METRES_PER_UNIT), r(-flat.yPos * METRES_PER_UNIT), r(flat.zPos * METRES_PER_UNIT)];
    if (flat.textureArchive === EDITOR_FLATS_ARCHIVE && flat.textureRecord === MARKER_ENTER && !hasSpawn) {
      hasSpawn = true;
      enterPos = pos;
      insertStageNode(stage, {
        id: mkId('spawn'),
        parentId: intRootId,
        name: 'Interior Enter Spawn',
        kind: 'spawn',
        t: pos,
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'spawn', tag: 'entry', isStarting: true },
          ...(snapshotKey
            ? [{ kind: 'classicPin' as const, bsaIndex, blockName, ...key, rootIndex: bi, objectIndex: fi, mode: 'adopt' as const, rmbPath: { section: 'buildingInterior' as const, buildingIndex: bi, list: 'flats' as const, recordIndex: fi } }]
            : []),
        ],
      });
      continue;
    }
    insertStageNode(stage, {
      id: mkId(`f-${fi}`),
      parentId: intRootId,
      name: `Interior Flat ${flat.textureArchive}:${flat.textureRecord}`,
      kind: 'flat',
      t: pos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'flat',
          textureArchive: flat.textureArchive,
          textureRecord: flat.textureRecord,
          flags: flat.flags,
        },
        {
          kind: 'classicPin',
          bsaIndex,
          blockName,
          ...key,
          rootIndex: bi,
          objectIndex: fi,
          mode: 'adopt',
          rmbPath: { section: 'buildingInterior', buildingIndex: bi, list: 'flats', recordIndex: fi },
        },
      ],
    });
  }

  if (!hasSpawn && sub.interior.blockSection3Records.length > 0) {
    const s3 = sub.interior.blockSection3Records[0]!;
    enterPos = [r(s3.xPos * METRES_PER_UNIT), r(-s3.yPos * METRES_PER_UNIT), r(s3.zPos * METRES_PER_UNIT)];
    hasSpawn = true;
    insertStageNode(stage, {
      id: mkId('spawn'),
      parentId: intRootId,
      name: 'Interior Entry',
      kind: 'spawn',
      t: enterPos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
    });
  }

  if (!hasSpawn) {
    enterPos = [0, 0, 0];
    insertStageNode(stage, {
      id: mkId('spawn'),
      parentId: intRootId,
      name: 'Interior Entry',
      kind: 'spawn',
      t: enterPos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'entry', isStarting: true }],
    });
  }

  if (!hasExitPortal && opts?.parentStageId && enterPos) {
    insertStageNode(stage, {
      id: mkId('exit'),
      parentId: intRootId,
      name: 'Exit to Exterior',
      kind: 'exit',
      t: enterPos,
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'exit', tag: 'exterior' },
        {
          kind: 'portalLink',
          targetStageId: opts.parentStageId,
          targetSpawnTag: exitTag,
          portalKind: 'building_door',
          bidirectional: true,
          buildingIndex: bi,
        },
      ],
    });
  }

  stage.focusNodeId = intRootId;
  return stage;
}
