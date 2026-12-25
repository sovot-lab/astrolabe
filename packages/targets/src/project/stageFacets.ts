import {
  canonicalJson,
  defaultStageEnvironment,
  stageAssetKinds,
  type AstrolabeProjectV4,
  type StageScene,
} from '@astrolabe/core';
import type { BaseRuntimeId, ConservationLedgerEntry, Disposition, StageFacetKind } from '../types.ts';

export const STAGE_FACET_KINDS: readonly StageFacetKind[] = ['atmosphere', 'ground', 'liquids', 'roads', 'textureTable', 'anchor', 'portals', 'assets'];

/** Where one compiled stage landed in the multi-stage output tree. */
export interface StageFacetContext {
  targetId: BaseRuntimeId;
  project: AstrolabeProjectV4;
  stageId: string;
  /** Directory holding this stage's output tree ('' or 'Stages/<slug>/' for DFU and Bunnyfall, 'dfo/' or 'dfo/stages/<slug>/' for DFO). */
  rootPrefix: string;
  /** Project stage index path ('AstrolabeScripts/stages.json' or 'dfo/stages.json'). */
  indexPath: string;
  /** Final (prefixed) paths of every file this stage emitted. */
  emittedPaths: ReadonlySet<string>;
}

interface FacetVerdict {
  disposition: Disposition;
  runtimeRequired?: boolean;
  reason: string;
  outputPaths: string[];
}

const RUNTIME_LABEL: Record<BaseRuntimeId, string> = { dfu: 'vanilla DFU', bunnyfall: 'Bunnyfall', dfo: 'DFO' };

function withoutZones(stage: StageScene): unknown {
  const { ambientZones: _zones, ...base } = stage.environment.atmosphere;
  return base;
}

/** True when the base atmosphere (skybox, weather, fog, time, colors, music) differs from the stage kind default. */
export function hasAuthoredBaseAtmosphere(stage: StageScene): boolean {
  const { ambientZones: _zones, ...def } = defaultStageEnvironment(stage.kind).atmosphere;
  return canonicalJson(withoutZones(stage)) !== canonicalJson(def);
}

/** Every SHA-256 blob hash a stage references: POIM meshes, texture overrides, land terrain, splats, and sky textures. Imported RMB blocks are exported as files of their own. */
export function stageAssetHashes(stage: StageScene): string[] {
  return [...stageAssetKinds(stage)].flatMap(([hash, kind]) => (kind === 'rmb' ? [] : [hash])).sort();
}

/** Sorted, de-duplicated portal target stage ids authored in a stage. */
export function stagePortalTargets(stage: StageScene): string[] {
  const out = new Set<string>();
  for (const node of Object.values(stage.nodes)) {
    for (const c of node.components) {
      if (c.kind === 'portalLink') out.add(c.targetStageId);
    }
  }
  return [...out].sort();
}

/** The interior anchor recorded in the stage index, or null for a free-standing stage. */
export function stageAnchor(stage: StageScene): Record<string, unknown> | null {
  const i = stage.interior;
  if (!i) return null;
  const anchor: Record<string, unknown> = {};
  if (i.parentStageId) anchor.parentStageId = i.parentStageId;
  if (i.rmbBlockName) anchor.rmbBlockName = i.rmbBlockName;
  if (typeof i.buildingIndex === 'number' && Number.isFinite(i.buildingIndex)) anchor.buildingIndex = i.buildingIndex;
  if (typeof i.shellModelId === 'number' && Number.isFinite(i.shellModelId)) anchor.shellModelId = i.shellModelId;
  return Object.keys(anchor).length > 0 ? anchor : null;
}

function atmosphereVerdict(ctx: StageFacetContext, stage: StageScene, has: (p: string) => string | null): FacetVerdict | null {
  const zones = stage.environment.atmosphere.ambientZones ?? [];
  const base = hasAuthoredBaseAtmosphere(stage);
  if (!base && zones.length === 0) return null;
  const zonePath = ctx.targetId === 'dfu' ? has('AstrolabeScripts/ambient-zones.json') : ctx.targetId === 'dfo' ? has('scripts.json') : null;
  const dfuMusic = ctx.targetId === 'dfu' && zones.some((z) => z.musicTrack?.trim()) ? " DFU plays a zone's music only when the track is a DFU song name, such as song_02." : '';
  const zoneNote = zones.length > 0
    ? zonePath ? ` ${zones.length} ambient zone(s) exported to ${zonePath}.${dfuMusic}` : ` ${zones.length} ambient zone(s) have no ${RUNTIME_LABEL[ctx.targetId]} export path.`
    : '';
  if (base && ctx.targetId === 'dfo') {
    return {
      disposition: 'adapted', runtimeRequired: true, outputPaths: [ctx.indexPath, ...(zonePath ? [zonePath] : [])],
      reason: `Stage atmosphere (${stage.environment.atmosphere.skybox}, ${stage.environment.atmosphere.weather}) recorded in ${ctx.indexPath} for the DFO runtime.${zoneNote}`,
    };
  }
  if (base) {
    return {
      disposition: 'unsupported', outputPaths: zonePath ? [zonePath] : [],
      reason: `${RUNTIME_LABEL[ctx.targetId]} has no per-stage skybox, weather, fog, or time-of-day override; the authored atmosphere is not exported.${zoneNote}`,
    };
  }
  if (!zonePath) {
    return { disposition: 'unsupported', outputPaths: [], reason: `${zones.length} ambient zone(s) have no ${RUNTIME_LABEL[ctx.targetId]} export path.` };
  }
  return { disposition: 'adapted', runtimeRequired: true, outputPaths: [zonePath], reason: `${zones.length} ambient zone(s) exported to ${zonePath}; the companion runtime applies them.${dfuMusic}` };
}

