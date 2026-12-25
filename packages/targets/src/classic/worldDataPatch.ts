import { canonicalJson, canonicalJsonSha256, type RdbBlockData } from '@astrolabe/core';
import {
  BUNNYFALL_PATCH_FORMAT,
  type BunnyfallBlockPatchJson,
  type DfuRdbBlockJson,
  type PatchCopyRef,
  type PatchOp,
  type PatchPath,
} from './classicTypes.ts';
import { rdbBlockToJson } from './dfuJson.ts';

export type CopySource = (ref: PatchCopyRef) => unknown;

export interface ClassicBlockEntry {
  name: string;
  index: number;
  position?: number;
  data?: RdbBlockData;
  json?: DfuRdbBlockJson;
}

export type ClassicBlockProvider =
  | ((nameOrIndex: string | number) => ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData | undefined)
  | {
      getByName?(name: string): ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData | undefined;
      getByIndex?(index: number): ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData | undefined;
      findByName?(name: string): number | undefined;
      entry?(index: number): { name: string; offset: number };
      readBlock?(index: number): RdbBlockData;
      blocks?:
        | ClassicBlockEntry[]
        | Map<string | number, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>
        | Record<string, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>;
    }
  | Map<string | number, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>
  | Record<string, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>;

const MAX_EDITS = 1500;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isDfuRdbBlockJson(v: unknown): v is DfuRdbBlockJson {
  return isPlainObject(v) && v.Type === 'Rdb' && isPlainObject(v.RdbBlock);
}

function isRdbBlockData(v: unknown): v is RdbBlockData {
  return isPlainObject(v) && Array.isArray(v.modelRefs) && Array.isArray(v.roots);
}

function deepClone<T>(v: T): T {
  if (v === undefined || v === null || typeof v !== 'object') {
    return v;
  }
  return JSON.parse(JSON.stringify(v)) as T;
}

function wherePath(path: PatchPath): string {
  return JSON.stringify(path);
}

function containerOf(root: unknown, path: PatchPath): Record<string, unknown> | unknown[] {
  let node: unknown = root;
  for (let i = 0; i + 1 < path.length; ++i) {
    const step = path[i];
    if (isPlainObject(node) && typeof step === 'string') {
      if (!Object.prototype.hasOwnProperty.call(node, step)) {
        throw new Error(`patch path ${wherePath(path)} does not reach a container`);
      }
      node = node[step];
    } else if (Array.isArray(node) && typeof step === 'number' && Number.isInteger(step)) {
      if (step < 0 || step >= node.length) {
        throw new Error(`patch path ${wherePath(path)} does not reach a container`);
      }
      node = node[step];
    } else {
      throw new Error(`patch path ${wherePath(path)} does not reach a container`);
    }
    if (!isPlainObject(node) && !Array.isArray(node)) {
      throw new Error(`patch path ${wherePath(path)} does not reach a container`);
    }
  }
  if (!isPlainObject(node) && !Array.isArray(node)) {
    throw new Error(`patch path ${wherePath(path)} does not reach a container`);
  }
  return node;
}

/**
 * Applies an array of Bunnyfall WorldDataPatch ops (`s`, `d`, `i`, `r`, `ci`, `cs`)
 * to a JSON document, returning a new patched document.
 */
