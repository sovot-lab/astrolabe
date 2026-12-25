import { afterEach, describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, defaultStageEnvironment, migrateDocumentToV4 } from '@astrolabe/core';
import {
  HOOK_COMPILE_SCHEMA,
  registerDynamicTargetProfile,
  TARGET_PROFILES,
  unregisterDynamicTargetProfile,
  type ForkHookCompileRequest,
  type ForkRegistration,
} from '@astrolabe/targets';

const REG: ForkRegistration = {
  id: 'ironreach',
  name: 'Ironreach Overhaul',
  shortLabel: 'Ironreach',
  baseRuntime: 'dfu',
  source: 'manifest',
  hooks: { compilerAdapter: 'hooks/compile.mjs', exportSubdir: 'IronreachExport' },
};

function validResult(path = 'Ironreach/stage.txt') {
  return {
    files: [{ path, mime: 'text/plain', bytes: new TextEncoder().encode('ok') }],
    diagnostics: [],
    ledger: [],
    summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: '0 native' },
    manifest: {},
  };
}

afterEach(() => unregisterDynamicTargetProfile(REG.id));

describe('astrolabe-fork/1 compiler hook contract', () => {
  it('sends a validated astrolabe-doc/4 project and stageId, and stamps the fork label on valid results', async () => {
    const seen: ForkHookCompileRequest[] = [];
    const profile = registerDynamicTargetProfile(REG, async (req) => {
      seen.push(req);
      return validResult();
    });
    const doc = createTwoRoomCryptFixture();
    const project = migrateDocumentToV4(doc);
    project.stageOrder.push('yard');
    project.stages.yard = {
      ...structuredClone(project.stages[project.entryStageId]!),
      id: 'yard', name: 'Yard', kind: 'outdoor_parcel', environment: defaultStageEnvironment('outdoor_parcel'),
    };

    const res = await profile.compile(doc, { versionGate: 'main', project, stageId: 'yard' });
    expect(res.target).toBe('ironreach');
    expect(res.label).toBe('Ironreach Overhaul');
    expect(res.files.map((f) => f.path)).toEqual(['Ironreach/stage.txt']);
    expect(seen[0]!.schema).toBe(HOOK_COMPILE_SCHEMA);
    expect(seen[0]!.action).toBe('compileDocument');
    expect(seen[0]!.project.schema).toBe('astrolabe-doc/4');
    expect(seen[0]!.project.stageOrder).toEqual([project.entryStageId, 'yard']);
    expect(seen[0]!.stageId).toBe('yard');
    expect(seen[0]!.options).toEqual({ versionGate: 'main' });
    expect('document' in seen[0]!).toBe(false);

    await profile.compile(doc);
    expect(seen[1]!.project.schema).toBe('astrolabe-doc/4');
    expect(seen[1]!.stageId).toBe(seen[1]!.project.entryStageId);
  });

  it('passes a v4 project input to the hook as the same object, defaulting stageId to the entry stage', async () => {
    const seen: ForkHookCompileRequest[] = [];
    const profile = registerDynamicTargetProfile(REG, async (req) => {
      seen.push(req);
      return validResult();
    });
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    project.stageOrder.push('yard');
    project.stages.yard = {
      ...structuredClone(project.stages[project.entryStageId]!),
      id: 'yard', name: 'Yard', kind: 'outdoor_parcel', environment: defaultStageEnvironment('outdoor_parcel'),
    };
    await profile.compile(project);
    await profile.compile(project, { stageId: 'yard' });
    expect(seen[0]!.project).toBe(project);
    expect(seen[0]!.stageId).toBe(project.entryStageId);
    expect(seen[1]!.project).toBe(project);
    expect(seen[1]!.stageId).toBe('yard');
  });

  it('compiles a v4 project input in the built-in runtimes at the requested stage', async () => {
    const doc = createTwoRoomCryptFixture();
    const project = migrateDocumentToV4(doc);
    const empty = { ...structuredClone(project.stages[project.entryStageId]!), id: 'empty', name: 'Empty', nodes: {}, rootOrder: [], children: {} };
    project.stageOrder.push('empty');
    project.stages.empty = empty;
    for (const target of ['dfu', 'dfo', 'bunnyfall'] as const) {
      const fromDoc = await TARGET_PROFILES[target].compile(doc);
      const fromProject = await TARGET_PROFILES[target].compile(project);
      const fromEmpty = await TARGET_PROFILES[target].compile(project, { stageId: 'empty' });
      expect(fromProject.summary.totalInputs).toBe(fromDoc.summary.totalInputs);
      expect(fromProject.summary.totalInputs).toBeGreaterThan(0);
      expect(fromEmpty.summary.totalInputs).toBe(0);
      await expect(TARGET_PROFILES[target].compile(project, { stageId: 'nowhere' })).rejects.toThrow(/stageId 'nowhere'/);
    }
  });

  it.each([
    ['throws', async () => { throw new Error('hook crashed'); }, /hook crashed/],
    ['returns null', async () => null, /result is not an object/],
    ['omits summary', async () => ({ ...validResult(), summary: undefined }), /summary is missing/],
    ['claims a non-boolean zeroSilentDrops', async () => ({ ...validResult(), summary: { ...validResult().summary, zeroSilentDrops: 'yes' } }), /zeroSilentDrops/],
    ['returns files without bytes', async () => ({ ...validResult(), files: [{ path: 'x.json' }] }), /Uint8Array bytes/],
  ])('reports FORK_HOOK_FAILED with no base files when the hook %s', async (_label, hook, pattern) => {
    const profile = registerDynamicTargetProfile(REG, hook);
    const res = await profile.compile(createTwoRoomCryptFixture());
    expect(res.target).toBe('ironreach');
    expect(res.files).toEqual([]);
    expect(res.ledger).toEqual([]);
    expect(res.summary.zeroSilentDrops).toBe(false);
    expect(res.diagnostics).toHaveLength(1);
    expect(res.diagnostics[0]).toMatchObject({ severity: 'error', code: 'FORK_HOOK_FAILED' });
    expect(res.diagnostics[0]!.message).toMatch(pattern);
  });

  it('rejects a stageId that is not part of the project before calling the hook', async () => {
    let called = false;
    const profile = registerDynamicTargetProfile(REG, async () => {
      called = true;
      return validResult();
    });
    const doc = createTwoRoomCryptFixture();
    const res = await profile.compile(doc, { project: migrateDocumentToV4(doc), stageId: 'nowhere' });
    expect(called).toBe(false);
    expect(res.diagnostics[0]!.code).toBe('FORK_HOOK_FAILED');
    expect(res.diagnostics[0]!.message).toMatch(/stageId 'nowhere'/);
  });

  it('still compiles through the base runtime with the export subdir when no compiler hook is registered', async () => {
    const profile = registerDynamicTargetProfile(REG);
    const res = await profile.compile(createTwoRoomCryptFixture());
    expect(res.summary.zeroSilentDrops).toBe(true);
    expect(res.files.length).toBeGreaterThan(0);
    expect(res.files.every((f) => f.path.startsWith('IronreachExport/'))).toBe(true);
  });
});
