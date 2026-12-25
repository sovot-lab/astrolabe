import {
  createTwoRoomCryptFixture,
  packAstrolabeProjectV4,
  ProjectStore,
  unpackAstrolabeProjectV4,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import type { CompileResult, TargetId } from './types.ts';
import { getTargetProfile, TARGET_PROFILES } from './registry.ts';

export { getTargetProfile, TARGET_PROFILES };

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  compileResult?: CompileResult;
}

function argValue(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx < 0 || idx + 1 >= argv.length) return undefined;
  return argv[idx + 1];
}

/**
 * Pure CLI dispatcher callable from Node scripts or automated Vitest specs
 * without requiring child process spawning.
 */
export async function runTargetsCli(
  argv: readonly string[],
  loadDoc?: (path: string) => Promise<AstrolabeDocument | AstrolabeProjectV4 | { project: AstrolabeProjectV4; blobs: Record<string, Uint8Array> }>,
): Promise<CliResult> {
  const cmd = argv[0];
  if (!cmd || cmd === '--help' || cmd === '-h') {
    return {
      exitCode: 0,
      stdout: 'Usage: astrolabe-targets <compile|lint|roundtrip> --target <bunnyfall|dfu|dfo> [--input <path>]',
      stderr: '',
    };
  }

  const inputPath = argValue(argv, '--input');
  const loaded = inputPath && loadDoc ? await loadDoc(inputPath) : createTwoRoomCryptFixture();
  const blobs = 'project' in loaded ? loaded.blobs : {};
  const store = new ProjectStore('project' in loaded ? loaded.project : loaded);

  if (cmd === 'roundtrip') {
    const packed = await packAstrolabeProjectV4(store.snapshot);
    const { project } = await unpackAstrolabeProjectV4(packed);
    const nodes = project.stageOrder.reduce((sum, id) => sum + Object.keys(project.stages[id]!.nodes).length, 0);
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        ok: true,
        id: project.id,
        schema: project.schema,
        bytes: packed.byteLength,
        stages: project.stageOrder.length,
        nodes,
      }),
      stderr: '',
    };
  }

  const targetArg = (argValue(argv, '--target') ?? 'bunnyfall') as TargetId;
  if (!Object.hasOwn(TARGET_PROFILES, targetArg)) {
    return {
      exitCode: 2,
      stdout: '',
      stderr: `Unknown target '${targetArg}'. Expected bunnyfall, dfu, or dfo.`,
    };
  }

  const profile = TARGET_PROFILES[targetArg];
  const result = await profile.compile(store.snapshot, { stageId: store.currentStageId, assetMode: store.assetMode, getBlob: (hash) => blobs[hash] });

  if (cmd === 'lint') {
    return {
      exitCode: result.summary.zeroSilentDrops ? 0 : 1,
      stdout: JSON.stringify({
        target: targetArg,
        zeroSilentDrops: result.summary.zeroSilentDrops,
        summary: result.summary,
        diagnostics: result.diagnostics.map((d) => ({
          code: d.code,
          severity: d.severity,
          nodeId: d.nodeId,
          message: d.message,
        })),
      }),
      stderr: '',
      compileResult: result,
    };
  }

  if (cmd === 'compile') {
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        target: targetArg,
        files: result.files.map((f) => f.path),
        summary: result.summary,
      }),
      stderr: '',
      compileResult: result,
    };
  }

  return {
    exitCode: 2,
    stdout: '',
    stderr: `Unknown command '${cmd}'`,
  };
}
