import { assertGraph } from './classic/graphIntegrity.ts';
import {
  defaultStageAtmosphere,
  type StageAtmosphere,
  type StageKind,
  type StageLandConfig,
  type StageLiquidPlane,
  type StageRoadSpline,
} from './stageTypes.ts';
import {
  AUTHORING_SCHEMA_VERSION,
  AUTHORING_SCHEMA_VERSION_V4,
  type AssetMode,
  type AstrolabeDocument,
  type AuthoringMode,
  type ClassicObjectSnapshot,
  type DocNode,
  type StageLocation,
} from './schema.ts';
import { sanitizeDocument } from './store.ts';

export type AuthoringStageKind = StageKind | 'classic_exterior' | 'classic_rmb_interior';

export type StageGround =
  | { mode: 'grid'; y?: number }
  | { mode: 'groundSnap'; padHalfExtentM: number; padY: number; snapObjects: boolean }
  | { mode: 'land'; config: StageLandConfig; terrainBlobHash: string }
  | { mode: 'rmbTiles'; blockWidth: number; blockHeight: number };

export interface StageEnvironment {
  atmosphere: StageAtmosphere;
  ground: StageGround;
  liquids: StageLiquidPlane[];
  roads?: StageRoadSpline[];
}

export interface StageInteriorRef {
  parentStageId?: string;
  rmbBlockName?: string;
  buildingIndex?: number;
  shellModelId?: number | null;
  hiddenBaseKeys?: string[];
  hasClassicInterior?: boolean;
}

export interface StageKindRule {
  defaultFarClipM: number;
  supportsTerrain: boolean;
  defaultCutaway: boolean;
  fallbackFloorY: number;
}

export const STAGE_KIND_RULES: Readonly<Record<AuthoringStageKind, StageKindRule>> = {
  dungeon: { defaultFarClipM: 450, supportsTerrain: false, defaultCutaway: true, fallbackFloorY: 0 },
  outdoor_parcel: { defaultFarClipM: 2000, supportsTerrain: true, defaultCutaway: false, fallbackFloorY: 0 },
  pocket_skybox: { defaultFarClipM: 2000, supportsTerrain: true, defaultCutaway: false, fallbackFloorY: 0 },
  interior_shell: { defaultFarClipM: 450, supportsTerrain: false, defaultCutaway: true, fallbackFloorY: 0 },
  classic_exterior: { defaultFarClipM: 2400, supportsTerrain: false, defaultCutaway: false, fallbackFloorY: 0 },
  classic_rmb_interior: { defaultFarClipM: 450, supportsTerrain: false, defaultCutaway: true, fallbackFloorY: 0 },
};

export interface StageScene {
  id: string;
  name: string;
  kind: AuthoringStageKind;
  metadata: StageLocation;
  environment: StageEnvironment;
  interior?: StageInteriorRef;
  nodes: Record<string, DocNode>;
  rootOrder: string[];
  children: Record<string, string[]>;
  /** Optional: a slim save may omit classic block bytes; compilers report a diagnostic instead of failing. */
  blockSnapshots?: Record<string, ClassicObjectSnapshot>;
  qrcOverride?: string;
  focusNodeId?: string;
}

export interface AssetManifestEntry {
  hash: string;
  kind: 'poim' | 'land' | 'image' | 'rmb' | 'binary';
  byteLength: number;
  mime?: string;
  label?: string;
}

/** Saved astrolabe-doc/4 project. Light radii are meters; asset mode is workstation state and is never persisted. */
export interface AstrolabeProjectV4 {
  schema: typeof AUTHORING_SCHEMA_VERSION_V4;
  id: string;
  title: string;
  author: string;
  description: string;
  authoringMode?: AuthoringMode;
  entryStageId: string;
  stageOrder: string[];
  stages: Record<string, StageScene>;
  assets: Record<string, AssetManifestEntry>;
}

export function defaultStageEnvironment(kind: AuthoringStageKind): StageEnvironment {
  const sharedKind: StageKind =
    kind === 'classic_exterior'
      ? 'outdoor_parcel'
      : kind === 'classic_rmb_interior'
        ? 'interior_shell'
        : kind;
  const ground: StageGround =
    kind === 'classic_exterior'
      ? { mode: 'rmbTiles', blockWidth: 1, blockHeight: 1 }
      : kind === 'outdoor_parcel'
        ? { mode: 'groundSnap', padHalfExtentM: 64, padY: 0, snapObjects: true }
        : { mode: 'grid', y: 0 };
  return {
    atmosphere: defaultStageAtmosphere(sharedKind),
    ground,
    liquids: [],
  };
}

/**
 * O(1) reference projection exposing a stage of a v4 project as an
 * AstrolabeDocument tagged with the session asset mode.
 */
