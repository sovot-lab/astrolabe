import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  discoverNearbyForks,
  inspectAnyForkDir,
  readForkManifest,
} = require('../src/forkDetect.cjs');

const WORKER_PATH = path.resolve(__dirname, '../src/forkTerrainWorker.mjs');

/** Scratch folders live in the repository's ignored tmp/ folder, not the system temp folder. */
function scratchRoot(): string {
  const root = path.resolve(__dirname, '..', '..', '..', 'tmp');
  mkdirSync(root, { recursive: true });
  return root;
}

function callWorker(msg: Record<string, unknown>): Promise<any> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_PATH);
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Worker timed out'));
    }, 10000);
    worker.on('message', (reply) => {
      if (reply.type) return;
      clearTimeout(timer);
      void worker.terminate();
      resolve(reply);
    });
    worker.on('error', (err) => {
      clearTimeout(timer);
      void worker.terminate();
      reject(err);
    });
    worker.postMessage(msg);
  });
}

/** Minimal two-stage astrolabe-doc/4 project; the worker checks schema and stage membership only. */
const HOOK_PROJECT = {
  schema: 'astrolabe-doc/4',
  id: 'hook-test',
  title: 'Crypt Alpha',
  entryStageId: 'crypt',
  stageOrder: ['crypt', 'yard'],
  stages: { crypt: { id: 'crypt' }, yard: { id: 'yard' } },
  assets: {},
};

function compileMessage(id: number, forkRoot: string, hooks: Record<string, unknown>): Record<string, unknown> {
  return { id, kind: 'compile', targetId: 'ironreach', baseRuntime: 'dfo', forkRoot, hooks, project: HOOK_PROJECT, stageId: 'yard', options: { versionGate: 'main', blocksBsa: { junk: true } } };
}

const COMPILE_HOOK_ESM = [
  'export function compileDocument(input) {',
  '  const echo = { schema: input.schema, action: input.action, targetId: input.targetId, forkDir: input.forkDir,',
  '    projectSchema: input.project.schema, stageOrder: input.project.stageOrder, stageId: input.stageId,',
  '    options: input.options, hasDocument: "document" in input };',
  '  return {',
  '    label: "Ironreach Tier 2",',
  '    files: [{ path: "Ironreach/stage.txt", mime: "text/plain", contentText: JSON.stringify(echo) }],',
  '    diagnostics: [],',
  '    ledger: [],',
  '    summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0,',
  '      runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: "0 native" },',
  '  };',
  '}',
].join('\n');

const EXPECTED_COMPILE_ECHO = (forkDir: string) => ({
  schema: 'astrolabe-hook-compile/1',
  action: 'compileDocument',
  targetId: 'ironreach',
  forkDir,
  projectSchema: 'astrolabe-doc/4',
  stageOrder: ['crypt', 'yard'],
  stageId: 'yard',
  options: { versionGate: 'main' },
  hasDocument: false,
});

