import { defineConfig, searchForWorkspaceRoot } from 'vite';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {
  version: string;
};

export default defineConfig({
  // Relative asset paths: dist/app runs from any folder on a static server, and from the desktop app.
  base: './',
  resolve: {
    alias: {
      '@astrolabe/core': path.resolve(__dirname, '../core/src/index.ts'),
      '@astrolabe/spatial': path.resolve(__dirname, '../spatial/src/index.ts'),
      '@astrolabe/simulation': path.resolve(__dirname, '../simulation/src/index.ts'),
      '@astrolabe/targets': path.resolve(__dirname, '../targets/src/index.ts'),
    },
  },
  define: {
    __ASTROLABE_VERSION__: JSON.stringify(pkg.version),
  },
  // Loopback only: the dev server is never reachable from other machines.
  server: {
    host: '127.0.0.1',
    port: Number(process.env.ASTROLABE_PORT_BASE) + 2 || 5173,
    fs: { allow: [searchForWorkspaceRoot(process.cwd())] },
  },
  preview: {
    host: '127.0.0.1',
  },
  build: {
    outDir: 'dist/app',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        proto: path.resolve(__dirname, 'proto.html'),
      },
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/packages/core/')) return 'astrolabe-core';
          if (norm.includes('/packages/targets/')) return 'astrolabe-targets';
          if (norm.includes('/packages/spatial/') || norm.includes('/packages/simulation/')) {
            return 'astrolabe-spatial-sim';
          }
          if (
            norm.includes('/packages/client/src/studio/render/') ||
            norm.includes('/packages/client/src/studio/viewport/') ||
            norm.endsWith('/packages/client/src/studio/webglViewport.ts')
          ) {
            return 'astrolabe-render';
          }
          return undefined;
        },
      },
    },
  },
});
