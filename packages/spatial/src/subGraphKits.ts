import {
  cloneClipboardIntoStage,
  MAX_PAYLOAD_BLOB_BYTES,
  serializeClipboardSubtrees,
  stageAssetKinds,
  verifyPayloadBlob,
  withPayloadBlobs,
  type AstrolabeDocument,
  type ClipboardPayload,
  type DocNode,
  type HistoryOrigin,
  type ProjectStore,
  type Vec3,
} from '@astrolabe/core';
import { base64ToBytes, bytesToBase64 } from './liveBlobSync.ts';

export const KIT_FORMAT = 'astrolabe-kit/1' as const;
export type KitCategory = 'Mechanism' | 'Encounter' | 'Trap' | 'Portal' | 'Custom';

const VALID_CATEGORIES: ReadonlySet<KitCategory> = new Set([
  'Mechanism',
  'Encounter',
  'Trap',
  'Portal',
  'Custom',
]);

export interface AstrolabeKitV1 {
  format: typeof KIT_FORMAT;
  id: string;
  name: string;
  category: KitCategory;
  description: string;
  nodeCount: number;
  payload: ClipboardPayload;
  /** Base64 bytes of the assets the nodes reference, keyed by SHA-256. */
  blobs?: Record<string, string>;
}

export interface BuildKitMeta {
  id?: string;
  name: string;
  category?: KitCategory;
  description?: string;
}

export interface StampKitOptions {
  parentId?: string | null;
  targetStageId?: string;
  origin?: HistoryOrigin;
}

