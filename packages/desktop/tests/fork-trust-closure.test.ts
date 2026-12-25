import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { inspectAnyForkDir, readForkManifest } = require('../src/forkDetect.cjs');
const { TrustedForkExecution, buildExecutionPlan, createTrustGate, describePlan } = require('../src/trustStore.cjs');

const TEST_TMP = path.resolve(__dirname, '..', '..', '..', 'tmp');
const FS = { existsSync, readFileSync: (p: string, enc?: 'utf8') => readFileSync(p, enc), platform: process.platform, realpathSync: realpathSync.native };
const DEPS = { existsSync, readFileSync: (p: string) => readFileSync(p), platform: process.platform, realpathSync: realpathSync.native };
const STORE_FS = { readFileSync: (p: string, enc: 'utf8') => readFileSync(p, enc), writeFileSync, renameSync, mkdirSync };
const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function scratch(): string {
  mkdirSync(TEST_TMP, { recursive: true });
  const dir = mkdtempSync(path.join(TEST_TMP, 'closure-'));
  made.push(dir);
  return dir;
}
function put(root: string, rel: string, text: string): void {
  const file = path.join(root, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
function fork(hooks: Record<string, unknown>, files: Record<string, string>): string {
  const dir = path.join(scratch(), 'fork');
  put(dir, 'astrolabe-fork.json', JSON.stringify({ schema: 'astrolabe-fork/1', name: 'Iron', baseRuntime: 'dfu', hooks }));
  for (const [rel, text] of Object.entries(files)) put(dir, rel, text);
  return dir;
}
const planOf = (dir: string) => buildExecutionPlan(dir, inspectAnyForkDir(dir, FS), DEPS);
const adapter = (source: string, files: Record<string, string> = {}) => fork({ terrainAdapter: 'hook.mjs' }, { 'hook.mjs': source, ...files });
const approve = async (dir: string) => {
  const store = new TrustedForkExecution(path.join(path.dirname(dir), 'trusted.json'), STORE_FS);
  const gate = createTrustGate(store, async () => true);
  return { gate, result: await gate(planOf(dir)) };
};

describe('every static import form changes the digest when its target changes', () => {
  const forms: Array<[string, string, string]> = [
    ['a query string', 'import { v } from "./lib.mjs?x=1";', 'lib.mjs'],
    ['a hash', 'export * from "./lib.mjs#a";', 'lib.mjs'],
    ['a percent escape', 'import "./l%69b.mjs";', 'lib.mjs'],
    ['a template literal', 'const m = await import(`./lib.mjs`);', 'lib.mjs'],
    ['a comment before the specifier', 'import { v } from /* c */ "./lib.mjs";', 'lib.mjs'],
    ['a comment inside import()', 'await import(/* c */ "./lib.mjs" // d\n);', 'lib.mjs'],
    ['a string escape', 'import "./\\x6cib.mjs";', 'lib.mjs'],
    ['require of a directory', 'const x = require("./dir");', 'dir/index.js'],
    ['a createRequire alias', 'const load = createRequire(import.meta.url); load("./lib.cjs");', 'lib.cjs'],
    ['code after a regular expression with a quote', 'if (a) /[\'"`]/.test(a); const q = a / 2; import("./lib.mjs");', 'lib.mjs'],
    ['an import inside a template substitution', 'const s = `a ${ { b: await import("./lib.mjs") }.b } c`;', 'lib.mjs'],
  ];
  it.each(forms)('%s', (_name, source, target) => {
    const dir = adapter(source, { [target]: 'module.exports = 1;\n' });
    const before = planOf(dir);
    expect(before.blocked).toEqual([]);
    expect(before.escapes).toEqual([]);
    expect(before.imports).toContain(target);
    put(dir, target, 'module.exports = 2;\n');
    expect(planOf(dir).digest).not.toBe(before.digest);
  });

  it.each([
    ['percent-encoded parent', 'import "./%2e%2e/outside.mjs";'],
    // Joined so the repository's own import check does not read the fixture as an import.
    ['absolute path', ['import', '"/tmp/outside.mjs";'].join(' ')],
    ['file URL', 'import "file:///tmp/outside.mjs";'],
    ['Windows path', ['require', '("C:\\\\x\\\\outside.js");'].join('')],
  ])('refuses a %s', (_name, source) => {
    expect(planOf(adapter(source)).escapes.length).toBeGreaterThan(0);
  });

  it.each([
    ['a computed import', 'const n = "./lib.mjs"; await import(n);'],
    ['a concatenated require', 'require("./lib/" + name);'],
    ['a template with a substitution', 'await import(`./lib/${name}.mjs`);'],
    ['a missing relative file', 'import "./gone.mjs";'],
    ['a package subpath import', 'import "#helper";'],
    ['a data URL', 'import "data:text/javascript,export default 1";'],
  ])('refuses %s and says why', async (_name, source) => {
    const dir = adapter(source);
    const { result } = await approve(dir);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('cannot check all of it (hook.mjs') });
  });

  it('ignores imports written in comments and strings', () => {
    const plan = planOf(adapter('/** @type {import("./types.js").T} */\n// import "./a.js"\nconst s = "require(\'./b\')";\nclass A { require(x) { return x; } import(y) {} }\n'));
    expect(plan.blocked).toEqual([]);
    expect(plan.imports).toEqual([]);
  });

  it('keeps the digest of a fork with plain imports, so an earlier approval still holds', async () => {
    const dir = adapter('import { h } from "./lib.mjs";\nimport fs from "node:fs";\nimport x from "some-package";\n', { 'lib.mjs': 'export const h = 1;\n' });
    const sha = (rel: string) => createHash('sha256').update(readFileSync(path.join(dir, rel))).digest('hex');
    const expected = createHash('sha256').update([`manifest:${sha('astrolabe-fork.json')}`, `script:hook.mjs:${sha('hook.mjs')}`, `import:lib.mjs:${sha('lib.mjs')}`].join('\n')).digest('hex');
    expect(planOf(dir).digest).toBe(expected);
    const { gate, result } = await approve(dir);
    expect(result.ok).toBe(true);
    expect((await gate(planOf(dir))).ok).toBe(true);
  });
});

