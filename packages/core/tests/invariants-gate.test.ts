import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const PACKAGES_DIR = path.join(REPO_ROOT, 'packages');
const SOURCE_EXT = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', 'dist-installers']);

const FIXTURE_ID = /room-(?:a-entry|b-shell|b-shrine|b-reliquary)/;
const PERSONAL_PATH = /bunnyfall-latest|astrolabe-proto-v2|astrolabe-src|spell-icons|C:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)(?!someone\b|devuser\b)[A-Za-z0-9._-]+(?:\\{1,2}|\/)(?:AppData|Desktop|Documents|\.gemini)|\/home\/(?!u\b|devuser\b)[A-Za-z0-9._-]+\/(?!Games\/Daggerfall|Applications\/Daggerfall|\.local\/share\/Steam)|ssh:\/\/[^/\s]+\/|C:(?:\\{1,2}|\/)Daggerfall(?:\\{1,2}|\/)(?!(?:ARENA2|DaggerfallGameFiles|Daggerfall)(?:\\|\/|\b|$))[A-Za-z0-9._-]+/i;
const INNER_HTML = /innerHTML/;
const RETIRED_STORE = /\bDocStore\b/;

function listSources(dir: string, out: string[] = []): string[] {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) listSources(path.join(dir, ent.name), out);
    } else if (SOURCE_EXT.test(ent.name) && !ent.name.endsWith('.d.ts')) {
      out.push(path.join(dir, ent.name));
    }
  }
  return out;
}

/** Production sources: every packages/<pkg>/src tree plus the desktop main and preload scripts. */
function productionSources(): string[] {
  const files: string[] = [];
  for (const pkg of fs.readdirSync(PACKAGES_DIR)) {
    const src = path.join(PACKAGES_DIR, pkg, 'src');
    if (fs.existsSync(src)) listSources(src, files);
  }
  files.push(path.join(PACKAGES_DIR, 'desktop', 'main.cjs'), path.join(PACKAGES_DIR, 'desktop', 'preload.cjs'));
  return files;
}

function violations(files: readonly string[], pattern: RegExp): string[] {
  const out: string[] = [];
  for (const file of files) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (pattern.test(line)) out.push(`${path.relative(REPO_ROOT, file)}:${i + 1}`);
    });
  }
  return out;
}

const MCP_MAX_LINES = 700;

/** True when the import or export-from declaration is erased at compile time. */
function isTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) {
    const clause = node.exportClause;
    return node.isTypeOnly || (!!clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((e) => e.isTypeOnly));
  }
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const named = clause.namedBindings;
  return !clause.name && !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
}

/** Module paths that a source file loads at runtime. */
function runtimeSpecifiers(file: string): string[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnly(node)) out.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) out.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

function resolveRelative(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) return undefined;
  const base = path.resolve(path.dirname(from), specifier);
  const candidates = [base, `${base}.ts`, base.replace(/\.js$/, '.ts'), path.join(base, 'index.ts')];
  return candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
}

/** Tarjan's strongly connected components; returns each group of nodes that import one another. */
function findCycles(graph: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];
  const visit = (node: string): void => {
    const order = index.size;
    index.set(node, order);
    low.set(node, order);
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node)!, index.get(next)!));
      }
    }
    if (low.get(node) !== order) return;
    const group = stack.splice(stack.indexOf(node));
    for (const member of group) onStack.delete(member);
    if (group.length > 1 || graph.get(node)?.includes(node)) cycles.push(group.sort());
  };
  for (const node of graph.keys()) if (!index.has(node)) visit(node);
  return cycles;
}

function runtimeImportGraph(srcDir: string): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  for (const file of listSources(srcDir)) {
    const targets = runtimeSpecifiers(file)
      .map((s) => resolveRelative(file, s))
      .filter((t): t is string => t !== undefined);
    graph.set(file, targets);
  }
  return graph;
}

