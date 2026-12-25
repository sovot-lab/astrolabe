import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(__dirname, '../../..');

describe('Astrolabe AGPL-3.0-only license metadata', () => {
  it('includes verbatim GNU AGPL v3.0 LICENSE and NOTICE', () => {
    const license = fs.readFileSync(path.join(repoRoot, 'LICENSE'), 'utf8');
    const notice = fs.readFileSync(path.join(repoRoot, 'NOTICE'), 'utf8');
    expect(license).toContain('GNU AFFERO GENERAL PUBLIC LICENSE');
    expect(license).toContain('Version 3, 19 November 2007');
    expect(license).toMatch(/https?:\/\/www\.gnu\.org\/licenses\//);
    expect(notice).toContain('AGPL-3.0-only');
  });

  it('declares AGPL-3.0-only on root and all workspace package.json manifests', () => {
    const pkgPaths = [
      path.join(repoRoot, 'package.json'),
      ...['core', 'spatial', 'simulation', 'targets', 'mcp', 'client', 'desktop'].map((p) =>
        path.join(repoRoot, 'packages', p, 'package.json'),
      ),
    ];
    for (const pkgPath of pkgPaths) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      expect(pkg.license, `${pkgPath} license`).toBe('AGPL-3.0-only');
    }
  });

  it('packages LICENSE and NOTICE in electron-builder files', () => {
    const cfg = require(path.join(repoRoot, 'packages/desktop/electron-builder.config.cjs'));
    const hasNoticeEntry = cfg.files.some(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        'filter' in entry &&
        Array.isArray((entry as { filter: unknown[] }).filter) &&
        (entry as { filter: unknown[] }).filter.includes('LICENSE') &&
        (entry as { filter: unknown[] }).filter.includes('NOTICE'),
    );
    expect(hasNoticeEntry).toBe(true);
  });
});
