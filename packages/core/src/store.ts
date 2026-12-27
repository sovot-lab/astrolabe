import { clamp, finiteOr } from './math.ts';
import { normalizeQuat } from './transforms.ts';
import {
  type AstrolabeDocument,
  type ClassicObjectSnapshot,
  type ClassicPinComponent,
  type DocComponent,
  type DocNode,
  type Vec3,
} from './schema.ts';

export function sanitizeVec3(v: unknown, minVal: number, maxVal: number, fallback = 0): Vec3 {
  const arr = Array.isArray(v) ? v : [fallback, fallback, fallback];
  return [
    clamp(finiteOr(Number(arr[0]), fallback), minVal, maxVal),
    clamp(finiteOr(Number(arr[1]), fallback), minVal, maxVal),
    clamp(finiteOr(Number(arr[2]), fallback), minVal, maxVal),
  ];
}

export function resolveBlockSnapshot(
  doc: Pick<AstrolabeDocument, 'blockSnapshots'>,
  pin: Pick<ClassicPinComponent, 'blockName' | 'snapshotKey'>,
): ClassicObjectSnapshot | undefined {
  const table = doc.blockSnapshots;
  if (table) {
    if (pin.snapshotKey && table[pin.snapshotKey]) return table[pin.snapshotKey];
    if (table[pin.blockName]) return table[pin.blockName];
  }
  return undefined;
}

export function sanitizeNode(node: DocNode): DocNode {
  const copy = structuredClone(node);
  copy.t = sanitizeVec3(copy.t, -10000, 10000, 0);
  copy.r = sanitizeVec3(copy.r, -65536, 65536, 0);
  const comps = Array.isArray(copy.components) ? copy.components : [];
  const wideScale =
    copy.kind === 'poim' ||
    copy.kind === 'prim' ||
    copy.kind === 'mesh' ||
    comps.some((c) => c.kind === 'poimMesh' || c.kind === 'prim' || c.kind === 'mesh');
  copy.s = sanitizeVec3(copy.s, wideScale ? 0.001 : 0.05, wideScale ? 1000 : 100, 1);
  if (copy.q !== undefined) {
    const unit = normalizeQuat(copy.q);
    if (unit) copy.q = unit;
    else delete copy.q;
  }
  copy.components = comps.map((c): DocComponent => {
    if (c.kind === 'prim') {
      return {
        ...c,
        size: sanitizeVec3(c.size, 0.05, 500, 1),
        hollow: c.hollow !== undefined ? clamp(finiteOr(c.hollow, 0), 0, 0.85) : undefined,
        twist: c.twist !== undefined ? clamp(finiteOr(c.twist, 0), -720, 720) : undefined,
        taper: c.taper ? [clamp(finiteOr(c.taper[0], 0), -0.8, 0.8), clamp(finiteOr(c.taper[1], 0), -0.8, 0.8)] : undefined,
        shear: c.shear ? [clamp(finiteOr(c.shear[0], 0), -1, 1), clamp(finiteOr(c.shear[1], 0), -1, 1)] : undefined,
        slice: c.slice ? [clamp(finiteOr(c.slice[0], 0), 0, 360), clamp(finiteOr(c.slice[1], 360), 0, 360)] : undefined,
      };
    }
    if (c.kind === 'encounter') {
      const dMin = c.damageMin !== undefined ? Math.max(0, Math.round(finiteOr(c.damageMin, 4))) : undefined;
      const dMax = c.damageMax !== undefined ? Math.max(dMin ?? 0, Math.round(finiteOr(c.damageMax, dMin ?? 10))) : undefined;
      return {
        ...c,
        enemyId: Math.max(0, Math.round(finiteOr(c.enemyId, 134))),
        count: Math.max(1, Math.round(finiteOr(c.count, 1))),
        levelTier: Math.max(1, Math.round(finiteOr(c.levelTier, 1))),
        hp: c.hp !== undefined ? Math.max(1, Math.round(finiteOr(c.hp, 40))) : undefined,
        damageMin: dMin,
        damageMax: dMax,
        speed: c.speed !== undefined ? clamp(finiteOr(c.speed, 2.2), 0.2, 20) : undefined,
        aggroRadius: c.aggroRadius !== undefined ? clamp(finiteOr(c.aggroRadius, 10), 1, 120) : undefined,
        dropsGold: c.dropsGold !== undefined ? Math.max(0, Math.round(finiteOr(c.dropsGold, 0))) : undefined,
      };
    }
    if (c.kind === 'flat' && c.npcProfile) {
      const prof = c.npcProfile;
      const dialogueNodes = prof.dialogueNodes?.map((dn) => ({
        ...dn,
        choices: dn.choices.map((ch) => ({
          ...ch,
          ...(ch.grantGold !== undefined ? { grantGold: Math.max(0, Math.round(finiteOr(ch.grantGold, 0))) } : {}),
          ...(ch.takeGold !== undefined ? { takeGold: Math.max(0, Math.round(finiteOr(ch.takeGold, 0))) } : {}),
        })),
      }));
      const shopProfile = prof.shopProfile
        ? {
            ...prof.shopProfile,
            stock: Array.isArray(prof.shopProfile.stock)
              ? prof.shopProfile.stock.map((item) => ({
                  ...item,
                  priceGold: Math.max(0, Math.round(finiteOr(item.priceGold, 0))),
                  ...(item.stockCount !== undefined ? { stockCount: Math.max(1, Math.round(finiteOr(item.stockCount, 1))) } : {}),
                }))
              : [],
          }
        : undefined;
      return {
        ...c,
        npcProfile: {
          ...prof,
          ...(dialogueNodes !== undefined ? { dialogueNodes } : {}),
          ...(shopProfile !== undefined ? { shopProfile } : {}),
        },
      };
    }
    if (c.kind === 'loot' && c.grantsGold !== undefined) {
      return { ...c, grantsGold: Math.max(0, Math.round(finiteOr(c.grantsGold, 0))) };
    }
    if (c.kind === 'waypointPath') {
      const pts = Array.isArray(c.points) ? c.points.map((p) => sanitizeVec3(p, -10000, 10000, 0)) : [];
      return {
        ...c,
        points: pts,
        loop: Boolean(c.loop),
        waitSec: Math.max(0, finiteOr(c.waitSec, 0.5)),
        speed: clamp(finiteOr(c.speed, 2.2), 0.2, 20),
      };
    }
    if (c.kind === 'scriptRule') {
      return { ...c, actions: Array.isArray(c.actions) ? c.actions : [] };
    }
    if (c.kind === 'actionLink') {
      return {
        ...c,
        duration: Math.max(0, Math.round(finiteOr(c.duration, 0))),
        magnitude: Math.round(finiteOr(c.magnitude, 0)),
        lockLevel: c.lockLevel !== undefined ? Math.max(0, Math.round(finiteOr(c.lockLevel, 0))) : undefined,
      };
    }
    return c;
  });
  return copy;
}

