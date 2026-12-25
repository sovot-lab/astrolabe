// @ts-check
'use strict';

// Packaging for the Astrolabe desktop app (electron-builder), Windows only.

const path = require('node:path');

const repo = path.resolve(__dirname, '..', '..');

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'local.astrolabe.editor',
  productName: 'Astrolabe',
  copyright: 'Copyright 2026 sovot-lab',
  electronVersion: require('electron/package.json').version,
  directories: {
    buildResources: path.join(__dirname, 'build'),
    output: path.join(repo, 'dist-installers'),
  },
  files: [
    'package.json',
    'main.cjs',
    'preload.cjs',
    'src/**/*.cjs',
    'src/**/*.mjs',
    'build/icon.ico',
    'build/icon.png',
    { from: path.join(repo, 'packages', 'client', 'dist', 'app'), to: 'client', filter: ['**/*', '!**/*.map'] },
    { from: repo, to: '.', filter: ['LICENSE', 'NOTICE'] },
  ],
  asar: true,
  // Node workers cannot start from inside app.asar; main.cjs loads the unpacked copy.
  asarUnpack: ['build/icon.ico', 'build/icon.png', 'src/forkTerrainWorker.mjs', 'src/policy.cjs', 'src/processTree.cjs'],
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  extraMetadata: { scripts: {}, devDependencies: {} },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: path.join(__dirname, 'build', 'icon.ico'),
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Astrolabe',
    uninstallDisplayName: 'Astrolabe',
    runAfterFinish: true,
    deleteAppDataOnUninstall: false,
    installerIcon: path.join(__dirname, 'build', 'icon.ico'),
    uninstallerIcon: path.join(__dirname, 'build', 'icon.ico'),
    artifactName: 'Astrolabe-Setup-${version}.${ext}',
    differentialPackage: true,
  },
};
