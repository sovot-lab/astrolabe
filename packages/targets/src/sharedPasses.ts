import {
  buildPrimMesh,
  canonicalJsonSha256,
  cloneDocument,
  finiteOr,
  listAllNodes,
  METRES_PER_UNIT,
  nodeFileRotation,
  RDB_MODEL_REF_SLOTS,
  resolveBlockSnapshot,
  setNodeRotation,
  UNITS_PER_METRE,
  type AstrolabeDocument,
  type ClassicObjectSnapshot,
  type DocComponent,
  type DocNode,
  type EncounterComponent,
  type FaceUvAlign,
  type PrimComponent,
  type RdbBlockData,
  type RdbObject,
  type Vec3,
} from '@astrolabe/core';
import { classicFaceUv } from './project/faceUv.ts';
import { type ProjectDungeon } from './classic/classicTypes.ts';
import type {
  CompiledOutputFile,
  ConservationLedgerEntry,
  ConservationSummary,
  DiagnosticItem,
  LedgerSubject,
  RemediationAction,
  StageFacetKind,
  TargetId,
} from './types.ts';

export const CLASSIC_DISCRETE_TRIGGER_M2 = 4.0;
const encoder = new TextEncoder();

export function textFile(path: string, content: string, mime = 'text/plain; charset=utf-8'): CompiledOutputFile {
  return { path, bytes: encoder.encode(content), mime };
}

export function jsonFile(path: string, data: unknown): CompiledOutputFile {
  return {
    path,
    bytes: encoder.encode(`${JSON.stringify(data, null, 2)}\n`),
    mime: 'application/json',
  };
}

export interface FlattenedInput {
  node: DocNode;
  componentIndex: number;
  component: DocComponent | null;
}

export function flattenDocumentInputs(doc: AstrolabeDocument): FlattenedInput[] {
  const out: FlattenedInput[] = [];
  for (const node of listAllNodes(doc)) {
    if (node.components.length === 0) {
      out.push({ node, componentIndex: -1, component: null });
      continue;
    }
    for (let i = 0; i < node.components.length; i++) {
      out.push({ node, componentIndex: i, component: node.components[i]! });
    }
  }
  return out;
}

function ledgerSubjectKey(subject?: LedgerSubject, fallbackNodeId?: string, fallbackCompIdx?: number): string {
  if (subject?.kind === 'stageFeature') return `stage:${subject.stageId}:${subject.facet}`;
  if (subject?.kind === 'project') return `project:${subject.key}`;
  if (subject?.kind === 'node') return `node:${subject.nodeId}:${subject.componentIndex}`;
  return `node:${fallbackNodeId ?? ''}:${fallbackCompIdx ?? -1}`;
}

export function summarizeLedger(
  inputs: readonly FlattenedInput[],
  ledger: readonly ConservationLedgerEntry[],
  expectedStageFacets: readonly { stageId: string; facet: StageFacetKind }[] = [],
): ConservationSummary {
  let nativeCount = 0;
  let adaptedCount = 0;
  let unsupportedCount = 0;
  let runtimeRequiredCount = 0;
  const expected = new Set<string>([
    ...inputs.map((item) => `node:${item.node.id}:${item.componentIndex}`),
    ...expectedStageFacets.map((f) => `stage:${f.stageId}:${f.facet}`),
  ]);
  const seen = new Set<string>();
  let identityValid = true;
  for (const entry of ledger) {
    if (entry.disposition === 'native') nativeCount++;
    else if (entry.disposition === 'adapted') adaptedCount++;
    else unsupportedCount++;
    if (entry.runtimeRequired) runtimeRequiredCount++;
    const key = ledgerSubjectKey(entry.subject, entry.nodeId, entry.componentIndex);
    if (!expected.has(key) || seen.has(key)) identityValid = false;
    seen.add(key);
  }
  const totalInputs = inputs.length + expectedStageFacets.length;
  const zeroSilentDrops = identityValid && ledger.length === totalInputs && seen.size === expected.size;
  const runtimeSuffix = runtimeRequiredCount > 0 ? ` · ${runtimeRequiredCount} runtime` : '';
  return {
    totalInputs,
    accountedInputs: ledger.length,
    nativeCount,
    adaptedCount,
    unsupportedCount,
    runtimeRequiredCount,
    zeroSilentDrops,
    scoreLabel: `${nativeCount} native · ${adaptedCount} adapted · ${unsupportedCount} unsupported${runtimeSuffix}`,
  };
}

