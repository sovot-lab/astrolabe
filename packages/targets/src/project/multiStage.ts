import { sanitizeDocument, viewStage, type AstrolabeProjectV4 } from '@astrolabe/core';
import { isProjectInput } from '../compileInput.ts';
import { flattenDocumentInputs, jsonFile, slugify, summarizeLedger } from '../sharedPasses.ts';
import { noteHiddenObjects } from './hiddenNotice.ts';
import type {
  BaseRuntimeId,
  CompiledOutputFile,
  CompileInput,
  CompileOptions,
  CompileResult,
  ConservationLedgerEntry,
  ConservationSummary,
  DiagnosticItem,
} from '../types.ts';
import { authoredStageFacets, stageAnchor, stageAssetHashes, stageFacetEntries, stagePortalTargets } from './stageFacets.ts';

export const STAGE_INDEX_FORMAT = 'astrolabe-stages/1';

/** One row of AstrolabeScripts/stages.json or dfo/stages.json. */
export interface StageIndexEntry {
  stageId: string;
  name: string;
  slug: string;
  isEntry: boolean;
  rootPrefix: string;
  manifestPath: string;
  portalTargetIds: string[];
  anchor: Record<string, unknown> | null;
  assetHashes: string[];
  environment: { kind: string; ground: unknown; atmosphere: unknown; liquidCount: number };
}

type StageCompiler = (input: CompileInput, options: CompileOptions) => Promise<CompileResult>;

/** Any v4 project compile from a caller goes through the stage loop; an explicit stageId limits it to that stage. */
export function isProjectCompile(input: CompileInput, options?: CompileOptions): input is AstrolabeProjectV4 {
  return isProjectInput(input) && !options?.stageLoop;
}

/** Entry stage first, then the remaining stage ids sorted. */
export function orderedStageIds(project: AstrolabeProjectV4): string[] {
  const rest = Object.keys(project.stages).filter((id) => id !== project.entryStageId).sort();
  return [project.entryStageId, ...rest];
}

/** Deterministic per-stage directory slugs; a colliding slug gets the next free -2, -3, ... suffix in stage order. */
export function assignStageSlugs(stageIds: readonly string[]): Map<string, string> {
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const id of stageIds) {
    const base = slugify(id);
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    out.set(id, slug);
  }
  return out;
}

export function stageIndexPath(targetId: BaseRuntimeId): string {
  return targetId === 'dfo' ? 'dfo/stages.json' : 'AstrolabeScripts/stages.json';
}

function stageManifestRel(targetId: BaseRuntimeId): string {
  if (targetId === 'dfo') return 'dfo/manifest.json';
  return targetId === 'dfu' ? 'AstrolabeScripts/manifest.json' : 'Handoff/astrolabe-live.json';
}

/** Games find a block by its name alone, so every stage writes a block to the same file. */
const RMB_FILE = /^(dfo\/)?WorldData\/[^/]+\.RMB\.json$/;

/** Maps a stage's natural output path into its slot in the project tree; the entry stage keeps its primary paths. */
export function stagePathMapper(targetId: BaseRuntimeId, isEntry: boolean, slug: string): { rootPrefix: string; map: (p: string) => string } {
  if (targetId === 'dfo') {
    const rootPrefix = isEntry ? 'dfo/' : `dfo/stages/${slug}/`;
    return { rootPrefix, map: (p) => (isEntry || RMB_FILE.test(p) ? p : `${rootPrefix}${p.startsWith('dfo/') ? p.slice(4) : p.replace(/^\/+/, '')}`) };
  }
  const rootPrefix = isEntry ? '' : `Stages/${slug}/`;
  return { rootPrefix, map: (p) => (isEntry || RMB_FILE.test(p) ? p : `${rootPrefix}${p.replace(/^\/+/, '')}`) };
}