export function shallowEnvelope(doc: AstrolabeDocument): AstrolabeDocument {
  return {
    ...doc,
    stage: { ...doc.stage },
    nodes: { ...doc.nodes },
    rootOrder: [...doc.rootOrder],
    children: { ...doc.children },
    blockSnapshots: doc.blockSnapshots,
    assets: { ...doc.assets },
  };
}

export function nodeUnchanged(a: DocNode | undefined, b: DocNode | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (
    a.id !== b.id || a.parentId !== b.parentId || a.name !== b.name || a.kind !== b.kind ||
    a.visible !== b.visible || a.locked !== b.locked || a.linkGroupId !== b.linkGroupId ||
    a.t[0] !== b.t[0] || a.t[1] !== b.t[1] || a.t[2] !== b.t[2] ||
    a.r[0] !== b.r[0] || a.r[1] !== b.r[1] || a.r[2] !== b.r[2] ||
    a.s[0] !== b.s[0] || a.s[1] !== b.s[1] || a.s[2] !== b.s[2] ||
    a.components.length !== b.components.length
  ) {
    return false;
  }
  return canonicalJson(a) === canonicalJson(b);
}

export function sanitizeDocument(doc: AstrolabeDocument): AstrolabeDocument {
  const next = shallowEnvelope(doc);
  for (const id of Object.keys(next.nodes)) {
    if (next.nodes[id]) next.nodes[id] = sanitizeNode(next.nodes[id]!);
  }
  return next;
}

/** Clones document nodes and metadata while sharing immutable blockSnapshots by reference. */
export function cloneDocument(doc: AstrolabeDocument): AstrolabeDocument {
  const next = shallowEnvelope(doc);
  if (doc.blockSnapshots) {
    next.blockSnapshots = { ...doc.blockSnapshots };
  }
  for (const id of Object.keys(doc.nodes)) {
    if (doc.nodes[id]) next.nodes[id] = structuredClone(doc.nodes[id]!);
  }
  for (const id of Object.keys(doc.children)) {
    if (doc.children[id]) next.children[id] = [...doc.children[id]!];
  }
  return next;
}

/** Deterministic sorted-key JSON serialization for hashing and diff checks. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const entries: string[] = [];
  for (const key of Object.keys(record).sort()) {
    const val = record[key];
    if (val !== undefined) entries.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
  }
  return `{${entries.join(',')}}`;
}

/** Computes lowercase hex SHA-256 over bytes using WebCrypto. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('crypto.subtle is required for SHA-256 hashing');
  const view = new Uint8Array(await subtle.digest('SHA-256', bytes as BufferSource));
  let hex = '';
  for (let i = 0; i < view.length; i++) hex += view[i]!.toString(16).padStart(2, '0');
  return hex;
}

export async function canonicalJsonSha256(value: unknown): Promise<string> {
  return sha256Hex(new TextEncoder().encode(canonicalJson(value)));
}

export function listDescendants(doc: AstrolabeDocument, rootId: string): DocNode[] {
  const out: DocNode[] = [];
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
    if (!node) return;
    out.push(node);
    for (const child of doc.children[id] ?? []) {
      visit(child);
    }
  };
  visit(rootId);
  return out;
}

export function listAllNodes(doc: AstrolabeDocument): DocNode[] {
  const out: DocNode[] = [];
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visited.has(id)) return;
    visited.add(id);
    const node = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
    if (!node) return;
    out.push(node);
    for (const child of doc.children[id] ?? []) {
      visit(child);
    }
  };
  for (const rootId of doc.rootOrder) {
    visit(rootId);
  }
  for (const orphanId of Object.keys(doc.nodes)) {
    if (!visited.has(orphanId)) {
      visit(orphanId);
    }
  }
  return out;
}
