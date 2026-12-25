import { resolveCompileProject } from './compileInput.ts';
import {
  HOOK_COMPILE_SCHEMA,
  type BaseRuntimeId,
  type CompileInput,
  type CompileOptions,
  type CompileResult,
  type ForkHookCompileRequest,
  type ForkRegistration,
  type TargetId,
  type TargetProfile,
} from './types.ts';
import { bunnyfallTarget } from './bunnyfall.ts';
import { dfoTarget } from './dfo.ts';
import { dfuTarget } from './dfu.ts';

export const PRIMARY_BUILTIN_TARGETS: readonly BaseRuntimeId[] = ['dfu', 'dfo'];

const BASE_PROFILES: Record<BaseRuntimeId, TargetProfile> = {
  bunnyfall: bunnyfallTarget,
  dfu: dfuTarget,
  dfo: dfoTarget,
};

export const BUILTIN_FORK_REGISTRATIONS: Record<BaseRuntimeId, ForkRegistration> = {
  dfu: {
    id: 'dfu',
    name: dfuTarget.label,
    shortLabel: dfuTarget.shortLabel,
    baseRuntime: 'dfu',
    source: 'builtin',
  },
  dfo: {
    id: 'dfo',
    name: dfoTarget.label,
    shortLabel: dfoTarget.shortLabel,
    baseRuntime: 'dfo',
    source: 'builtin',
  },
  bunnyfall: {
    id: 'bunnyfall',
    name: bunnyfallTarget.label,
    shortLabel: bunnyfallTarget.shortLabel,
    baseRuntime: 'bunnyfall',
    source: 'detected',
  },
};

export const TARGET_PROFILES: Record<string, TargetProfile> = {
  bunnyfall: bunnyfallTarget,
  dfu: dfuTarget,
  dfo: dfoTarget,
};

const dynamicProfiles = new Map<string, TargetProfile>();

function normalizeSubdir(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const cleaned = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim();
  if (!cleaned || cleaned === '.') return '';
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.some((p) => p === '..' || p === '.')) return '';
  return parts.join('/');
}

/** Runs a fork compiler hook; rejects on hook failure so the profile can report FORK_HOOK_FAILED. */
export type ExternalForkCompiler = (request: ForkHookCompileRequest) => Promise<unknown>;

/** Builds the versioned hook request; a v4 input goes to the hook as is, never rebuilt from a stage view. */
export function buildForkHookCompileRequest(
  targetId: TargetId,
  input: CompileInput,
  options?: CompileOptions,
): ForkHookCompileRequest {
  const { project, stageId } = resolveCompileProject(input, options);
  const hookOptions: ForkHookCompileRequest['options'] = {};
  if (options?.versionGate) hookOptions.versionGate = options.versionGate;
  if (options?.idRange !== undefined) hookOptions.idRange = options.idRange;
  return { schema: HOOK_COMPILE_SCHEMA, action: 'compileDocument', targetId, project, stageId, options: hookOptions };
}

const SUMMARY_COUNTS = ['totalInputs', 'accountedInputs', 'nativeCount', 'adaptedCount', 'unsupportedCount', 'runtimeRequiredCount'] as const;