export function clampRdbDuration(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(32767, Math.round(v)));
}

export function clampRdbMagnitude(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(65535, Math.round(v)));
}

/** True when an encounter carries settings that the classic monster marker cannot hold. */
export function hasCustomEncounter(c: EncounterComponent): boolean {
  return (
    c.hp !== undefined || c.damageMin !== undefined || c.damageMax !== undefined || c.speed !== undefined || Boolean(c.respawn) ||
    (c.customTags?.length ?? 0) > 0 || c.behavior !== undefined || c.aggroRadius !== undefined || (c.dropsGold ?? 0) > 0 ||
    c.dropsKeyId !== undefined || c.patrolPathId !== undefined || c.displayName !== undefined
  );
}

/** Packs the RDB TriggerFlag_StartingLock byte; the lock level has four bits. */
export function packStartingLock(triggerFlag: number, lockLevel = 0): { value: number; clamped: boolean } {
  const lock = Number.isFinite(lockLevel) ? Math.max(0, Math.min(15, Math.round(lockLevel))) : 0;
  return { value: (triggerFlag & 0x0f) | (lock << 4), clamped: lock !== lockLevel };
}

/** Rounds a block-local classic coordinate and clamps it to the +/-32000 unit range shared by every axis. */
export function clampLocalRdbCoord(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-32000, Math.min(32000, Math.round(v)));
}

