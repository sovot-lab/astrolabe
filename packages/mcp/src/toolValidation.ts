import type {
  FlatComponent,
  PoimMeshComponent,
  PrimShape,
  StageFog,
  Vec3,
} from '@astrolabe/core';
import type { AuthoringToolHost } from './authoringToolHost.ts';

export const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
export const PRIM_SHAPES = new Set(['box', 'cylinder', 'wedge', 'prism', 'cone', 'archway']);
export const PIN_MODES = new Set(['set', 'hide', 'detach', 'adopt']);
const STAGE_FOG_MODES = new Set<StageFog['mode']>(['off', 'linear', 'exp', 'exp2']);

export function parseFogOverride(raw: unknown, label: string): StageFog {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: expected object or null`);
  }
  const mode = requireEnum<StageFog['mode']>(raw.mode, STAGE_FOG_MODES, `${label}.mode`);
  const colorArr = requireTuple(raw.color, 3, `${label}.color`, { min: 0, max: 1 });
  const start = requireFinite(raw.start, `${label}.start`, 0);
  const end = requireFinite(raw.end, `${label}.end`, 0);
  const density = requireFinite(raw.density, `${label}.density`, 0);
  if (typeof raw.excludeSky !== 'boolean') {
    throw new Error(`Invalid ${label}.excludeSky: expected boolean`);
  }
  return {
    mode,
    color: [colorArr[0]!, colorArr[1]!, colorArr[2]!],
    start,
    end,
    density,
    excludeSky: raw.excludeSky,
  };
}

export function requireTuple(v: unknown, length: number, label: string, opts?: { min?: number; max?: number; positive?: boolean }): number[] {
  if (!Array.isArray(v) || v.length !== length) {
    throw new Error(`Invalid ${label}: expected array of ${length} numbers`);
  }
  return v.map((entry, idx) => {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) {
      throw new Error(`Invalid ${label}[${idx}]: expected finite number`);
    }
    if (opts?.positive && entry <= 0) {
      throw new Error(`Invalid ${label}[${idx}]: expected positive number`);
    }
    if (opts?.min !== undefined && entry < opts.min) {
      throw new Error(`Invalid ${label}[${idx}]: expected number >= ${opts.min}`);
    }
    if (opts?.max !== undefined && entry > opts.max) {
      throw new Error(`Invalid ${label}[${idx}]: expected number <= ${opts.max}`);
    }
    return entry;
  });
}

export function decodeBase64Bytes(raw: string): Uint8Array {
  const cleaned = raw.trim().replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('Invalid GLB base64 data: expected non-empty base64 string');
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) {
    throw new Error('Invalid GLB base64 data: malformed base64 encoding');
  }
  const buf = Buffer.from(cleaned, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

export function parseMaterialOverrides(
  raw: unknown,
): NonNullable<PoimMeshComponent['materialOverrides']> {
  if (!isPlainObject(raw)) {
    throw new Error('Invalid materialOverrides: expected plain object or null');
  }
  const out: NonNullable<PoimMeshComponent['materialOverrides']> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^\d+$/.test(k)) {
      throw new Error(`Invalid materialOverrides key '${k}': expected non-negative integer`);
    }
    if (!isPlainObject(v)) {
      throw new Error(`Invalid materialOverrides.${k}: expected object`);
    }
    const entry: NonNullable<PoimMeshComponent['materialOverrides']>[number] = {};
    if (v.tint !== undefined) {
      const tint = requireTuple(v.tint, 3, `materialOverrides.${k}.tint`, { min: 0, max: 1 });
      entry.tint = [tint[0]!, tint[1]!, tint[2]!];
    }
    if (v.alpha !== undefined) {
      const alpha = requireFinite(v.alpha, `materialOverrides.${k}.alpha`, 0);
      if (alpha > 1) throw new Error(`Invalid materialOverrides.${k}.alpha: expected number <= 1`);
      entry.alpha = alpha;
    }
    if (v.emissive !== undefined) {
      entry.emissive = requireFinite(v.emissive, `materialOverrides.${k}.emissive`, 0);
    }
    if (v.textureSha !== undefined) {
      if (typeof v.textureSha !== 'string' || !SHA256_HEX_RE.test(v.textureSha)) {
        throw new Error(`Invalid materialOverrides.${k}.textureSha: expected lowercase 64-char SHA-256 hex string`);
      }
      entry.textureSha = v.textureSha;
    }
    if (v.textureArchive !== undefined) {
      const archive = requireInt(v.textureArchive, `materialOverrides.${k}.textureArchive`, 0);
      if (archive > 510) {
        throw new Error(`Invalid materialOverrides.${k}.textureArchive: expected integer in [0, 510]`);
      }
      entry.textureArchive = archive;
    }
    if (v.textureRecord !== undefined) {
      const record = requireInt(v.textureRecord, `materialOverrides.${k}.textureRecord`, 0);
      if (record > 255) {
        throw new Error(`Invalid materialOverrides.${k}.textureRecord: expected integer in [0, 255]`);
      }
      entry.textureRecord = record;
    }
    out[Number(k)] = entry;
  }
  return out;
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

export function requireInt(v: unknown, label: string, min?: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || (min !== undefined && v < min)) {
    throw new Error(`Invalid ${label}: expected integer${min !== undefined ? ` >= ${min}` : ''}`);
  }
  return v;
}

export function requireFinite(v: unknown, label: string, min?: number, strictMin = false): number {
  if (
    typeof v !== 'number' ||
    !Number.isFinite(v) ||
    (min !== undefined && (strictMin ? v <= min : v < min))
  ) {
    throw new Error(`Invalid ${label}: expected finite number${min !== undefined ? ` ${strictMin ? '>' : '>='} ${min}` : ''}`);
  }
  return v;
}

export function requireEnum<T extends string>(v: unknown, allowed: ReadonlySet<string>, label: string): T {
  if (typeof v !== 'string' || !allowed.has(v)) {
    throw new Error(`Invalid ${label} '${String(v)}'; expected one of ${[...allowed].join(', ')}`);
  }
  return v as T;
}

export function requireNonEmptyString(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) {
    throw new Error(`Invalid ${label}: expected non-empty string`);
  }
  return v.trim();
}

export function optionalStringOrClear(v: unknown, label: string): string | undefined {
  if (v === null) return undefined;
  if (typeof v !== 'string') throw new Error(`Invalid ${label}: expected string or null`);
  const trimmed = v.trim();
  return trimmed ? trimmed : undefined;
}

export function primFields(host: AuthoringToolHost, args: Record<string, unknown>) {
  const out: { shape?: PrimShape; hollow?: number; twist?: number; taper?: [number, number]; size?: [number, number, number] } = {};
  if (args.shape !== undefined) out.shape = requireEnum<PrimShape>(args.shape, PRIM_SHAPES, 'shape');
  if (args.hollow !== undefined) {
    out.hollow = requireFinite(args.hollow, 'hollow', 0);
    if (out.hollow > 0.85) throw new Error('Invalid hollow: expected finite number <= 0.85');
  }
  if (args.twist !== undefined) out.twist = requireFinite(args.twist, 'twist');
  if (args.taper !== undefined) out.taper = requireTuple(args.taper, 2, 'taper', { min: -0.8, max: 0.8 }) as [number, number];
  if (args.size !== undefined) out.size = host.requireVec3(args.size, 'size', true);
  return out;
}

export function requireNodeIds(raw: unknown, label = 'nodeIds'): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`${label} must be a non-empty array of node ID strings`);
  }
  return raw.map((id, idx) => requireNonEmptyString(id, `${label}[${idx}]`));
}

export function requireBool(v: unknown, label: string): boolean {
  if (typeof v !== 'boolean') throw new Error(`Invalid ${label}: expected boolean`);
  return v;
}

export function requireIntIn(v: unknown, label: string, min: number, max: number): number {
  const n = requireInt(v, label, min);
  if (n > max) throw new Error(`Invalid ${label}: expected integer <= ${max}`);
  return n;
}

export function requirePair(v: unknown, label: string, opts?: { nonZero?: boolean; maxAbs?: number }): [number, number] {
  if (!Array.isArray(v) || v.length !== 2) throw new Error(`Invalid ${label}: expected a 2-number array`);
  const out = [requireFinite(v[0], `${label}[0]`), requireFinite(v[1], `${label}[1]`)] as [number, number];
  for (const n of out) {
    if (opts?.nonZero && n === 0) throw new Error(`Invalid ${label}: values must be non-zero`);
    if (opts?.maxAbs !== undefined && Math.abs(n) > opts.maxAbs) throw new Error(`Invalid ${label}: |value| must be <= ${opts.maxAbs}`);
  }
  return out;
}

export function requireVec3List(v: unknown, label: string, minCount: number): Vec3[] {
  if (!Array.isArray(v) || v.length < minCount) throw new Error(`Invalid ${label}: expected at least ${minCount} [x, y, z] points`);
  return v.map((p, i) => {
    if (!Array.isArray(p) || p.length !== 3) throw new Error(`Invalid ${label}[${i}]: expected [x, y, z]`);
    return [requireFinite(p[0], `${label}[${i}][0]`), requireFinite(p[1], `${label}[${i}][1]`), requireFinite(p[2], `${label}[${i}][2]`)] as Vec3;
  });
}

export function textureIndices(next: { textureArchive: number; textureRecord: number }, patch: Record<string, unknown>): void {
  if (patch.textureArchive !== undefined) next.textureArchive = requireIntIn(patch.textureArchive, 'textureArchive', 0, 510);
  if (patch.textureRecord !== undefined) next.textureRecord = requireIntIn(patch.textureRecord, 'textureRecord', 0, 255);
}

export function optionalInt(v: unknown, label: string, min?: number, max?: number): number | undefined {
  if (v === null) return undefined;
  const n = requireInt(v, label, min);
  if (max !== undefined && n > max) throw new Error(`Invalid ${label}: expected integer <= ${max}`);
  return n;
}

export function requireIdList(raw: unknown, label: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4096) throw new Error(`${label} must be a non-empty array of up to 4096 node ID strings`);
  return [...new Set(raw.map((id, i) => requireNonEmptyString(id, `${label}[${i}]`)))];
}

type ConditionalLineEntry = NonNullable<NonNullable<FlatComponent['npcProfile']>['conditionalLines']>[number];

/** Validates NPC conditional lines; an empty or null condition id is left off. */
export function parseConditionalLines(raw: unknown): ConditionalLineEntry[] {
  if (!Array.isArray(raw)) throw new Error('conditionalLines must be an array');
  return raw.map((entry, idx) => {
    if (!isPlainObject(entry)) throw new Error(`conditionalLines[${idx}] must be an object`);
    if (!Array.isArray(entry.lines)) throw new Error(`conditionalLines[${idx}].lines must be an array of strings`);
    const lines = entry.lines.map((line, lineIdx) => {
      if (typeof line !== 'string') throw new Error(`conditionalLines[${idx}].lines[${lineIdx}] must be a string`);
      return line;
    });
    const out: ConditionalLineEntry = { lines };
    for (const key of ['whenKeyId', 'whenBeatId', 'whenKilledId'] as const) {
      if (entry[key] === undefined) continue;
      const val = optionalStringOrClear(entry[key], `conditionalLines[${idx}].${key}`);
      if (val) out[key] = val;
    }
    return out;
  });
}