export function applyPatchOps<T = unknown>(
  inputRoot: T,
  ops: readonly PatchOp[],
  copySource?: CopySource,
): T {
  if (!Array.isArray(ops)) {
    throw new Error('patch ops are not a list');
  }
  let root: unknown = deepClone(inputRoot);

  for (const rawOp of ops) {
    if (
      !Array.isArray(rawOp) ||
      rawOp.length < 2 ||
      typeof rawOp[0] !== 'string' ||
      !Array.isArray(rawOp[1])
    ) {
      throw new Error(`malformed patch op ${JSON.stringify(rawOp)}`);
    }
    let kind: string = rawOp[0];
    const path = rawOp[1] as PatchPath;
    let value: unknown = rawOp.length > 2 ? rawOp[2] : undefined;

    if (kind === 'ci' || kind === 'cs') {
      if (!copySource) {
        throw new Error('patch has a copy op and nothing to copy from');
      }
      value = deepClone(copySource(value as PatchCopyRef));
      kind = kind === 'ci' ? 'i' : 's';
    } else {
      value = deepClone(value);
    }

    if (path.length === 0) {
      if (kind !== 's') {
        throw new Error(`patch op '${kind}' at the root`);
      }
      root = value;
      continue;
    }

    const parent = containerOf(root, path);
    const key = path[path.length - 1];

    if (kind === 's') {
      if (Array.isArray(parent)) {
        if (typeof key !== 'number' || !Number.isInteger(key) || key < 0 || key >= parent.length) {
          throw new Error(`patch set past the end at ${wherePath(path)}`);
        }
        parent[key] = value;
      } else {
        if (typeof key !== 'string') {
          throw new Error(`patch set with a number key on an object at ${wherePath(path)}`);
        }
        parent[key] = value;
      }
    } else if (kind === 'd') {
      if (
        !isPlainObject(parent) ||
        typeof key !== 'string' ||
        !Object.prototype.hasOwnProperty.call(parent, key)
      ) {
        throw new Error(`patch delete of a missing key at ${wherePath(path)}`);
      }
      delete parent[key];
    } else if (kind === 'i') {
      if (
        !Array.isArray(parent) ||
        typeof key !== 'number' ||
        !Number.isInteger(key) ||
        key < 0 ||
        key > parent.length
      ) {
        throw new Error(`patch insert outside the array at ${wherePath(path)}`);
      }
      parent.splice(key, 0, value);
    } else if (kind === 'r') {
      if (
        !Array.isArray(parent) ||
        typeof key !== 'number' ||
        !Number.isInteger(key) ||
        key < 0 ||
        key >= parent.length
      ) {
        throw new Error(`patch remove outside the array at ${wherePath(path)}`);
      }
      parent.splice(key, 1);
    } else {
      throw new Error(`unknown patch op '${kind}'`);
    }
  }

  return root as T;
}

function jsLength(value: unknown): number {
  return JSON.stringify(value).length;
}

/**
 * Myers' O((N+M)D) shortest edit script over element identity:
 * returns matched [indexA, indexB] pairs in order, or null past MAX_EDITS.
 */
function lcsPairs(ka: string[], kb: string[]): Array<[number, number]> | null {
  const n = ka.length;
  const m = kb.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = false;

  for (let d = 0; d <= max && !found; ++d) {
    if (d > MAX_EDITS) {
      return null;
    }
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!)
          ? v[off + k + 1]!
          : v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && ka[x] === kb[y]) {
        ++x;
        ++y;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }

  const pairs: Array<[number, number]> = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; --d) {
    const vv = trace[d]!;
    const k = x - y;
    const prevK =
      k === -d || (k !== d && vv[off + k - 1]! < vv[off + k + 1]!) ? k + 1 : k - 1;
    const prevX = vv[off + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      --x;
      --y;
      pairs.push([x, y]);
    }
    if (d > 0) {
      x = prevX;
      y = prevY;
    }
  }
  pairs.reverse();
  return pairs;
}

