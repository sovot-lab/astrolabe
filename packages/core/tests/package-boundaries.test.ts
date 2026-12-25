import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO = path.resolve(__dirname, '../../..');
const PACKAGES_DIR = path.join(REPO, 'packages');
const WORKSPACES = ['core', 'spatial', 'simulation', 'targets', 'client', 'mcp', 'desktop'];
const RETIRED = ['shared', 'exporter'];
const ENGINE_PACKAGES = ['core', 'spatial', 'simulation', 'targets'];
const APP_PACKAGES = ['client', 'mcp', 'desktop'];
const SOURCE_EXT = /\.(ts|mts|cts|js|mjs|cjs|json)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'release']);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isSymbolicLink() || SKIP_DIRS.has(ent.name)) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full));
    else if (ent.isFile() && SOURCE_EXT.test(ent.name)) out.push(full);
  }
  return out;
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
}

/** Every module specifier a source file imports, requires, or re-exports. */
function specifiers(text: string): string[] {
  const out: string[] = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm;
  for (let m = re.exec(text); m; m = re.exec(text)) out.push(m[1]!);
  return out;
}

function workspaceDeps(pkg: string): string[] {
  const json = readJson(path.join(PACKAGES_DIR, pkg, 'package.json'));
  const deps = { ...(json.dependencies as object | undefined), ...(json.devDependencies as object | undefined) };
  return Object.keys(deps).filter((d) => d.startsWith('@astrolabe/'));
}

describe('workspace package boundaries', () => {
  it('has exactly the seven workspace packages and no retired package folders', () => {
    const dirs = fs
      .readdirSync(PACKAGES_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    expect(dirs).toEqual([...WORKSPACES].sort());
    for (const pkg of WORKSPACES) {
      expect(readJson(path.join(PACKAGES_DIR, pkg, 'package.json')).name).toBe(`@astrolabe/${pkg}`);
    }
    const root = readJson(path.join(REPO, 'package.json')) as { workspaces: string[]; scripts: Record<string, string> };
    expect([...root.workspaces].sort()).toEqual(WORKSPACES.map((p) => `packages/${p}`).sort());
    for (const pkg of WORKSPACES) expect(root.scripts.typecheck).toContain(`packages/${pkg}`);
  });

  it('leaves no reference to a retired package in packages/ or the root configs', () => {
    const names = RETIRED.join('|');
    const retiredRef = new RegExp(`@astrolabe/(${names})\\b|packages[\\\\/](${names})\\b|\\.\\./(${names})/`);
    const rootConfigs = ['package.json', 'package-lock.json', 'tsconfig.base.json', 'vitest.config.ts'].map((f) => path.join(REPO, f));
    const offenders = [...walk(PACKAGES_DIR), ...rootConfigs].filter((file) => retiredRef.test(fs.readFileSync(file, 'utf8')));
    expect(offenders.map((f) => path.relative(REPO, f))).toEqual([]);
  });

  it('keeps @astrolabe/core free of every other workspace package', () => {
    expect(workspaceDeps('core')).toEqual([]);
    const coreFiles = [...walk(path.join(PACKAGES_DIR, 'core', 'src')), ...walk(path.join(PACKAGES_DIR, 'core', 'fixtures'))];
    expect(coreFiles.length).toBeGreaterThan(0);
    const offenders = coreFiles.flatMap((file) =>
      specifiers(fs.readFileSync(file, 'utf8'))
        .filter((s) => s.startsWith('@astrolabe/') || /^(\.\.\/)+\.\.\/[a-z]/.test(s))
        .map((s) => `${path.relative(REPO, file)} -> ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  it('never lets core, spatial, simulation, or targets import client, mcp, or desktop', () => {
    const appRef = new RegExp(`^@astrolabe/(${APP_PACKAGES.join('|')})\\b|(^|/)(${APP_PACKAGES.join('|')})/(src|tests)/`);
    const offenders: string[] = [];
    for (const pkg of ENGINE_PACKAGES) {
      for (const dep of workspaceDeps(pkg)) if (appRef.test(dep)) offenders.push(`${pkg}/package.json -> ${dep}`);
      for (const file of walk(path.join(PACKAGES_DIR, pkg))) {
        for (const spec of specifiers(fs.readFileSync(file, 'utf8'))) {
          if (appRef.test(spec)) offenders.push(`${path.relative(REPO, file)} -> ${spec}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