export interface StampKitResult {
  rootIds: string[];
  allNodeIds: string[];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function slugifyKitId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'custom-kit';
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isVec3(val: unknown): val is Vec3 {
  return (
    Array.isArray(val) &&
    val.length === 3 &&
    val.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

function shiftNodePositions(nodes: Record<string, DocNode>, delta: Vec3): void {
  const [dx, dy, dz] = delta;
  for (const node of Object.values(nodes)) {
    node.t = [round3(node.t[0] + dx), round3(node.t[1] + dy), round3(node.t[2] + dz)];
    for (const comp of node.components) {
      if (comp.kind === 'waypointPath') {
        comp.points = comp.points.map((p) => [round3(p[0] + dx), round3(p[1] + dy), round3(p[2] + dz)]);
      }
    }
  }
}

const MAX_KIT_BLOB_BYTES = 2 * MAX_PAYLOAD_BLOB_BYTES;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function decodeKitBlob(hash: string, text: unknown): Uint8Array {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !BASE64.test(text)) {
    throw new Error(`Kit asset '${hash.slice(0, 12)}' is not valid base64.`);
  }
  return base64ToBytes(text);
}

/** Verifies the assets a kit file carries and keeps only the referenced ones. */
function parseKitBlobs(raw: unknown, nodes: Record<string, DocNode>): Record<string, string> | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainRecord(raw)) throw new Error('Kit blobs must be an object.');
  const kinds = stageAssetKinds({ nodes });
  const out: Record<string, string> = {};
  let total = 0;
  for (const [hash, text] of Object.entries(raw)) {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Kit blobs must be keyed by SHA-256 hashes.');
    total += typeof text === 'string' ? (text.length / 4) * 3 : 0;
    if (total > MAX_KIT_BLOB_BYTES) throw new Error('Kit assets exceed the size limit.');
    const kind = kinds.get(hash);
    if (!kind) continue;
    verifyPayloadBlob(hash, decodeKitBlob(hash, text), kind);
    out[hash] = text as string;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Captures the selected subtrees as a portable kit centered around [0, 0, 0]. */
export function buildKitFromSelection(
  doc: AstrolabeDocument,
  selectedIds: readonly string[],
  meta: BuildKitMeta,
  blobSource?: { get(hash: string): Uint8Array | undefined },
): AstrolabeKitV1 {
  const name = meta.name.trim();
  if (!name) throw new Error('Kit name is required.');
  const captured = serializeClipboardSubtrees(doc, selectedIds, 'kit-library');
  const { blobs, ...payload } = blobSource ? withPayloadBlobs(captured, blobSource) : captured;
  if (payload.rootIds.length === 0) {
    throw new Error('Select at least one valid node to save as a kit.');
  }

  let sumX = 0;
  let sumZ = 0;
  let minY = Infinity;
  for (const rootId of payload.rootIds) {
    const root = payload.nodes[rootId]!;
    sumX += root.t[0];
    sumZ += root.t[2];
    if (root.t[1] < minY) minY = root.t[1];
  }
  const count = payload.rootIds.length;
  const anchor: Vec3 = [sumX / count, Number.isFinite(minY) ? minY : 0, sumZ / count];
  shiftNodePositions(payload.nodes, [-anchor[0], -anchor[1], -anchor[2]]);

  const category = meta.category && VALID_CATEGORIES.has(meta.category) ? meta.category : 'Custom';
  const id = meta.id?.trim() ? slugifyKitId(meta.id) : slugifyKitId(name);
  return {
    format: KIT_FORMAT,
    id,
    name,
    category,
    description: (meta.description ?? '').trim() || `Saved sub-graph kit (${Object.keys(payload.nodes).length} nodes).`,
    nodeCount: Object.keys(payload.nodes).length,
    payload,
    ...(blobs ? { blobs: Object.fromEntries(Object.entries(blobs).map(([hash, bytes]) => [hash, bytesToBase64(bytes)])) } : {}),
  };
}

/** Strict boundary parser for `.astrolabe-kit.json` payloads. */
export function parseAstrolabeKitJson(raw: unknown): AstrolabeKitV1 {
  if (!isPlainRecord(raw)) throw new Error('Kit JSON must be an object.');
  if (raw.format !== KIT_FORMAT) {
    throw new Error(`Unsupported kit format: expected '${KIT_FORMAT}'.`);
  }
  if (typeof raw.id !== 'string' || !raw.id.trim()) {
    throw new Error('Kit id must be a non-empty string.');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    throw new Error('Kit name must be a non-empty string.');
  }
  const category = raw.category;
  if (typeof category !== 'string' || !VALID_CATEGORIES.has(category as KitCategory)) {
    throw new Error(`Invalid kit category '${String(category)}'.`);
  }
  const description = typeof raw.description === 'string' ? raw.description : '';

  const payload = raw.payload;
  if (!isPlainRecord(payload) || payload.format !== 'astrolabe-clipboard/1') {
    throw new Error("Kit payload must use format 'astrolabe-clipboard/1'.");
  }
  if (!Array.isArray(payload.rootIds) || payload.rootIds.length === 0 || !payload.rootIds.every((id) => typeof id === 'string' && id.trim().length > 0)) {
    throw new Error('Kit payload.rootIds must be a non-empty array of node IDs.');
  }
  if (!isPlainRecord(payload.nodes) || !isPlainRecord(payload.children)) {
    throw new Error('Kit payload.nodes and payload.children must be objects.');
  }

  for (const [nodeId, nodeVal] of Object.entries(payload.nodes)) {
    if (!isPlainRecord(nodeVal) || typeof nodeVal.id !== 'string' || typeof nodeVal.kind !== 'string' || !isVec3(nodeVal.t)) {
      throw new Error(`Kit node '${nodeId}' is missing valid id, kind, or finite Vec3 position.`);
    }
    if (!Array.isArray(nodeVal.components)) {
      throw new Error(`Kit node '${nodeId}' must have a components array.`);
    }
  }
  for (const rootId of payload.rootIds as string[]) {
    if (!Object.hasOwn(payload.nodes, rootId)) {
      throw new Error(`Kit rootId '${rootId}' is missing from payload.nodes.`);
    }
  }
  for (const [parentId, kids] of Object.entries(payload.children)) {
    if (!Array.isArray(kids) || !kids.every((cid) => typeof cid === 'string')) {
      throw new Error(`Kit children entry '${parentId}' must be an array of strings.`);
    }
  }

  const nodeCount = Object.keys(payload.nodes).length;
  const blobs = parseKitBlobs(raw.blobs, payload.nodes as Record<string, DocNode>);
  const { blobs: _ignored, ...cleanPayload } = payload;
  return {
    format: KIT_FORMAT,
    id: raw.id.trim(),
    name: raw.name.trim(),
    category: category as KitCategory,
    description,
    nodeCount,
    payload: structuredClone(cleanPayload) as unknown as ClipboardPayload,
    ...(blobs ? { blobs } : {}),
  };
}

/** Stamps a kit at anchorPos as one undoable step, remapping all internal node references and link groups. */
export function stampKitIntoStore(
  store: ProjectStore,
  kit: AstrolabeKitV1,
  anchorPos: Vec3,
  opts?: StampKitOptions,
): StampKitResult {
  const shifted = structuredClone(kit.payload);
  shiftNodePositions(shifted.nodes, anchorPos);
  if (kit.blobs) {
    shifted.blobs = Object.fromEntries(Object.entries(kit.blobs).map(([hash, text]) => [hash, decodeKitBlob(hash, text)]));
  }
  const rootIds = cloneClipboardIntoStage(store, shifted, {
    parentId: opts?.parentId,
    targetStageId: opts?.targetStageId,
    origin: opts?.origin,
  });

  const stageId = opts?.targetStageId ?? store.currentStageId;
  const stage = store.snapshot.stages[stageId];
  const allNodeIds: string[] = [];
  const seen = new Set<string>();
  const collect = (id: string) => {
    if (seen.has(id) || !stage || !Object.hasOwn(stage.nodes, id)) return;
    seen.add(id);
    allNodeIds.push(id);
    for (const cid of stage.children[id] ?? []) collect(cid);
  };
  for (const rid of rootIds) collect(rid);
  return { rootIds, allNodeIds };
}

function makeKit(
  id: string,
  name: string,
  category: KitCategory,
  description: string,
  nodes: DocNode[],
): AstrolabeKitV1 {
  const nodeMap: Record<string, DocNode> = {};
  const children: Record<string, string[]> = {};
  for (const n of nodes) {
    nodeMap[n.id] = n;
    children[n.id] = [];
  }
  return {
    format: KIT_FORMAT,
    id,
    name,
    category,
    description,
    nodeCount: nodes.length,
    payload: {
      format: 'astrolabe-clipboard/1',
      sourceStageId: 'kit-library',
      rootIds: nodes.map((n) => n.id),
      nodes: nodeMap,
      children,
    },
  };
}

export const BUNDLED_SUBGRAPH_KITS: readonly AstrolabeKitV1[] = [
  makeKit(
    'lever-gated-door',
    'Lever-Gated Door',
    'Mechanism',
    'Stone lever wired via 0x08 rotate actionLink to a swinging crypt door with door audio.',
    [
      {
        id: 'kit-lever',
        parentId: null,
        name: 'Gate Lever',
        kind: 'prim',
        t: [-1.6, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'prim', shape: 'cylinder', size: [0.35, 1.25, 0.35], textureArchive: 75, textureRecord: 1 },
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x08,
            axis: 4,
            duration: 24,
            magnitude: 512,
            targetNodeId: 'kit-swing-door',
            soundIndex: 6,
            label: 'Pull Gate Lever',
          },
        ],
      },
      {
        id: 'kit-swing-door',
        parentId: null,
        name: 'Swinging Crypt Door',
        kind: 'prim',
        t: [0.8, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'prim',
            shape: 'box',
            size: [1.6, 2.4, 0.25],
            textureArchive: 74,
            textureRecord: 2,
          },
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x08,
            axis: 4,
            duration: 24,
            magnitude: 512,
            soundIndex: 10,
            label: 'Swing Crypt Door',
          },
        ],
      },
    ],
  ),
  makeKit(
    'keyed-chest-encounter',
    'Keyed Chest Encounter',
    'Encounter',
    'Patrolling guard dropping kit-vault-key, locked reliquary chest, and onKeyUsed script rule.',
    [
      {
        id: 'kit-patrol-path',
        parentId: null,
        name: 'Guard Patrol Loop',
        kind: 'waypoint',
        t: [-2, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'waypointPath',
            points: [
              [-2, 0, -2],
              [2, 0, -2],
              [0, 0, 2.2],
            ],
            loop: true,
            waitSec: 1.0,
            speed: 2.2,
          },
        ],
      },
      {
        id: 'kit-vault-guard',
        parentId: null,
        name: 'Vault Warden',
        kind: 'encounter',
        t: [-2, 0, -2],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'encounter',
            enemyId: 146,
            enemyName: 'Guard',
            displayName: 'Vault Warden',
            count: 1,
            levelTier: 3,
            hp: 90,
            behavior: 'guard',
            dropsKeyId: 'kit-vault-key',
            patrolPathId: 'kit-patrol-path',
          },
        ],
      },
      {
        id: 'kit-locked-chest',
        parentId: null,
        name: 'Locked Reliquary',
        kind: 'loot',
        t: [2.2, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'loot',
            containerName: 'Locked Reliquary',
            lootTable: 'artifact',
            keyId: 'kit-vault-key',
            lockLevel: 12,
          },
        ],
      },
      {
        id: 'kit-key-script',
        parentId: null,
        name: 'Reliquary Key Script',
        kind: 'script',
        t: [2.2, 0.2, 1.4],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scriptRule',
            triggerEvent: 'onKeyUsed',
            sourceNodeId: 'kit-locked-chest',
            actions: [{ type: 'message', value: 'The vault reliquary clicks open.' }],
          },
        ],
      },
    ],
  ),
  makeKit(
    'delayed-trap-trigger',
    'Delayed Trap Trigger',
    'Trap',
    'Pressure plate trigger wired to a 2s delayed script rule dropping a sliding portcullis.',
    [
      {
        id: 'kit-trap-plate',
        parentId: null,
        name: 'Pressure Plate',
        kind: 'trigger',
        t: [-1.6, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'trigger',
            shape: 'box',
            halfExtents: [1.4, 1.0, 1.4],
            radius: 1.4,
            action: { kind: 'message', message: 'Stone gears groan overhead...' },
          },
        ],
      },
      {
        id: 'kit-trap-rule',
        parentId: null,
        name: 'Delayed Portcullis Rule',
        kind: 'script',
        t: [0, 0.2, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scriptRule',
            triggerEvent: 'onEnter',
            sourceNodeId: 'kit-trap-plate',
            delaySec: 2.0,
            actions: [
              { type: 'message', value: 'The portcullis slams shut!' },
              { type: 'activate', targetNodeId: 'kit-trap-gate' },
            ],
          },
        ],
      },
      {
        id: 'kit-trap-gate',
        parentId: null,
        name: 'Drop Portcullis',
        kind: 'prim',
        t: [1.8, 2.4, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'prim',
            shape: 'box',
            size: [0.3, 2.4, 2.2],
            textureArchive: 74,
            textureRecord: 3,
          },
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x01,
            axis: 3,
            duration: 18,
            magnitude: 96,
            soundIndex: 26,
            label: 'Drop Portcullis',
          },
        ],
      },
    ],
  ),
  makeKit(
    'arcane-teleporter-pair',
    'Arcane Teleporter Pair',
    'Portal',
    'Classic 0x0E teleport rune pad wired to a 199.20 landing pad with Teleport Hum ambience.',
    [
      {
        id: 'kit-warp-pad',
        parentId: null,
        name: 'Teleport Rune Pad',
        kind: 'prim',
        t: [-4, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'prim',
            shape: 'cylinder',
            size: [1.4, 0.14, 1.4],
            textureArchive: 74,
            textureRecord: 5,
          },
          {
            kind: 'actionLink',
            triggerFlag: 0x02,
            actionFlag: 0x0e,
            axis: 0,
            duration: 0,
            magnitude: 0,
            targetNodeId: 'kit-warp-dest',
            soundIndex: 34,
            label: 'Arcane Teleport',
          },
        ],
      },
      {
        id: 'kit-warp-dest',
        parentId: null,
        name: 'Teleport Landing Pad',
        kind: 'flat',
        t: [4, 0, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'flat',
            textureArchive: 199,
            textureRecord: 20,
            flags: 0,
            magnitude: 0,
            soundIndex: 0,
          },
        ],
      },
      {
        id: 'kit-warp-hum',
        parentId: null,
        name: 'Teleport Hum',
        kind: 'sound',
        t: [-4, 0.2, 0],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'ambientSound',
            soundIndex: 34,
            soundName: 'Teleport Hum',
            radius: 10,
            volume: 0.55,
            loop: true,
          },
        ],
      },
    ],
  ),
];

export function findBundledKit(id: string): AstrolabeKitV1 | undefined {
  return BUNDLED_SUBGRAPH_KITS.find((k) => k.id === id);
}