function groundVerdict(ctx: StageFacetContext, stage: StageScene): FacetVerdict | null {
  const ground = stage.environment.ground;
  if (canonicalJson(ground) === canonicalJson(defaultStageEnvironment(stage.kind).ground)) return null;
  if (ground.mode === 'land') {
    const hash = ground.terrainBlobHash.slice(0, 12);
    if (ctx.targetId === 'dfo') {
      return {
        disposition: 'adapted', runtimeRequired: true, outputPaths: [ctx.indexPath],
        reason: `ALND heightmap terrain ${hash} (${ground.config.gridX}x${ground.config.gridZ}) referenced by hash in ${ctx.indexPath}; the DFO runtime loads its bytes from the .astrolabe archive.`,
      };
    }
    return {
      disposition: 'unsupported', outputPaths: [],
      reason: `Custom ALND heightmap terrain ${hash} has no ${RUNTIME_LABEL[ctx.targetId]} export path; the runtime keeps its own terrain. Use a fork target or classic geometry.`,
    };
  }
  return {
    disposition: 'adapted', outputPaths: [ctx.indexPath],
    reason: `Editor '${ground.mode}' ground is a preview aid recorded in ${ctx.indexPath}; ${RUNTIME_LABEL[ctx.targetId]} uses the authored block geometry.`,
  };
}

function liquidsVerdict(ctx: StageFacetContext, stage: StageScene, has: (p: string) => string | null): FacetVerdict | null {
  const count = stage.environment.liquids.length;
  if (count === 0) return null;
  const path = ctx.targetId === 'dfu' ? has('AstrolabeScripts/liquids.json') : ctx.targetId === 'dfo' ? has('scripts.json') : null;
  if (!path) return { disposition: 'unsupported', outputPaths: [], reason: `${count} liquid plane(s) have no ${RUNTIME_LABEL[ctx.targetId]} export path.` };
  return { disposition: 'adapted', runtimeRequired: true, outputPaths: [path], reason: `${count} liquid plane(s) exported to ${path}; the companion runtime builds the planes.` };
}

function roadsVerdict(ctx: StageFacetContext, stage: StageScene, has: (p: string) => string | null): FacetVerdict | null {
  const count = stage.environment.roads?.length ?? 0;
  if (count === 0) return null;
  const rel = ctx.targetId === 'dfu' ? 'AstrolabeScripts/roads.json' : ctx.targetId === 'bunnyfall' ? 'Astrolabe/dungeon-runtime.json' : 'scripts.json';
  const path = has(rel);
  if (!path) return { disposition: 'unsupported', outputPaths: [], reason: `${count} road spline(s) have no ${RUNTIME_LABEL[ctx.targetId]} export path.` };
  return { disposition: 'adapted', runtimeRequired: true, outputPaths: [path], reason: `${count} road spline(s) exported to ${path}.` };
}

function textureTableVerdict(ctx: StageFacetContext, stage: StageScene, has: (p: string) => string | null): FacetVerdict | null {
  const len = stage.metadata.textureTable?.length ?? 0;
  if (len === 0) return null;
  if (ctx.targetId === 'dfo') {
    const path = has('location.json');
    if (path) return { disposition: 'adapted', runtimeRequired: true, outputPaths: [path], reason: `Texture table (${len} entries) exported to ${path}.` };
  }
  return { disposition: 'unsupported', outputPaths: [], reason: `Stage textureTable (${len} entries) has no native ${RUNTIME_LABEL[ctx.targetId]} location JSON slot.` };
}