export function viewStage(project: AstrolabeProjectV4, stageId?: string, assetMode: AssetMode = 'fallback'): AstrolabeDocument {
  const id = (stageId && Object.hasOwn(project.stages, stageId) ? stageId : project.entryStageId) || project.stageOrder[0]!;
  const scene = id && Object.hasOwn(project.stages, id) ? project.stages[id] : undefined;
  if (!scene) {
    throw new Error(`Stage '${id}' not found in project '${project.id}'`);
  }
  return {
    schema: AUTHORING_SCHEMA_VERSION,
    id: project.id,
    title: project.title,
    author: project.author,
    description: project.description,
    assetMode,
    authoringMode: project.authoringMode,
    focusNodeId: scene.focusNodeId,
    stage: scene.metadata,
    nodes: scene.nodes,
    rootOrder: scene.rootOrder,
    children: scene.children,
    blockSnapshots: scene.blockSnapshots,
    qrcOverride: scene.qrcOverride,
    assets: {},
  };
}

export function isAuthoringStageKind(v: unknown): v is AuthoringStageKind {
  return typeof v === 'string' && Object.hasOwn(STAGE_KIND_RULES, v);
}

const ASSET_KINDS: ReadonlySet<string> = new Set(['poim', 'land', 'image', 'rmb', 'binary']);
const SHA256_HEX = /^[0-9a-f]{64}$/;

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((s) => typeof s === 'string');
}

function validateStage(key: string, raw: unknown, fail: (msg: string) => never): void {
  const where = `stage '${key}'`;
  if (!isRecord(raw)) fail(`${where} must be an object`);
  if (raw.id !== key) fail(`${where} has mismatched id '${String(raw.id)}'`);
  if (typeof raw.name !== 'string') fail(`${where} name must be a string`);
  if (!isAuthoringStageKind(raw.kind)) {
    fail(`${where} has unknown kind '${String(raw.kind)}'`);
  }
  if (!isRecord(raw.metadata)) fail(`${where} metadata must be an object`);
  const env = raw.environment;
  if (!isRecord(env) || !isRecord(env.atmosphere) || !isRecord(env.ground) || typeof env.ground.mode !== 'string' || !Array.isArray(env.liquids)) {
    fail(`${where} environment must have atmosphere, ground.mode, and liquids`);
  }
  const nodes = raw.nodes;
  if (!isRecord(nodes)) fail(`${where} nodes must be an object`);
  for (const [id, node] of Object.entries(nodes)) {
    if (!isRecord(node) || node.id !== id) fail(`${where} node '${id}' is missing or has a mismatched id`);
    if (!Array.isArray(node.components) || !node.components.every(isRecord)) fail(`${where} node '${id}' components must be an array of objects`);
    if (node.parentId !== null && (typeof node.parentId !== 'string' || !Object.hasOwn(nodes, node.parentId))) {
      fail(`${where} node '${id}' has dangling parentId '${String(node.parentId)}'`);
    }
  }
  if (!isStringArray(raw.rootOrder)) fail(`${where} rootOrder must be a string array`);
  for (const id of raw.rootOrder) {
    if (!Object.hasOwn(nodes, id)) fail(`${where} rootOrder references missing node '${id}'`);
  }
  if (!isRecord(raw.children)) fail(`${where} children must be an object`);
  for (const [parent, kids] of Object.entries(raw.children)) {
    if (!isStringArray(kids)) fail(`${where} children of '${parent}' must be a string array`);
    for (const id of kids) {
      if (!Object.hasOwn(nodes, id)) fail(`${where} children of '${parent}' reference missing node '${id}'`);
    }
  }
  assertGraph(nodes as Record<string, { parentId: string | null }>, raw.rootOrder, raw.children as Record<string, string[]>, (msg) => fail(`${where} ${msg}`));
}

/** Returns raw as a stage scene, or throws naming the first structural problem (unknown kind included). */
export function validateStageScene(raw: unknown): StageScene {
  validateStage(isRecord(raw) && typeof raw.id === 'string' ? raw.id : '', raw, (msg) => {
    throw new Error(`Invalid stage: ${msg}`);
  });
  return raw as unknown as StageScene;
}