describe('Extensible astrolabe-fork/1 manifests and Tier 2 / Tier 3 worker hooks', () => {
  it('validates astrolabe-fork.json manifests and rejects path traversal hooks', () => {
    const tmp = mkdtempSync(path.join(scratchRoot(), 'astrolabe-fork-manifest-'));
    try {
      const validDir = path.join(tmp, 'Ironreach');
      mkdirSync(validDir, { recursive: true });
      writeFileSync(
        path.join(validDir, 'astrolabe-fork.json'),
        JSON.stringify({
          schema: 'astrolabe-fork/1',
          id: 'ironreach',
          name: 'Ironreach Overhaul',
          shortLabel: 'Ironreach',
          baseRuntime: 'dfo',
          hooks: {
            terrainAdapter: 'hooks/terrain.mjs',
            compilerAdapter: 'hooks/compile.mjs',
            exportSubdir: 'IronreachExport',
          },
          capabilities: { skyboxes: ['night'], lighting: true },
        }),
      );
      const insp = inspectAnyForkDir(validDir, {
        existsSync,
        readFileSync: (p: string, enc: 'utf8') => readFileSync(p, enc),
        platform: process.platform,
      });
      expect(insp.valid).toBe(true);
      expect(insp.id).toBe('ironreach');
      expect(insp.shortLabel).toBe('Ironreach');
      expect(insp.baseRuntime).toBe('dfo');
      expect(insp.hasCompilerHook).toBe(true);
      expect(insp.profile.hasTerrainGen).toBe(true);
      expect('capabilities' in insp).toBe(false);

      const badTraversal = path.join(tmp, 'BadEscape');
      mkdirSync(badTraversal, { recursive: true });
      writeFileSync(
        path.join(badTraversal, 'astrolabe-fork.json'),
        JSON.stringify({
          schema: 'astrolabe-fork/1',
          name: 'Escape Fork',
          baseRuntime: 'dfu',
          hooks: { terrainAdapter: '../../outside.mjs' },
        }),
      );
      const badRes = readForkManifest(badTraversal, {
        existsSync,
        readFileSync: (p: string, enc: 'utf8') => readFileSync(p, enc),
        platform: process.platform,
      });
      expect(badRes.valid).toBe(false);
      expect(badRes.error).toContain('escapes');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('executes Tier 2 ESM hooks with astrolabe-hook-compile/1 and astrolabe-hook-terrain/1 payloads', async () => {
    const tmp = mkdtempSync(path.join(scratchRoot(), 'astrolabe-fork-tier2-'));
    try {
      mkdirSync(path.join(tmp, 'hooks'), { recursive: true });
      writeFileSync(
        path.join(tmp, 'hooks', 'terrain.mjs'),
        [
          'import fs from "node:fs";',
          'import path from "node:path";',
          'export function sampleTerrain(input) {',
          '  fs.writeFileSync(path.join(input.forkDir, "terrain-input.json"), JSON.stringify(input));',
          '  const samples = new Float32Array(129 * 129).fill(42.5 + (input.px % 5));',
          '  const tilemap = new Uint8Array(128 * 128).fill(2);',
          '  return { samples, tilemap, avg: 42.5, naturePacked: [] };',
          '}',
        ].join('\n'),
      );
      writeFileSync(path.join(tmp, 'hooks', 'compile.mjs'), COMPILE_HOOK_ESM);
      writeFileSync(path.join(tmp, 'hooks', 'no-summary.mjs'), 'export function compileDocument() { return { files: [], diagnostics: [], ledger: [] }; }\n');

      const terrainReply = await callWorker({
        id: 1, kind: 'terrain', targetId: 'ironreach', baseRuntime: 'dfo', forkRoot: tmp, arena2Root: '',
        hooks: { terrainAdapter: 'hooks/terrain.mjs' }, px: 10, py: 20, hasLocation: false,
      });
      expect(terrainReply.ok).toBe(true);
      expect(terrainReply.engine).toBe('live-fork-worker');
      expect(terrainReply.samples.length).toBe(129 * 129);
      expect(terrainReply.samples[0]).toBeCloseTo(42.5, 4);
      const terrainInput = JSON.parse(readFileSync(path.join(tmp, 'terrain-input.json'), 'utf8'));
      expect(terrainInput).toEqual({
        schema: 'astrolabe-hook-terrain/1', action: 'sampleTerrain', targetId: 'ironreach', px: 10, py: 20,
        arena2Dir: null, forkDir: tmp, hasLocation: false, locationRect: null, climateType: 231,
      });

      const compileReply = await callWorker(compileMessage(2, tmp, { compilerAdapter: 'hooks/compile.mjs' }));
      expect(compileReply.ok).toBe(true);
      expect(compileReply.result.files[0].path).toBe('Ironreach/stage.txt');
      expect(JSON.parse(new TextDecoder().decode(compileReply.result.files[0].bytes))).toEqual(EXPECTED_COMPILE_ECHO(tmp));
      expect(compileReply.result.summary.zeroSilentDrops).toBe(true);

      const noSummary = await callWorker(compileMessage(3, tmp, { compilerAdapter: 'hooks/no-summary.mjs' }));
      expect(noSummary.ok).toBe(false);
      expect(noSummary.result).toBeUndefined();
      expect(noSummary.error).toMatch(/INVALID_HOOK_RESPONSE: summary is missing/);

      const legacy = await callWorker({ ...compileMessage(4, tmp, { compilerAdapter: 'hooks/compile.mjs' }), project: undefined, document: { id: 'v3', title: 'Old' } });
      expect(legacy.ok).toBe(false);
      expect(legacy.error).toMatch(/astrolabe-doc\/4/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('executes Tier 3 CLI hooks with versioned stdin payloads and rejects malformed responses', async () => {
    const tmp = mkdtempSync(path.join(scratchRoot(), 'astrolabe-fork-tier3-'));
    try {
      writeFileSync(
        path.join(tmp, 'cli-hook.mjs'),
        [
          'import fs from "node:fs";',
          'const input = JSON.parse(fs.readFileSync(0, "utf8"));',
          'if (input.schema === "astrolabe-hook-terrain/1" && input.action === "sampleTerrain") {',
          '  const samples = new Array(129 * 129).fill(18.25);',
          '  const tilemap = input.px === 99 ? [] : new Array(128 * 128).fill(1);',
          '  process.stdout.write(JSON.stringify({ samples, tilemap, avg: 18.25 }));',
          '} else if (input.schema === "astrolabe-hook-compile/1" && input.action === "compileDocument") {',
          '  const echo = { schema: input.schema, action: input.action, targetId: input.targetId, forkDir: input.forkDir,',
          '    projectSchema: input.project.schema, stageOrder: input.project.stageOrder, stageId: input.stageId,',
          '    options: input.options, hasDocument: "document" in input };',
          '  const summary = input.options.idRange === 7 ? undefined : { totalInputs: 0, accountedInputs: 0, nativeCount: 0,',
          '    adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: "cli" };',
          '  process.stdout.write(JSON.stringify({ label: "RustyCLI", diagnostics: [], ledger: [], summary,',
          '    files: [{ path: "cli-out.json", mime: "application/json", contentText: JSON.stringify(echo) }] }));',
          '} else {',
          '  process.exit(3);',
          '}',
        ].join('\n'),
      );
      const hooks = { terrainCommand: ['$NODE', './cli-hook.mjs'], compilerCommand: ['$NODE', './cli-hook.mjs'] };
      const terrainMsg = { kind: 'terrain', targetId: 'cli-fork', baseRuntime: 'dfu', forkRoot: tmp, arena2Root: '', hooks, py: 6, hasLocation: false };

      const terrainReply = await callWorker({ ...terrainMsg, id: 5, px: 5 });
      expect(terrainReply.ok).toBe(true);
      expect(terrainReply.avg).toBeCloseTo(18.25, 4);
      const badTerrain = await callWorker({ ...terrainMsg, id: 6, px: 99 });
      expect(badTerrain.ok).toBe(false);
      expect(badTerrain.error).toMatch(/INVALID_HOOK_RESPONSE: terrain hook must return a 128x128 tilemap/);

      const compileReply = await callWorker({ ...compileMessage(7, tmp, hooks), targetId: 'cli-fork' });
      expect(compileReply.ok).toBe(true);
      expect(compileReply.result.files[0].path).toBe('cli-out.json');
      expect(JSON.parse(new TextDecoder().decode(compileReply.result.files[0].bytes))).toEqual({ ...EXPECTED_COMPILE_ECHO(tmp), targetId: 'cli-fork' });

      const noSummary = await callWorker({ ...compileMessage(8, tmp, hooks), options: { idRange: 7 } });
      expect(noSummary.ok).toBe(false);
      expect(noSummary.error).toMatch(/INVALID_HOOK_RESPONSE: summary is missing/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('discovers manifest forks read-only in nearby home Games folders without executing code', () => {
    const tmp = mkdtempSync(path.join(scratchRoot(), 'astrolabe-discover-'));
    try {
      const forkDir = path.join(tmp, 'Games', 'CustomFork');
      mkdirSync(forkDir, { recursive: true });
      writeFileSync(
        path.join(forkDir, 'astrolabe-fork.json'),
        JSON.stringify({
          schema: 'astrolabe-fork/1',
          id: 'custom-fork',
          name: 'Custom Fork',
          shortLabel: 'CustomFork',
          baseRuntime: 'dfu',
        }),
      );
      const found = discoverNearbyForks({
        env: { ASTROLABE_DISABLE_AUTODETECT: '0' },
        homeDir: tmp,
        platform: process.platform,
        existsSync,
        readFileSync: (p: string, enc: 'utf8') => readFileSync(p, enc),
        readdirSync,
      });
      expect(found.some((c: any) => c.id === 'custom-fork' && c.shortLabel === 'CustomFork')).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