export function stageToProjectDungeon(
  doc: AstrolabeDocument,
  cellBlockOverrides?: ReadonlyMap<string, string>,
): ProjectDungeon {
  const cells: ProjectDungeon['cells'] = [];
  for (const node of listAllNodes(doc)) {
    const gc = node.components.find((c) => c.kind === 'gridCell');
    if (gc && gc.kind === 'gridCell') {
      const blockName = cellBlockOverrides?.get(node.id) ?? gc.blockName;
      cells.push({
        x: gc.x,
        z: gc.z,
        isStartingBlock: gc.isStartingBlock,
        blockName,
        waterLevel: gc.waterLevel ?? 10000,
        castleBlock: Boolean(gc.castleBlock),
      });
    }
  }
  if (cells.length === 0) {
    cells.push({ x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB', waterLevel: 10000, castleBlock: false });
  }
  const rawEntrance = doc.stage.entranceBlock?.trim() ?? '';
  const entrance = rawEntrance.toUpperCase().endsWith('.RMB') ? rawEntrance : 'GRVEAL00.RMB';
  const locTypes: ProjectDungeon['locationType'][] = ['Keep', 'Ruin', 'Graveyard', 'Labyrinth'];
  return {
    number: doc.stage.dungeonNumber,
    name: doc.stage.name,
    pixelX: doc.stage.pixelX,
    pixelY: doc.stage.pixelY,
    regionIndex: doc.stage.regionIndex,
    locationType: locTypes[doc.stage.locationType] ?? 'Graveyard',
    dungeonType: doc.stage.dungeonType as ProjectDungeon['dungeonType'],
    discovered: doc.stage.discovered,
    entrance,
    cells,
  };
}

export function snapshotToRdbBlockData(snapshot: ClassicObjectSnapshot): RdbBlockData {
  return {
    width: snapshot.width,
    height: snapshot.height,
    modelRefs: snapshot.modelRefs.map((m) => ({ ...m })),
    roots: snapshot.roots.map((r) => ({
      offset: r.offset,
      objects: r.objects.map((o): RdbObject => ({
        position: o.position,
        index: o.index,
        x: o.x,
        y: o.y,
        z: o.z,
        type: o.type,
        model: o.model ? { ...o.model, action: { ...o.model.action } } : undefined,
        flat: o.flat ? { ...o.flat } : undefined,
        light: o.light ? { ...o.light } : undefined,
      })),
    })),
  };
}

export { buildObjFromMeshNodes } from './project/objHandoff.ts';
export { slugify } from './project/slug.ts';

export async function buildLiveHandoffManifest(
  target: TargetId,
  doc: AstrolabeDocument,
  files: readonly CompiledOutputFile[],
): Promise<CompiledOutputFile> {
  return jsonFile('Handoff/astrolabe-live.json', {
    format: 'astrolabe-handoff/1',
    target,
    documentId: doc.id,
    title: doc.title,
    stageName: doc.stage.name,
    assetMode: doc.assetMode,
    documentSha256: await canonicalJsonSha256(doc),
    emittedPaths: files.map((f) => f.path),
  });
}

type AlignedFace = { points: number[]; texture: [number, number]; uv?: FaceUvAlign };

/** Model writer input for studio faces; `skewed` reports alignment the classic format cannot hold exactly. */
export function toCustomMeshData(points: Vec3[], faces: readonly AlignedFace[]) {
  let skewed = false;
  const out = faces.map((f) => {
    const aligned = classicFaceUv(points, f.points, f.uv);
    skewed ||= aligned.skewed;
    return { points: f.points, texture: f.texture, uv: aligned.uv };
  });
  return { mesh: { points, faces: out }, skewed };
}

export function primToCustomMeshData(prim: PrimComponent) {
  const built = buildPrimMesh(prim);
  const clampTex = (v: number, fallback: number) => Math.max(0, Math.min(999, Math.round(finiteOr(v, fallback))));
  return toCustomMeshData(built.points, built.faces.map((f) => ({ ...f, texture: [clampTex(f.texture[0], 120), clampTex(f.texture[1], 0)] as [number, number] })));
}

export function quantizeTriggerFix(nodeId: string, componentIndex: number): RemediationAction {
  return {
    id: `fix-quantize-trigger-${nodeId}-${componentIndex}`,
    label: 'Quantize trigger to 4.00 m2 classic grid',
    apply: (doc) => {
      const next = cloneDocument(doc);
      const node = next.nodes[nodeId];
      const comp = node?.components[componentIndex];
      if (node && comp && comp.kind === 'trigger') {
        comp.shape = 'box';
        comp.halfExtents = [1.0, comp.halfExtents[1], 1.0];
        comp.radius = 1.0;
        node.t = [
          Math.round(node.t[0] * UNITS_PER_METRE / 64) * 64 * METRES_PER_UNIT,
          Math.round(node.t[1] * UNITS_PER_METRE / 64) * 64 * METRES_PER_UNIT,
          Math.round(node.t[2] * UNITS_PER_METRE / 64) * 64 * METRES_PER_UNIT,
        ];
      }
      return next;
    },
  };
}

export function flattenToYawFix(nodeId: string): RemediationAction {
  return {
    id: `fix-yaw-only-${nodeId}`,
    label: 'Zero X/Z pitch and roll (keep Y yaw)',
    apply: (doc) => {
      const next = cloneDocument(doc);
      const node = next.nodes[nodeId];
      if (node) setNodeRotation(node, [0, nodeFileRotation(node)[1], 0]);
      return next;
    },
  };
}

export function replacePrimWithArchRefFix(nodeId: string, componentIndex: number, modelId = 41100): RemediationAction {
  return {
    id: `fix-replace-arch3d-${nodeId}-${componentIndex}`,
    label: `Replace with classic ARCH3D #${modelId}`,
    apply: (doc) => {
      const next = cloneDocument(doc);
      const node = next.nodes[nodeId];
      if (node && node.components[componentIndex]?.kind === 'prim') {
        node.components[componentIndex] = {
          kind: 'archRef',
          modelId,
          description: 'WAL',
        };
      }
      return next;
    },
  };
}

export function makeDiag(
  severity: DiagnosticItem['severity'],
  node: DocNode,
  componentIndex: number,
  disposition: DiagnosticItem['disposition'],
  code: string,
  message: string,
  remediation?: RemediationAction,
): DiagnosticItem {
  return {
    id: `${code}:${node.id}:${componentIndex}`,
    severity,
    nodeId: node.id,
    componentIndex,
    disposition,
    code,
    message,
    remediation,
  };
}

export interface ParentClassicBlockRef {
  roomNodeId: string;
  blockName: string;
  gridX: number;
  gridZ: number;
  bsaIndex: number;
  bsaPosition?: number;
}

/** Walks ancestors to locate an enclosing classic gridCell + snapshot room. */
export function findParentClassicBlock(
  doc: AstrolabeDocument,
  node: DocNode,
): ParentClassicBlockRef | null {
  let cur: DocNode | undefined = node;
  const seen = new Set<string>([node.id]);
  while (cur) {
    const gc = cur.components.find((c) => c.kind === 'gridCell');
    const pin = cur.components.find((c) => c.kind === 'classicPin');
    const snap = pin?.kind === 'classicPin' ? resolveBlockSnapshot(doc, pin) : undefined;
    if (gc?.kind === 'gridCell' && pin?.kind === 'classicPin' && snap) {
      return {
        roomNodeId: cur.id,
        blockName: gc.blockName,
        gridX: gc.x,
        gridZ: gc.z,
        bsaIndex: pin.bsaIndex,
        bsaPosition: snap.bsaPosition,
      };
    }
    if (!cur.parentId || seen.has(cur.parentId)) break;
    seen.add(cur.parentId);
    cur = doc.nodes[cur.parentId];
  }
  return null;
}

export const EXIT_DOOR_MODEL_ID = 70300;

/** Allocates or reuses a modelRef slot inside an RDB snapshot or block; returns -1 when full. */
export function addModelSlotToSnapshot(
  block: { modelRefs: Array<{ modelId: string; modelIdNum: number; description: string }> },
  modelId: number,
  desc = 'ARC',
): number {
  const existing = block.modelRefs.findIndex((r) => r.modelIdNum === modelId);
  if (existing >= 0) return existing;
  const open = block.modelRefs.findIndex((r) => r.modelIdNum === 0);
  const free = open < 0 && block.modelRefs.length < RDB_MODEL_REF_SLOTS ? block.modelRefs.length : open;
  if (free < 0) return -1;
  // Both games build a 'DOR' model as a swinging door, so the dungeon exit only works as 'EXT'.
  if (modelId === EXIT_DOOR_MODEL_ID) desc = 'EXT';
  block.modelRefs[free] = {
    modelId: String(modelId).slice(0, 5),
    modelIdNum: modelId,
    description: desc.slice(0, 3).padEnd(3, ' '),
  };
  return free;
}

/** Appends a new RDB object into root[0] with a unique monotonic position. */
export function appendObjectToSnapshot(
  block: { roots: Array<{ offset: number; objects: RdbObject[] }> },
  obj: Omit<RdbObject, 'position' | 'index'>,
): { idx: number; pos: number } {
  if (block.roots.length === 0) {
    block.roots.push({ offset: 0, objects: [] });
  }
  let maxPos = 10000;
  for (const r of block.roots) {
    for (const o of r.objects) {
      if (o.position >= maxPos) maxPos = o.position + 64;
      if (o.flat && o.flat.position >= maxPos) maxPos = o.flat.position + 64;
      if (o.model?.action && o.model.action.position >= maxPos) maxPos = o.model.action.position + 64;
    }
  }
  const list = block.roots[0]!.objects;
  const idx = list.length;
  const pos = maxPos;
  const copy = structuredClone(obj);
  if (copy.flat) copy.flat.position = pos + 16;
  list.push({ position: pos, index: idx, ...copy });
  return { idx, pos };
}