function diffArrayLcs(
  a: unknown[],
  b: unknown[],
  ka: string[],
  kb: string[],
  path: PatchPath,
  ops: PatchOp[],
): void {
  const pairs = lcsPairs(ka, kb) ?? [];
  pairs.push([a.length, b.length]);

  interface Hunk {
    a0: number;
    a1: number;
    b0: number;
    b1: number;
  }
  const hunks: Hunk[] = [];
  let pa = 0;
  let pb = 0;
  for (const [ia, ib] of pairs) {
    if (ia > pa || ib > pb) {
      hunks.push({ a0: pa, a1: ia, b0: pb, b1: ib });
    }
    pa = ia + 1;
    pb = ib + 1;
  }

  // Right to left so every index an op names is still the document's.
  for (let hi = hunks.length - 1; hi >= 0; --hi) {
    const h = hunks[hi]!;
    const k = h.a1 - h.a0;
    const mm = h.b1 - h.b0;
    const paired = Math.min(k, mm);
    for (let t = 0; t < paired; ++t) {
      const sub: PatchOp[] = [];
      diffInto(a[h.a0 + t], b[h.b0 + t], [...path, h.a0 + t], sub);
      const whole: PatchOp = ['s', [...path, h.a0 + t], b[h.b0 + t]];
      if (jsLength(sub) < jsLength(whole)) {
        for (const op of sub) {
          ops.push(op);
        }
      } else {
        ops.push(whole);
      }
    }
    for (let t = k - 1; t >= paired; --t) {
      ops.push(['r', [...path, h.a0 + t]]);
    }
    for (let t = paired; t < mm; ++t) {
      ops.push(['i', [...path, h.a0 + t], b[h.b0 + t]]);
    }
  }
}

function diffArray(a: unknown[], b: unknown[], path: PatchPath, ops: PatchOp[]): void {
  const ka = a.map((e) => canonicalJson(e));
  const kb = b.map((e) => canonicalJson(e));
  if (a.length === b.length) {
    const positional: PatchOp[] = [];
    for (let i = 0; i < a.length; ++i) {
      if (ka[i] !== kb[i]) {
        diffInto(a[i], b[i], [...path, i], positional);
      }
    }
    const lcs: PatchOp[] = [];
    diffArrayLcs(a, b, ka, kb, path, lcs);
    const chosen = jsLength(positional) <= jsLength(lcs) ? positional : lcs;
    for (const op of chosen) {
      ops.push(op);
    }
    return;
  }
  diffArrayLcs(a, b, ka, kb, path, ops);
}

function diffInto(a: unknown, b: unknown, path: PatchPath, ops: PatchOp[]): void {
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    for (const k of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) {
        ops.push(['d', [...path, k]]);
      }
    }
    for (const k of bKeys) {
      if (!Object.prototype.hasOwnProperty.call(a, k)) {
        ops.push(['s', [...path, k], b[k]]);
      } else {
        diffInto(a[k], b[k], [...path, k], ops);
      }
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    diffArray(a, b, path, ops);
    return;
  }
  if (canonicalJson(a) !== canonicalJson(b)) {
    ops.push(['s', path, b]);
  }
}

/**
 * Computes a minimal Bunnyfall WorldDataPatch op list transforming `from` into `to`
 * using Myers O((N+M)D) LCS array diffing and recursive object diffing.
 */
export function diffJson(from: unknown, to: unknown): PatchOp[] {
  const ops: PatchOp[] = [];
  diffInto(from, to, [], ops);
  return ops;
}

/**
 * Resolves a classic block from a `ClassicBlockProvider` or direct `DfuRdbBlockJson`.
 */