describe('CI invariant gates', () => {
  const sources = productionSources();

  it('scans every package source tree plus the desktop entry scripts', () => {
    const rel = sources.map((f) => path.relative(PACKAGES_DIR, f).split(path.sep).join('/'));
    for (const pkg of ['client', 'core', 'desktop', 'mcp', 'spatial', 'targets']) {
      expect(rel.some((f) => f.startsWith(`${pkg}/src/`)), pkg).toBe(true);
    }
    expect(rel).toEqual(expect.arrayContaining(['desktop/main.cjs', 'desktop/preload.cjs']));
  });

  it('has zero hardcoded Two-Room Crypt node IDs in production source', () => {
    expect(violations(sources, FIXTURE_ID)).toEqual([]);
  });

  it('has zero personal developer repo or tool paths in production source', () => {
    expect(violations(sources, PERSONAL_PATH)).toEqual([]);
  });

  it('has zero personal developer repo or tool paths in tests, scripts, dfu-runtime, and README', () => {
    const repoFiles: string[] = [];
    for (const pkg of fs.readdirSync(PACKAGES_DIR)) {
      const testsDir = path.join(PACKAGES_DIR, pkg, 'tests');
      if (fs.existsSync(testsDir)) listSources(testsDir, repoFiles);
    }
    const scriptsDir = path.join(REPO_ROOT, 'scripts');
    if (fs.existsSync(scriptsDir)) listSources(scriptsDir, repoFiles);
    const dfuDir = path.join(REPO_ROOT, 'dfu-runtime');
    if (fs.existsSync(dfuDir)) {
      for (const ent of fs.readdirSync(dfuDir, { withFileTypes: true })) {
        if (ent.isFile() && /\.(?:md|json|cs)$/.test(ent.name)) repoFiles.push(path.join(dfuDir, ent.name));
      }
      const dfuScripts = path.join(dfuDir, 'Scripts');
      if (fs.existsSync(dfuScripts)) {
        for (const ent of fs.readdirSync(dfuScripts, { withFileTypes: true })) {
          if (ent.isFile() && ent.name.endsWith('.cs')) repoFiles.push(path.join(dfuScripts, ent.name));
        }
      }
    }
    const readme = path.join(REPO_ROOT, 'README.md');
    if (fs.existsSync(readme)) repoFiles.push(readme);
    const selfPath = path.resolve(__filename);
    const scanned = repoFiles.filter((f) => path.resolve(f) !== selfPath);
    expect(violations(scanned, PERSONAL_PATH)).toEqual([]);
  });

  it('has zero references to the retired DocStore in production source', () => {
    expect(violations(sources, RETIRED_STORE)).toEqual([]);
    expect(RETIRED_STORE.test('new DocStore(doc)')).toBe(true);
    expect(RETIRED_STORE.test('new ProjectStore(doc)')).toBe(false);
  });

  it('has zero innerHTML in the studio client', () => {
    const client = listSources(path.join(PACKAGES_DIR, 'client', 'src', 'studio')).filter((f) => f.endsWith('.ts'));
    expect(client.length).toBeGreaterThan(20);
    expect(violations(client, INNER_HTML)).toEqual([]);
  });

  it('has zero runtime import cycles inside any package source tree', () => {
    const cycles = fs.readdirSync(PACKAGES_DIR).flatMap((pkg) => {
      const src = path.join(PACKAGES_DIR, pkg, 'src');
      return fs.existsSync(src) ? findCycles(runtimeImportGraph(src)) : [];
    });
    const report = cycles.map((c) => `cycle: ${c.map((f) => path.relative(REPO_ROOT, f)).join(', ')}`);
    expect(report).toEqual([]);
  });

  it('finds a cycle in a graph that has one and none in a graph without', () => {
    const cyclic = new Map([['a', ['b']], ['b', ['c']], ['c', ['a']], ['d', ['a']]]);
    const acyclic = new Map([['a', ['b', 'c']], ['b', ['c']], ['c', []]]);
    expect(findCycles(cyclic)).toEqual([['a', 'b', 'c']]);
    expect(findCycles(acyclic)).toEqual([]);
  });

  it(`keeps every MCP source file at or under ${MCP_MAX_LINES} lines`, () => {
    const src = path.join(PACKAGES_DIR, 'mcp', 'src');
    const over = listSources(src)
      .map((file) => ({ file, lines: fs.readFileSync(file, 'utf8').replace(/\n$/, '').split('\n').length }))
      .filter(({ lines }) => lines > MCP_MAX_LINES)
      .map(({ file, lines }) => `${path.relative(REPO_ROOT, file)}: ${lines}`);
    expect(over).toEqual([]);
  });

  it('catches each pattern it guards against', () => {
    for (const id of ['room-a-entry', 'room-b-shell', 'room-b-shrine', 'room-b-shrine-trigger', 'room-b-reliquary']) {
      expect(FIXTURE_ID.test(`doc.nodes['${id}']`), id).toBe(true);
    }
    for (const p of ['bunnyfall-latest', 'astrolabe-proto-v2', 'astrolabe-src', 'spell-icons', "'C:\\\\Daggerfall\\\\LocalFork'", 'C:/Daggerfall/LocalFork', 'C:\\Users\\Alice\\Desktop\\foo', '/home/alice/bar', 'ssh://build-host/repo', 'C:\\Daggerfall\\OtherProject', 'C:\\Daggerfall\\EditorCopy']) {
      expect(PERSONAL_PATH.test(p), p).toBe(true);
    }
    expect(PERSONAL_PATH.test('C:\\Daggerfall\\ARENA2')).toBe(false);
    expect(FIXTURE_ID.test('room-a-floor')).toBe(false);
  });
});
