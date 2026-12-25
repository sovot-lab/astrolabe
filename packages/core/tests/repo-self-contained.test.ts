import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const PACKAGES_DIR = path.join(REPO_ROOT, 'packages');
const SOURCE_EXT = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'release', 'dist-installers']);
const SPECIFIER_PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
  /\bimport\s*['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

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

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

describe('repository is self-contained', () => {
  it('has no static import, re-export, or require that resolves outside the repo root', () => {
    const escapes: string[] = [];
    for (const file of listSources(PACKAGES_DIR)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const pattern of SPECIFIER_PATTERNS) {
        for (const match of text.matchAll(pattern)) {
          const spec = match[1]!;
          const isRelative = spec.startsWith('./') || spec.startsWith('../');
          if (!isRelative && !path.isAbsolute(spec)) continue;
          const resolved = path.resolve(path.dirname(file), spec);
          if (!isInside(REPO_ROOT, resolved)) {
            escapes.push(`${path.relative(REPO_ROOT, file)} -> ${spec}`);
          }
        }
      }
    }
    expect(escapes).toEqual([]);
  });
});
