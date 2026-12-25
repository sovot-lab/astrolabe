// @ts-check
'use strict';

// Narrow preload bridge exposing platform file/folder APIs and local live bridge IPC.

const { contextBridge, ipcRenderer } = require('electron');

const IPC_PREFIX = /^(?:Error:\s*)?Error invoking remote method '[^']*':\s*(?:Error:\s*)?/i;

/** @param {string} channel @param {...unknown} args */
function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args).catch((/** @type {unknown} */ err) => {
    const text = err instanceof Error ? err.message : String(err);
    throw new Error(text.replace(IPC_PREFIX, ''));
  });
}

contextBridge.exposeInMainWorld(
  'astrolabePlatform',
  Object.freeze({
    kind: 'desktop',
    /** @param {unknown} title @param {unknown} access */
    openFolder: (title, access) =>
      invoke('platform:open-folder', typeof title === 'string' ? title : undefined, access === 'readwrite' ? 'readwrite' : 'read'),
    /** @param {unknown} options */
    openFile: (options) => invoke('platform:open-file', options ?? {}),
    /** @param {unknown} options */
    saveFile: (options) => invoke('platform:save-file', options),
    readSettings: () => invoke('platform:read-settings'),
    /** @param {unknown} settings */
    writeSettings: (settings) => invoke('platform:write-settings', settings),
    /** @param {unknown} folder */
    folderAvailable: (folder) => invoke('platform:folder-available', folder),
    /** @param {unknown} folder @param {unknown} relative */
    listFolder: (folder, relative) => invoke('platform:list-folder', folder, relative ?? ''),
    /** @param {unknown} folder @param {unknown} relative */
    readFolderFile: (folder, relative) => invoke('platform:read-folder-file', folder, relative),
    /** @param {unknown} folder @param {unknown} relative @param {unknown} data */
    writeFolderFile: (folder, relative, data) => invoke('platform:write-folder-file', folder, relative, data),
    /** @param {unknown} folder @param {unknown} relative */
    removeFolderFile: (folder, relative) => invoke('platform:remove-folder-file', folder, relative),
    detectArena2: () => invoke('platform:detect-arena2'),
    /** @param {unknown} kind @param {unknown} folder */
    rememberFolder: (kind, folder) => invoke('platform:remember-folder', kind, folder),
    detectForkDir: (/** @type {unknown} */ targetId) => invoke('platform:detect-fork-dir', targetId),
    inspectForkDir: (/** @type {unknown} */ folder, /** @type {unknown} */ targetId) =>
      invoke('platform:inspect-fork-dir', folder, targetId),
    discoverNearbyForks: () => invoke('platform:discover-nearby-forks'),
    grantDetectedFork: (/** @type {unknown} */ dir) => invoke('platform:grant-detected-fork', dir),
    inspectAnyForkDir: (/** @type {unknown} */ folder) => invoke('platform:inspect-any-fork', folder),
    sampleForkTerrain: (/** @type {unknown} */ opts) => invoke('platform:sample-fork-terrain', opts ?? {}),
    compileForkHook: (/** @type {unknown} */ opts) => invoke('platform:compile-fork-hook', opts ?? {}),
    openTexturePackDir: (/** @type {unknown} */ title) => invoke('platform:open-texture-pack-dir', typeof title === 'string' ? title : undefined),
    openDfmodFile: () => invoke('platform:open-dfmod-file'),
    forgetPackFile: (/** @type {unknown} */ fileId) => invoke('platform:forget-pack-file', typeof fileId === 'string' ? fileId : ''),
    statPackFile: (/** @type {unknown} */ ref) => invoke('platform:stat-pack-file', ref ?? {}),
    readPackRange: (/** @type {unknown} */ fileId, /** @type {unknown} */ offset, /** @type {unknown} */ length) =>
      invoke('platform:read-pack-range', fileId, offset, length),
    readForkRange: (/** @type {unknown} */ folder, /** @type {unknown} */ relative, /** @type {unknown} */ offset, /** @type {unknown} */ length) =>
      invoke('platform:read-fork-range', folder, relative, offset, length),
    appVersion: () => invoke('platform:app-version'),
    /** @param {unknown} unsaved */
    setUnsaved: (unsaved) => invoke('platform:set-unsaved', unsaved === true),
    flushStorage: () => invoke('platform:flush-storage'),
    captureWindow: () => invoke('platform:capture-window'),
  }),
);

contextBridge.exposeInMainWorld(
  'astrolabeLive',
  Object.freeze({
    /** @param {unknown} url */
    connect: (url) => invoke('live:connect', typeof url === 'string' ? url : ''),
    disconnect: () => invoke('live:disconnect'),
    /** @param {unknown} data */
    send: (data) => invoke('live:send', typeof data === 'string' ? data : ''),
    /** @param {unknown} listener */
    onEvent: (listener) => {
      if (typeof listener !== 'function') return () => undefined;
      /** @param {unknown} _event @param {unknown} ev */
      const relay = (_event, ev) => listener(ev);
      ipcRenderer.on('live:event', relay);
      return () => {
        ipcRenderer.removeListener('live:event', relay);
      };
    },
  }),
);
