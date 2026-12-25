import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const mcpDir = path.resolve(here, '..');
const repoDir = path.resolve(mcpDir, '../..');

await build({
  entryPoints: [path.join(mcpDir, 'src/bin.ts')],
  outfile: path.join(mcpDir, 'dist/cli.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: ['node:*', 'ws'],
  banner: { js: '#!/usr/bin/env node\n' },
  alias: {
    '@astrolabe/core': path.join(repoDir, 'packages/core/src/index.ts'),
    '@astrolabe/spatial': path.join(repoDir, 'packages/spatial/src/index.ts'),
    '@astrolabe/simulation': path.join(repoDir, 'packages/simulation/src/index.ts'),
    '@astrolabe/targets': path.join(repoDir, 'packages/targets/src/index.ts'),
  },
});