function mergeSummaries(parts: readonly ConservationSummary[]): ConservationSummary {
  const sum = (k: 'totalInputs' | 'accountedInputs' | 'nativeCount' | 'adaptedCount' | 'unsupportedCount' | 'runtimeRequiredCount') =>
    parts.reduce((acc, s) => acc + s[k], 0);
  const nativeCount = sum('nativeCount');
  const adaptedCount = sum('adaptedCount');
  const unsupportedCount = sum('unsupportedCount');
  const runtimeRequiredCount = sum('runtimeRequiredCount');
  const runtimeSuffix = runtimeRequiredCount > 0 ? ` · ${runtimeRequiredCount} runtime` : '';
  return {
    totalInputs: sum('totalInputs'),
    accountedInputs: sum('accountedInputs'),
    nativeCount,
    adaptedCount,
    unsupportedCount,
    runtimeRequiredCount,
    zeroSilentDrops: parts.length > 0 && parts.every((s) => s.zeroSilentDrops),
    scoreLabel: `${nativeCount} native · ${adaptedCount} adapted · ${unsupportedCount} unsupported${runtimeSuffix}`,
  };
}

/**
 * Compiles every stage of a v4 project with the single-stage compiler, places non-entry stages under deterministic
 * per-stage folders, adds honest stageFeature rows, and writes the project stage index.
 */
export async function compileProjectStages(
  targetId: BaseRuntimeId,
  project: AstrolabeProjectV4,
  options: CompileOptions | undefined,
  compileStage: StageCompiler,
): Promise<CompileResult> {
  const only = options?.stageId;
  const stageIds = only === undefined ? orderedStageIds(project) : [only];
  const slugs = assignStageSlugs(orderedStageIds(project));
  const indexPath = stageIndexPath(targetId);
  const files: CompiledOutputFile[] = [];
  const diagnostics: DiagnosticItem[] = [];
  const ledger: ConservationLedgerEntry[] = [];
  const summaries: ConservationSummary[] = [];
  const index: StageIndexEntry[] = [];
  let entry: CompileResult | null = null;

  for (const stageId of stageIds) {
    const res = await compileStage(project, { ...options, stageId, stageLoop: true });
    const stage = project.stages[stageId]!;
    const isEntry = stageId === project.entryStageId;
    entry ??= res;
    const slug = slugs.get(stageId)!;
    // A lone requested stage keeps its natural paths, like the entry stage.
    const atRoot = isEntry || only !== undefined;
    const { rootPrefix, map } = stagePathMapper(targetId, atRoot, slug);
    const stageFiles = res.files.map((f) => (atRoot ? f : { ...f, path: map(f.path) }));
    const stageLedger = res.ledger.map((e) => (atRoot ? e : { ...e, outputPaths: e.outputPaths.map(map) }));
    const facets = stageFacetEntries({ targetId, project, stageId, rootPrefix, indexPath, emittedPaths: new Set(stageFiles.map((f) => f.path)) });
    const inputs = flattenDocumentInputs(sanitizeDocument(viewStage(project, stageId, options?.assetMode ?? 'fallback')));
    const expectedStageFacets = authoredStageFacets(stage).map((facet) => ({ stageId, facet }));
    summaries.push(summarizeLedger(inputs, [...stageLedger, ...facets], expectedStageFacets));
    files.push(...stageFiles.filter((f) => !RMB_FILE.test(f.path) || !files.some((g) => g.path === f.path)));
    ledger.push(...stageLedger, ...facets);
    diagnostics.push(...(atRoot ? res.diagnostics : res.diagnostics.map((d) => ({ ...d, id: `${stageId}:${d.id}`, message: `[${stage.name}] ${d.message}` }))));
    index.push({
      stageId,
      name: stage.name,
      slug,
      isEntry,
      rootPrefix,
      manifestPath: map(stageManifestRel(targetId)),
      portalTargetIds: stagePortalTargets(stage),
      anchor: stageAnchor(stage),
      assetHashes: stageAssetHashes(stage),
      environment: {
        kind: stage.kind,
        ground: stage.environment.ground,
        atmosphere: stage.environment.atmosphere,
        liquidCount: stage.environment.liquids.length,
      },
    });
  }

  noteHiddenObjects(stageIds.flatMap((id) => Object.values(project.stages[id]!.nodes)), diagnostics);
  files.push(jsonFile(indexPath, { format: STAGE_INDEX_FORMAT, target: targetId, projectId: project.id, entryStageId: project.entryStageId, stages: index }));
  const base = entry!;
  return {
    target: base.target,
    label: base.label,
    files,
    diagnostics,
    ledger,
    summary: mergeSummaries(summaries),
    manifest: { ...base.manifest, stageIndex: indexPath, stageCount: stageIds.length },
  };
}
