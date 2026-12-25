import { resolveAmbientSoundId, type AstrolabeDocument, type DocNode, type StageAmbientZone, type StageLiquidPlane, type Vec3 } from '@astrolabe/core';

/**
 * Deterministic runtime binding fields written next to every DFU sidecar entry. Positions are stage-space
 * meters (left-handed, Y up), the same frame as the DFU dungeon root's local space, so the companion runtime
 * can match a GameObject by block, model, and proximity before it falls back to GameObject name matching.
 */
export interface SidecarBinding {
  position: Vec3;
  blockName?: string;
  modelId?: number;
  textureArchive?: number;
  textureRecord?: number;
}

function finiteVec3(v: readonly number[] | undefined): Vec3 {
  const at = (i: number) => (typeof v?.[i] === 'number' && Number.isFinite(v[i]) ? Number(v[i]!.toFixed(4)) : 0);
  return [at(0), at(1), at(2)];
}

/** Top-level ancestor of a node (its room or classic block), cycle-safe. */
function rootOf(doc: AstrolabeDocument, node: DocNode): DocNode {
  let cur = node;
  const seen = new Set<string>([node.id]);
  while (cur.parentId) {
    const parent = doc.nodes[cur.parentId];
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    cur = parent;
  }
  return cur;
}

/** The RDB block a node lands in: its root cell's effective (possibly forked or custom) name, else its classic pin block. */
export function bindingBlockName(
  doc: AstrolabeDocument,
  node: DocNode,
  blockOverrides?: ReadonlyMap<string, string>,
): string | undefined {
  const root = rootOf(doc, node);
  const cell = root.components.find((c) => c.kind === 'gridCell');
  if (cell && cell.kind === 'gridCell') return blockOverrides?.get(root.id) ?? cell.blockName;
  const pin = node.components.find((c) => c.kind === 'classicPin');
  return pin && pin.kind === 'classicPin' && pin.blockName ? pin.blockName : undefined;
}

/**
 * Binding fields for one node. `visual` overrides the model or billboard identity when the compiler writes a
 * different classic object than the node's own components (for example, an encounter lowered to a 199.16 flat).
 */
export function sidecarBinding(
  doc: AstrolabeDocument,
  node: DocNode,
  blockOverrides?: ReadonlyMap<string, string>,
  visual?: { modelId?: number; textureArchive?: number; textureRecord?: number },
): SidecarBinding {
  const out: SidecarBinding = { position: finiteVec3(node.t) };
  const blockName = bindingBlockName(doc, node, blockOverrides);
  if (blockName) out.blockName = blockName;
  const arch = node.components.find((c) => c.kind === 'archRef');
  const modelId = visual?.modelId ?? (arch && arch.kind === 'archRef' ? arch.modelId : undefined);
  if (modelId !== undefined && Number.isFinite(modelId)) out.modelId = modelId;
  const flat = node.components.find((c) => c.kind === 'flat');
  const archive = visual?.textureArchive ?? (flat && flat.kind === 'flat' ? flat.textureArchive : undefined);
  const record = visual?.textureRecord ?? (flat && flat.kind === 'flat' ? flat.textureRecord : undefined);
  if (archive !== undefined && record !== undefined && Number.isFinite(archive) && Number.isFinite(record)) {
    out.textureArchive = archive;
    out.textureRecord = record;
  }
  return out;
}

/** Binding for both ends of a cross-block action link, keyed source* and target*. */
export function actionLinkBinding(
  doc: AstrolabeDocument,
  sourceNodeId: string,
  targetNodeId: string,
  blockOverrides?: ReadonlyMap<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const src = doc.nodes[sourceNodeId];
  if (src) {
    const b = sidecarBinding(doc, src, blockOverrides);
    Object.assign(out, b);
  }
  const tgt = doc.nodes[targetNodeId];
  if (tgt) {
    const b = sidecarBinding(doc, tgt, blockOverrides);
    out.targetPosition = b.position;
    if (b.blockName) out.targetBlockName = b.blockName;
    if (b.modelId !== undefined) out.targetModelId = b.modelId;
  }
  return out;
}

/** Liquid planes with an explicit `position` binding field (the plane center). */
export function boundLiquids(liquids: readonly StageLiquidPlane[]): Array<StageLiquidPlane & { position: Vec3 }> {
  return liquids.map((l) => ({ ...l, position: finiteVec3(l.t) }));
}

/** Ambient zones with an explicit `position` binding field (the zone center) and the DAGGER.SND id of a known sound name. */
export function boundAmbientZones(zones: readonly StageAmbientZone[]): Array<StageAmbientZone & { position: Vec3; ambientSoundIndex?: number }> {
  return zones.map((z) => {
    const sound = resolveAmbientSoundId(z.ambientSound);
    return { ...z, position: finiteVec3(z.center), ...(sound !== null ? { ambientSoundIndex: sound } : {}) };
  });
}