function anchorVerdict(ctx: StageFacetContext, stage: StageScene): FacetVerdict | null {
  const anchor = stageAnchor(stage);
  if (!anchor) return null;
  const parent = typeof anchor.parentStageId === 'string' ? anchor.parentStageId : null;
  if (parent && !Object.hasOwn(ctx.project.stages, parent)) {
    return { disposition: 'unsupported', outputPaths: [], reason: `Interior anchor names parent stage '${parent}', which is not part of the project.` };
  }
  const parts = [parent ? `parent stage '${parent}'` : null, anchor.rmbBlockName ? `RMB ${String(anchor.rmbBlockName)}` : null, anchor.buildingIndex !== undefined ? `building ${String(anchor.buildingIndex)}` : null].filter(Boolean);
  return {
    disposition: 'adapted', runtimeRequired: true, outputPaths: [ctx.indexPath],
    reason: `Interior anchor (${parts.join(', ') || 'shell model'}) recorded in ${ctx.indexPath}; the runtime binds the stage to its parent building.`,
  };
}

function portalsVerdict(ctx: StageFacetContext, stage: StageScene): FacetVerdict | null {
  const targets = stagePortalTargets(stage);
  if (targets.length === 0) return null;
  const missing = targets.filter((id) => !Object.hasOwn(ctx.project.stages, id));
  if (missing.length > 0) {
    return { disposition: 'unsupported', outputPaths: [], reason: `Portal target stage(s) ${missing.map((m) => `'${m}'`).join(', ')} are not part of the project; those transitions cannot resolve.` };
  }
  return {
    disposition: 'adapted', runtimeRequired: true, outputPaths: [ctx.indexPath],
    reason: `${targets.length} portal target stage(s) (${targets.join(', ')}) resolved in ${ctx.indexPath}; stage transitions need runtime support.`,
  };
}

function assetsVerdict(ctx: StageFacetContext, stage: StageScene): FacetVerdict | null {
  const hashes = stageAssetHashes(stage);
  if (hashes.length === 0) return null;
  if (ctx.targetId !== 'dfo') {
    return { disposition: 'unsupported', outputPaths: [], reason: `${hashes.length} referenced blob asset(s) are not packaged for ${RUNTIME_LABEL[ctx.targetId]}.` };
  }
  const unlisted = hashes.filter((h) => !Object.hasOwn(ctx.project.assets, h));
  if (unlisted.length > 0) {
    return { disposition: 'unsupported', outputPaths: [], reason: `${unlisted.length} referenced blob asset(s) are missing from the project asset manifest, so the archive cannot carry them.` };
  }
  return {
    disposition: 'adapted', runtimeRequired: true, outputPaths: [ctx.indexPath],
    reason: `${hashes.length} blob asset(s) referenced by hash in ${ctx.indexPath}; the DFO runtime loads their bytes from the .astrolabe archive.`,
  };
}

/** Facets a stage actually authors; the conservation summary expects exactly one stageFeature row for each. */
export function authoredStageFacets(stage: StageScene): StageFacetKind[] {
  const authored: Record<StageFacetKind, boolean> = {
    atmosphere: hasAuthoredBaseAtmosphere(stage) || (stage.environment.atmosphere.ambientZones ?? []).length > 0,
    ground: canonicalJson(stage.environment.ground) !== canonicalJson(defaultStageEnvironment(stage.kind).ground),
    liquids: stage.environment.liquids.length > 0,
    roads: (stage.environment.roads?.length ?? 0) > 0,
    textureTable: (stage.metadata.textureTable?.length ?? 0) > 0,
    anchor: stageAnchor(stage) !== null,
    portals: stagePortalTargets(stage).length > 0,
    assets: stageAssetHashes(stage).length > 0,
  };
  return STAGE_FACET_KINDS.filter((f) => authored[f]);
}

/** One honest stageFeature ledger row per authored facet of a compiled stage; facets with nothing authored emit no row. */
export function stageFacetEntries(ctx: StageFacetContext): ConservationLedgerEntry[] {
  const stage = ctx.project.stages[ctx.stageId];
  if (!stage) return [];
  const has = (rel: string): string | null => {
    const full = `${ctx.rootPrefix}${rel}`;
    return ctx.emittedPaths.has(full) ? full : null;
  };
  const verdicts: Record<StageFacetKind, FacetVerdict | null> = {
    atmosphere: atmosphereVerdict(ctx, stage, has),
    ground: groundVerdict(ctx, stage),
    liquids: liquidsVerdict(ctx, stage, has),
    roads: roadsVerdict(ctx, stage, has),
    textureTable: textureTableVerdict(ctx, stage, has),
    anchor: anchorVerdict(ctx, stage),
    portals: portalsVerdict(ctx, stage),
    assets: assetsVerdict(ctx, stage),
  };
  const out: ConservationLedgerEntry[] = [];
  for (const facet of STAGE_FACET_KINDS) {
    const v = verdicts[facet];
    if (!v) continue;
    out.push({
      nodeId: '',
      nodeName: stage.name,
      componentIndex: -1,
      componentKind: facet,
      subject: { kind: 'stageFeature', stageId: ctx.stageId, facet },
      disposition: v.disposition,
      ...(v.runtimeRequired ? { runtimeRequired: true } : {}),
      reason: v.reason,
      outputPaths: v.outputPaths,
    });
  }
  return out;
}