/** Throws a descriptive error unless raw is a structurally valid astrolabe-doc/4 project. */
export function validateProjectV4(raw: unknown): AstrolabeProjectV4 {
  function fail(msg: string): never {
    throw new Error(`Invalid ${AUTHORING_SCHEMA_VERSION_V4} project: ${msg}`);
  }
  if (!isRecord(raw)) fail('expected an object');
  if (raw.schema !== AUTHORING_SCHEMA_VERSION_V4) fail(`schema must be '${AUTHORING_SCHEMA_VERSION_V4}', got '${String(raw.schema)}'`);
  for (const key of ['id', 'title', 'author', 'description'] as const) {
    if (typeof raw[key] !== 'string') fail(`'${key}' must be a string`);
  }
  if (raw.assetMode !== undefined && raw.assetMode !== 'arena2' && raw.assetMode !== 'fallback') {
    fail(`unknown legacy assetMode '${String(raw.assetMode)}'`);
  }
  const { stageOrder, stages } = raw;
  if (!isStringArray(stageOrder) || stageOrder.length === 0) fail('stageOrder must be a non-empty string array');
  if (!isRecord(stages)) fail('stages must be an object');
  const order = stageOrder as string[];
  if (new Set(order).size !== order.length) fail('stageOrder contains duplicate stage ids');
  const stageKeys = Object.keys(stages);
  if (stageKeys.length !== order.length || order.some((id) => !Object.hasOwn(stages, id))) {
    fail('stageOrder and stages must list the same stage ids');
  }
  if (typeof raw.entryStageId !== 'string' || !Object.hasOwn(stages, raw.entryStageId)) {
    fail(`entryStageId '${String(raw.entryStageId)}' does not name a stage`);
  }
  for (const id of order) validateStage(id, stages[id], fail);
  if (!isRecord(raw.assets)) fail('assets must be an object');
  for (const [hash, entry] of Object.entries(raw.assets as Record<string, unknown>)) {
    if (!SHA256_HEX.test(hash)) fail(`asset key '${hash}' is not a lowercase SHA-256 hex digest`);
    if (!isRecord(entry) || entry.hash !== hash) fail(`asset '${hash}' entry is missing or has a mismatched hash`);
    if (typeof entry.kind !== 'string' || !ASSET_KINDS.has(entry.kind)) fail(`asset '${hash}' has unknown kind '${String(entry.kind)}'`);
    if (typeof entry.byteLength !== 'number' || !Number.isSafeInteger(entry.byteLength) || entry.byteLength < 0) {
      fail(`asset '${hash}' byteLength must be a non-negative integer`);
    }
  }
  return raw as unknown as AstrolabeProjectV4;
}

const STAGE_KEYS = ['id', 'name', 'kind', 'metadata', 'environment', 'interior', 'nodes', 'rootOrder', 'children', 'blockSnapshots', 'qrcOverride', 'focusNodeId'] as const;
const PROJECT_KEYS = ['id', 'title', 'author', 'description', 'authoringMode', 'entryStageId', 'stageOrder'] as const;

function pick<T extends object>(obj: T, keys: readonly (keyof T)[]): Partial<T> {
  const out: Partial<T> = {};
  for (const key of keys) if (obj[key] !== undefined) out[key] = obj[key];
  return out;
}

/** Keeps only frozen v4 fields; pre-freeze keys such as assetMode, scenario, poi, anchor, and carried are dropped. */
function freezeProject(p: AstrolabeProjectV4): AstrolabeProjectV4 {
  const stages = Object.fromEntries(p.stageOrder.map((id) => [id, pick(p.stages[id]!, STAGE_KEYS) as StageScene]));
  return { schema: AUTHORING_SCHEMA_VERSION_V4, ...pick(p, PROJECT_KEYS), stages, assets: p.assets } as AstrolabeProjectV4;
}

/** Validates an astrolabe-doc/4 project and drops pre-freeze fields into a fresh clone. */
export function normalizeProjectV4(raw: unknown): AstrolabeProjectV4 {
  return freezeProject(structuredClone(validateProjectV4(raw)));
}

/**
 * Validates an astrolabe-doc/4 project or wraps an in-memory single-stage
 * AstrolabeDocument into a frozen AstrolabeProjectV4.
 * Light radii on in-memory documents are already in meters and are never rescaled.
 */
export function migrateDocumentToV4(
  raw: AstrolabeDocument | AstrolabeProjectV4 | Record<string, unknown>,
): AstrolabeProjectV4 {
  const schema = (raw as { schema?: string }).schema;
  if (schema === AUTHORING_SCHEMA_VERSION_V4) {
    return normalizeProjectV4(raw);
  }
  if (schema !== AUTHORING_SCHEMA_VERSION) {
    throw new Error(`Unsupported document schema '${String(schema)}'`);
  }

  const v3 = sanitizeDocument(raw as AstrolabeDocument);
  const stageId = 'stage-main';
  const focusNodeId = v3.focusNodeId || undefined;
  const assets: Record<string, AssetManifestEntry> = {};
  for (const [key, ref] of Object.entries(v3.assets ?? {})) {
    if (ref?.sha256) {
      assets[ref.sha256] = {
        hash: ref.sha256,
        kind: 'binary',
        byteLength: ref.size,
        mime: ref.mime,
        label: key,
      };
    }
  }

  const mainStage: StageScene = {
    id: stageId,
    name: v3.stage.name || v3.title || 'Main Stage',
    kind: 'dungeon',
    metadata: { ...v3.stage },
    environment: defaultStageEnvironment('dungeon'),
    nodes: v3.nodes,
    rootOrder: [...v3.rootOrder],
    children: { ...v3.children },
    blockSnapshots: v3.blockSnapshots,
    qrcOverride: v3.qrcOverride,
    focusNodeId,
  };

  return freezeProject(validateProjectV4({
    schema: AUTHORING_SCHEMA_VERSION_V4,
    id: v3.id,
    title: v3.title,
    author: v3.author,
    description: v3.description,
    authoringMode: v3.authoringMode,
    entryStageId: stageId,
    stageOrder: [stageId],
    stages: { [stageId]: mainStage },
    assets,
  }));
}
