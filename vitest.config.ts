import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@astrolabe/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@astrolabe/spatial': path.resolve(__dirname, 'packages/spatial/src/index.ts'),
      '@astrolabe/simulation': path.resolve(__dirname, 'packages/simulation/src/index.ts'),
      '@astrolabe/targets': path.resolve(__dirname, 'packages/targets/src/index.ts'),
      '@astrolabe/mcp': path.resolve(__dirname, 'packages/mcp/src/index.ts'),
    },
  },
  test: {
    include: ['packages/**/tests/**/*.test.ts'],
    env: loadEnv('test', __dirname, 'ASTROLABE_'),
    environment: 'node',
  },
});
