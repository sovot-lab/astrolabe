// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { studio } from './support/documentStudio.ts';

function bridge(overrides: Record<string, unknown>): void {
  (window as any).astrolabePlatform = { kind: 'desktop', ...overrides };
}

afterEach(() => {
  delete (window as any).astrolabePlatform;
});

describe('linking ARENA2', () => {
  const folder = { id: 'f', name: 'DAGGER', path: 'f' };

  it('says which files are missing from a chosen folder', async () => {
    const { docs, toasts } = studio();
    bridge({ openFolder: async () => folder, listFolder: async () => [{ kind: 'folder', name: 'ARENA2' }] });
    expect(await docs.connectArena2()).toBe(false);
    expect(toasts).toEqual(['BLOCKS.BSA and ARCH3D.BSA not found in this folder']);
  });

  it('reports a damaged archive and keeps the earlier folder', async () => {
    const { host, docs, toasts } = studio();
    bridge({
      openFolder: async () => folder,
      listFolder: async () => ['BLOCKS.BSA', 'ARCH3D.BSA'].map((name) => ({ kind: 'file', name })),
      readFolderFile: async () => new Uint8Array(3),
    });
    expect(await docs.connectArena2()).toBe(false);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatch(/^Could not load ARENA2: .*damaged/);
    expect(host.assets.folder).toBeNull();
  });

  it('stays quiet when the folder picker is cancelled', async () => {
    const { docs, toasts } = studio();
    bridge({ openFolder: async () => null });
    expect(await docs.connectArena2()).toBe(false);
    expect(toasts).toEqual([]);
  });
});