export function resolveClassicBlockJson(
  provider: ClassicBlockProvider | DfuRdbBlockJson,
  key: string | number,
): DfuRdbBlockJson {
  if (isDfuRdbBlockJson(provider)) {
    return provider;
  }

  const normalizeResolved = (
    raw: ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData | undefined,
    fallbackKey: string | number,
  ): DfuRdbBlockJson | undefined => {
    if (!raw) return undefined;
    if (isDfuRdbBlockJson(raw)) return raw;
    if (isRdbBlockData(raw)) {
      const name = typeof fallbackKey === 'string' ? fallbackKey : 'N0000000.RDB';
      const index = typeof fallbackKey === 'number' ? fallbackKey : 0;
      return rdbBlockToJson(raw, name, index, 0);
    }
    if (raw.json) return raw.json;
    if (raw.data) {
      return rdbBlockToJson(raw.data, raw.name, raw.index, raw.position ?? 0);
    }
    return undefined;
  };

  if (typeof provider === 'function') {
    const res = normalizeResolved(provider(key), key);
    if (res) return res;
  } else if (provider instanceof Map) {
    const res = normalizeResolved(provider.get(key), key);
    if (res) return res;
    for (const val of provider.values()) {
      if (isDfuRdbBlockJson(val)) {
        if ((typeof key === 'string' && val.Name === key) || (typeof key === 'number' && val.Index === key)) {
          return val;
        }
      } else if (!isRdbBlockData(val)) {
        if ((typeof key === 'string' && val.name === key) || (typeof key === 'number' && val.index === key)) {
          const norm = normalizeResolved(val, key);
          if (norm) return norm;
        }
      }
    }
  } else if (isPlainObject(provider)) {
    const p = provider as {
      getByName?(name: string): ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData | undefined;
      getByIndex?(index: number): ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData | undefined;
      findByName?(name: string): number | undefined;
      entry?(index: number): { name: string; offset: number };
      readBlock?(index: number): RdbBlockData;
      blocks?:
        | ClassicBlockEntry[]
        | Map<string | number, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>
        | Record<string, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>;
    };

    if (typeof key === 'string' && typeof p.getByName === 'function') {
      const res = normalizeResolved(p.getByName(key), key);
      if (res) return res;
    }
    if (typeof key === 'number' && typeof p.getByIndex === 'function') {
      const res = normalizeResolved(p.getByIndex(key), key);
      if (res) return res;
    }
    if (typeof p.entry === 'function' && typeof p.readBlock === 'function') {
      const idx = typeof key === 'number' ? key : typeof p.findByName === 'function' ? p.findByName(key) : undefined;
      if (idx !== undefined) {
        const entry = p.entry(idx);
        const block = p.readBlock(idx);
        return rdbBlockToJson(block, entry.name, idx, entry.offset);
      }
    }
    if (p.blocks) {
      if (Array.isArray(p.blocks)) {
        const found = p.blocks.find((b) =>
          typeof key === 'number' ? b.index === key : b.name === key,
        );
        const res = normalizeResolved(found, key);
        if (res) return res;
      } else {
        return resolveClassicBlockJson(p.blocks, key);
      }
    }
    const record = provider as Record<string, ClassicBlockEntry | DfuRdbBlockJson | RdbBlockData>;
    if (typeof key === 'string' && Object.prototype.hasOwnProperty.call(record, key)) {
      const res = normalizeResolved(record[key], key);
      if (res) return res;
    }
    for (const [k, val] of Object.entries(record)) {
      if (isDfuRdbBlockJson(val)) {
        if ((typeof key === 'string' && val.Name === key) || (typeof key === 'number' && val.Index === key)) {
          return val;
        }
      } else if (isPlainObject(val) && !isRdbBlockData(val)) {
        const entry = val as unknown as ClassicBlockEntry;
        if ((typeof key === 'string' && entry.name === key) || (typeof key === 'number' && entry.index === key)) {
          const norm = normalizeResolved(entry, k);
          if (norm) return norm;
        }
      }
    }
  }

  throw new Error(`Classic RDB block '${String(key)}' not found in provider`);
}

/**
 * Rebuilds a full `DfuRdbBlockJson` from a `BunnyfallBlockPatchJson` and a classic block provider (or base block JSON).
 */