/** Checks a hook result against the CompileResult shape and returns it, or throws naming the first bad field. */
export function assertHookCompileResult(raw: unknown): CompileResult {
  const fail = (why: string): never => {
    throw new Error(`INVALID_HOOK_RESPONSE: ${why}`);
  };
  if (!raw || typeof raw !== 'object') fail('result is not an object');
  const r = raw as Record<string, unknown>;
  if (!Array.isArray(r.files)) fail('files must be an array');
  for (const f of r.files as unknown[]) {
    const file = f as Record<string, unknown> | null;
    if (!file || typeof file.path !== 'string' || !file.path || !(file.bytes instanceof Uint8Array)) fail('every file needs a path and Uint8Array bytes');
  }
  if (!Array.isArray(r.diagnostics)) fail('diagnostics must be an array');
  if (!Array.isArray(r.ledger)) fail('ledger must be an array');
  const summary = r.summary as Record<string, unknown> | null | undefined;
  if (!summary || typeof summary !== 'object') fail('summary is missing');
  for (const key of SUMMARY_COUNTS) {
    if (typeof summary![key] !== 'number' || !Number.isFinite(summary![key])) fail(`summary.${key} must be a finite number`);
  }
  if (typeof summary!.zeroSilentDrops !== 'boolean') fail('summary.zeroSilentDrops must be a boolean');
  if (typeof summary!.scoreLabel !== 'string') fail('summary.scoreLabel must be a string');
  return {
    target: String(r.target ?? ''),
    label: typeof r.label === 'string' ? r.label : '',
    files: r.files as CompileResult['files'],
    diagnostics: r.diagnostics as CompileResult['diagnostics'],
    ledger: r.ledger as CompileResult['ledger'],
    summary: summary as unknown as CompileResult['summary'],
    manifest: r.manifest && typeof r.manifest === 'object' ? (r.manifest as Record<string, unknown>) : {},
  };
}

/** Honest empty result for a failed fork hook: no files, one error, and no conservation claim. */
export function forkHookFailureResult(target: TargetId, label: string, err: unknown): CompileResult {
  const message = `${label} compiler hook failed: ${err instanceof Error ? err.message : String(err)}`;
  return {
    target,
    label,
    files: [],
    diagnostics: [{ id: `FORK_HOOK_FAILED:${target}`, severity: 'error', nodeId: '', componentIndex: -1, disposition: 'unsupported', code: 'FORK_HOOK_FAILED', message }],
    ledger: [],
    summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: false, scoreLabel: 'Fork compiler hook failed' },
    manifest: { target, forkHook: 'failed', error: message },
  };
}

/** Registers or updates a dynamic fork target profile inheriting a base runtime or external compiler hook. */
export function registerDynamicTargetProfile(
  reg: ForkRegistration,
  externalCompiler?: ExternalForkCompiler,
): TargetProfile {
  const base = BASE_PROFILES[reg.baseRuntime] ?? dfuTarget;
  const subdir = normalizeSubdir(reg.hooks?.exportSubdir);
  const shortLabel = reg.shortLabel.trim() || reg.name.trim() || String(reg.id);
  const label = reg.name.trim() || shortLabel;

  const profile: TargetProfile = {
    id: reg.id,
    label,
    shortLabel,
    summary: `${label} (${base.shortLabel} runtime base)`,
    capabilityMatrix: { ...base.capabilityMatrix },
    async compile(input, options) {
      if (externalCompiler) {
        try {
          const raw = await externalCompiler(buildForkHookCompileRequest(reg.id, input, options));
          return { ...assertHookCompileResult(raw), target: reg.id, label };
        } catch (err) {
          return forkHookFailureResult(reg.id, label, err);
        }
      }
      const res = await base.compile(input, options);
      if (!subdir) {
        return {
          ...res,
          target: reg.id,
          label,
        };
      }
      const files = res.files.map((f) => ({
        ...f,
        path: `${subdir}/${f.path.replace(/^\/+/, '')}`,
      }));
      const ledger = res.ledger.map((e) => ({
        ...e,
        outputPaths: e.outputPaths.map((p) => `${subdir}/${p.replace(/^\/+/, '')}`),
      }));
      return {
        ...res,
        target: reg.id,
        label,
        files,
        ledger,
      };
    },
  };

  dynamicProfiles.set(reg.id, profile);
  TARGET_PROFILES[reg.id] = profile;
  return profile;
}

/** Removes a non-primary dynamic target profile from the active runtime registry. */
export function unregisterDynamicTargetProfile(id: string): void {
  if (id === 'dfu' || id === 'dfo') return;
  dynamicProfiles.delete(id);
  if (id === 'bunnyfall') {
    TARGET_PROFILES.bunnyfall = bunnyfallTarget;
  } else {
    delete TARGET_PROFILES[id];
  }
}

export function getTargetProfile(target: TargetId): TargetProfile {
  return dynamicProfiles.get(target) ?? TARGET_PROFILES[target] ?? dfuTarget;
}
