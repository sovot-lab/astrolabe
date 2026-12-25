import type { AssetMode, AstrolabeDocument, AstrolabeProjectV4, ClassicBsa, DocComponent } from '@astrolabe/core';
import type { ForkWorldMap } from './project/forkWorldMap.ts';

/** A whole v4 project (compiled at options.stageId) or a single-stage document. */
export type CompileInput = AstrolabeProjectV4 | AstrolabeDocument;

export type BuiltinTargetId = 'bunnyfall' | 'dfu' | 'dfo';
export type BaseRuntimeId = BuiltinTargetId;
export type TargetId = BuiltinTargetId | (string & {});

/** A texture replacement pack: loose PNGs, a JSON-indexed PNG folder, or a UnityFS .dfmod bundle. */
export interface ForkTexturePackSpec {
  readonly id: string;
  readonly label: string;
  readonly kind: 'loose-dir' | 'index-json' | 'dfmod';
  /** Relative to the fork root when source is 'fork'. */
  readonly path: string;
  readonly indexPath?: string;
  readonly subDir?: string;
  readonly enabledByDefault?: boolean;
  readonly priority?: number;
  readonly source: 'fork' | 'user';
}

export interface ForkHooksSpec {
  readonly terrainAdapter?: string;
  readonly compilerAdapter?: string;
  readonly terrainCommand?: readonly string[];
  readonly compilerCommand?: readonly string[];
  readonly texturesDir?: string;
  readonly erosionDir?: string;
  readonly riversFile?: string;
  readonly exportSubdir?: string;
  readonly texturePacks?: readonly ForkTexturePackSpec[];
}

export interface ForkRegistration {
  readonly id: TargetId;
  readonly name: string;
  readonly shortLabel: string;
  readonly baseRuntime: BaseRuntimeId;
  readonly folderId?: string;
  readonly folderName?: string;
  readonly source: 'builtin' | 'manifest' | 'detected' | 'custom';
  readonly hooks?: ForkHooksSpec;
  /** Validated astrolabe-fork/1 world map overrides (width, height, regionCount, regionNames). */
  readonly worldMap?: ForkWorldMap;
}
export type Disposition = 'native' | 'adapted' | 'unsupported';
export type StageFacetKind = 'atmosphere' | 'ground' | 'liquids' | 'roads' | 'textureTable' | 'anchor' | 'portals' | 'assets';

export type LedgerSubject =
  | { kind: 'node'; nodeId: string; componentIndex: number }
  | { kind: 'stageFeature'; stageId: string; facet: StageFacetKind }
  | { kind: 'project'; key: string };

export interface RemediationAction {
  id: string;
  label: string;
  apply: (doc: AstrolabeDocument) => AstrolabeDocument;
}

export interface DiagnosticItem {
  id: string;
  severity: 'error' | 'warn' | 'info';
  nodeId: string;
  componentIndex: number;
  disposition: Disposition;
  code: string;
  message: string;
  remediation?: RemediationAction;
}

export interface ConservationLedgerEntry {
  nodeId: string;
  nodeName: string;
  componentIndex: number;
  componentKind: DocComponent['kind'] | 'node-empty' | StageFacetKind;
  subject?: LedgerSubject;
  disposition: Disposition;
  runtimeRequired?: boolean;
  reason: string;
  outputPaths: string[];
  areaFromM2?: number;
  areaToM2?: number;
}

export interface ConservationSummary {
  totalInputs: number;
  accountedInputs: number;
  nativeCount: number;
  adaptedCount: number;
  unsupportedCount: number;
  runtimeRequiredCount: number;
  zeroSilentDrops: boolean;
  scoreLabel: string;
}

export interface CompiledOutputFile {
  path: string;
  bytes: Uint8Array;
  mime: string;
}

export interface CompileOptions {
  versionGate?: 'main' | 'future';
  blocksBsa?: ClassicBsa;
  idRange?: number;
  /** Project owning a document input, for fork hooks; ignored when the input is already a v4 project. */
  project?: AstrolabeProjectV4;
  /** Stage to compile; defaults to the project's entryStageId. */
  stageId?: string;
  /** Session asset mode for the compiled view of a v4 input; defaults to 'fallback'. */
  assetMode?: AssetMode;
  /** Bytes of a project asset; without it, blocks imported from .RMB.json files cannot be exported. */
  getBlob?: (hash: string) => Uint8Array | undefined;
  /** Set by the stage loop on its per-stage compiles; callers leave it unset. */
  stageLoop?: boolean;
}

export const HOOK_COMPILE_SCHEMA = 'astrolabe-hook-compile/1';
export const HOOK_TERRAIN_SCHEMA = 'astrolabe-hook-terrain/1';

/** JSON sent to an astrolabe-fork/1 compileDocument hook; the desktop worker adds forkDir. */
export interface ForkHookCompileRequest {
  schema: typeof HOOK_COMPILE_SCHEMA;
  action: 'compileDocument';
  targetId: TargetId;
  project: AstrolabeProjectV4;
  stageId: string;
  options: { versionGate?: 'main' | 'future'; idRange?: number };
}

export interface CompileResult {
  target: TargetId;
  label: string;
  files: CompiledOutputFile[];
  diagnostics: DiagnosticItem[];
  ledger: ConservationLedgerEntry[];
  summary: ConservationSummary;
  manifest: Record<string, unknown>;
}

export interface TargetProfile {
  id: TargetId;
  label: string;
  shortLabel: string;
  summary: string;
  capabilityMatrix: Record<string, Disposition>;
  compile: (input: CompileInput, options?: CompileOptions) => Promise<CompileResult>;
}