export function rebuildBlockPatch(
  patch: BunnyfallBlockPatchJson,
  providerOrBase: ClassicBlockProvider | DfuRdbBlockJson,
): DfuRdbBlockJson {
  if (!isPlainObject(patch) || patch.format !== BUNNYFALL_PATCH_FORMAT) {
    throw new Error(`not a ${BUNNYFALL_PATCH_FORMAT}`);
  }
  const rebuilds = typeof patch.rebuilds === 'string' ? patch.rebuilds : '?';
  const base = patch.base;
  if (!isPlainObject(base) || base.kind !== 'block') {
    throw new Error(`${rebuilds}: only block patches are supported`);
  }
  const baseName = typeof base.block === 'string' ? base.block : '';
  const baseIndex = typeof base.index === 'number' ? base.index : -1;

  let start: DfuRdbBlockJson;
  try {
    start = resolveClassicBlockJson(providerOrBase, baseIndex >= 0 ? baseIndex : baseName);
  } catch {
    start = resolveClassicBlockJson(providerOrBase, baseName);
  }

  if (start.Name !== baseName) {
    throw new Error(
      `${rebuilds} wants ${baseName} at block ${baseIndex}, provider has ${start.Name}`,
    );
  }
  if (!baseName.endsWith('.RDB')) {
    throw new Error(`${baseName} is not a dungeon block (only RDB blocks are supported)`);
  }

  const classicCache = new Map<number, DfuRdbBlockJson>();
  const source: CopySource = (ref: PatchCopyRef) => {
    const idx = typeof ref?.block === 'number' ? ref.block : -1;
    let blockJson = classicCache.get(idx);
    if (!blockJson) {
      blockJson = resolveClassicBlockJson(providerOrBase, idx);
      classicCache.set(idx, blockJson);
    }
    let node: unknown = blockJson;
    const path = Array.isArray(ref?.path) ? ref.path : [];
    for (const step of path) {
      if (isPlainObject(node) && typeof step === 'string' && Object.prototype.hasOwnProperty.call(node, step)) {
        node = node[step];
      } else if (
        Array.isArray(node) &&
        typeof step === 'number' &&
        Number.isInteger(step) &&
        step >= 0 &&
        step < node.length
      ) {
        node = node[step];
      } else {
        throw new Error(`copy source ${JSON.stringify(ref)} not found`);
      }
    }
    return node;
  };

  try {
    return applyPatchOps(start, patch.ops, source);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${rebuilds}: ${msg}`);
  }
}

/**
 * Creates a verified `BunnyfallBlockPatchJson` from a classic base block and an edited `DfuRdbBlockJson`.
 * Supports either `(provider, baseIndexOrName, edited, rebuilds?)` or `(baseBlockJson, edited, rebuilds?, baseIndex?)`.
 */
export async function makeBlockPatch(
  providerOrBase: ClassicBlockProvider | DfuRdbBlockJson,
  baseKeyOrEdited: number | string | DfuRdbBlockJson,
  editedOrRebuilds?: DfuRdbBlockJson | string,
  rebuildsOrBaseIndex?: string | number,
): Promise<BunnyfallBlockPatchJson> {
  let base: DfuRdbBlockJson;
  let edited: DfuRdbBlockJson;
  let rebuilds: string;
  let baseIndex: number;

  if (isDfuRdbBlockJson(providerOrBase) && isDfuRdbBlockJson(baseKeyOrEdited)) {
    base = providerOrBase;
    edited = baseKeyOrEdited;
    rebuilds = typeof editedOrRebuilds === 'string' ? editedOrRebuilds : `${edited.Name}.json`;
    baseIndex = typeof rebuildsOrBaseIndex === 'number' ? rebuildsOrBaseIndex : base.Index;
  } else {
    const key = baseKeyOrEdited as number | string;
    base = resolveClassicBlockJson(providerOrBase, key);
    edited = editedOrRebuilds as DfuRdbBlockJson;
    rebuilds =
      typeof rebuildsOrBaseIndex === 'string' ? rebuildsOrBaseIndex : `${edited.Name}.json`;
    baseIndex = typeof key === 'number' ? key : base.Index;
  }

  if (!base.Name.endsWith('.RDB')) {
    throw new Error(`${base.Name} is not a dungeon block (only RDB blocks are supported)`);
  }

  const patch: BunnyfallBlockPatchJson = {
    format: BUNNYFALL_PATCH_FORMAT,
    rebuilds,
    base: {
      kind: 'block',
      block: base.Name,
      index: baseIndex,
    },
    sha256: await canonicalJsonSha256(edited),
    ops: diffJson(base, edited),
  };

  const rebuilt = rebuildBlockPatch(patch, base);
  if ((await canonicalJsonSha256(rebuilt)) !== patch.sha256) {
    throw new Error('the patch does not rebuild the block it was made from');
  }

  return patch;
}