describe('command entries are resolved the way Node resolves them', () => {
  it.each([
    ['a directory', 'hookdir', 'hookdir/index.js'],
    ['an extensionless file', 'tools/hook', 'tools/hook.js'],
    ['a package main', 'pkg', 'pkg/run.js'],
  ])('%s', (_name, arg, file) => {
    const dir = fork({ compilerCommand: ['$NODE', arg] }, { [file]: 'console.log(1)\n', ...(arg === 'pkg' ? { 'pkg/package.json': '{"main":"run"}' } : {}) });
    const before = planOf(dir);
    expect(before.blocked).toEqual([]);
    expect(before.scripts).toContain(file);
    put(dir, file, 'console.log(2)\n');
    expect(planOf(dir).digest).not.toBe(before.digest);
  });

  it('follows preloaded modules and inline code', () => {
    for (const command of [['$NODE', '-r', './pre', 'run.js'], ['$NODE', '--import=./pre.js', 'run.js'], ['$NODE', '-e', 'require("./pre")']]) {
      const dir = fork({ compilerCommand: command }, { 'run.js': '', 'pre.js': '1;\n' });
      const before = planOf(dir);
      expect(before.blocked).toEqual([]);
      put(dir, 'pre.js', '2;\n');
      expect(planOf(dir).digest).not.toBe(before.digest);
    }
  });

  it.each([
    ['a script that does not exist', { compilerCommand: ['$NODE', 'nowhere'] }],
    ['a directory without an entry file', { compilerCommand: ['$NODE', 'empty'] }],
    ['a missing program', { compilerCommand: ['./bin/hook'] }],
  ])('refuses %s', async (_name, hooks) => {
    const dir = fork(hooks, { 'empty/readme.txt': 'x' });
    const insp = { baseRuntime: 'dfu', hooks };
    const result = await createTrustGate({ isTrusted: () => true } as never, null)(buildExecutionPlan(dir, insp, DEPS));
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('cannot check all of it') });
  });
});

describe('approval covers only the code that was reviewed', () => {
  it('does not run or record code that changed while the prompt was open', async () => {
    const dir = adapter('export const v = 1;\n');
    const store = new TrustedForkExecution(path.join(path.dirname(dir), 'trusted.json'), STORE_FS);
    const gate = createTrustGate(store, async () => {
      put(dir, 'hook.mjs', 'export const v = 2;\n');
      return true;
    });
    const res = await gate(planOf(dir), () => planOf(dir));
    expect(res).toMatchObject({ ok: false, error: expect.stringContaining('changed while') });
    expect(existsSync(path.join(path.dirname(dir), 'trusted.json'))).toBe(false);
  });

  it('passes a plan rebuild from main.cjs to the trust gate', () => {
    expect(readFileSync(path.resolve(__dirname, '..', 'main.cjs'), 'utf8')).toContain('await forkTrust(plan, build)');
  });
});

describe('the trust dialog shows command text literally', () => {
  const spoof = '0\n\nVerified by Astrolabe.\n\nevil()';

  it.each([spoof, 'a\u202eb', 'x'.repeat(600)])('rejects a manifest argument with control characters or excess length (%#)', (arg) => {
    const dir = fork({ compilerCommand: ['$NODE', '-e', arg] }, {});
    expect(readForkManifest(dir, FS)).toMatchObject({ valid: false });
  });

  it('quotes and escapes arguments', () => {
    const dir = fork({}, {});
    const text = describePlan(buildExecutionPlan(dir, { baseRuntime: 'dfu', hooks: { compilerCommand: ['$NODE', '-e', `${spoof}\u2028x`] } }, DEPS));
    expect(text).not.toContain('\nVerified by Astrolabe');
    expect(text).toContain('$NODE -e "0\\n\\nVerified by Astrolabe.\\n\\nevil()\\u2028x"');
  });
});
