import { describe, expect, it } from 'vitest';
import { exportFilesWithManifestCleanup } from '../src/studio/desktopBridge.ts';

function memoryIo(platform: 'win32' | 'linux') {
  const files = new Map<string, string>();
  const key = (p: string) => (platform === 'win32' ? p.toLowerCase() : p);
  const dec = (d: Uint8Array | string) => (typeof d === 'string' ? d : new TextDecoder().decode(d));
  return {
    files,
    io: {
      read: async (p: string) => (files.has(key(p)) ? new TextEncoder().encode(files.get(key(p))) : null),
      write: async (p: string, d: Uint8Array | string) => void files.set(key(p), dec(d)),
      remove: async (p: string) => files.delete(key(p)),
    },
  };
}
const f = (p: string) => ({ path: p, bytes: new Uint8Array([1]), mime: 'text/plain' });

describe('C-P0-03 export case-insensitive cleanup', () => {
  it('keeps a file whose name changed only by case on win32', async () => {
    const { io, files } = memoryIo('win32');
    await exportFilesWithManifestCleanup(io, [f('StreamingAssets/Quests/QuestA.txt')], 'win32');
    const res = await exportFilesWithManifestCleanup(io, [f('StreamingAssets/Quests/questa.txt')], 'win32');
    expect(res.removed).toBe(0);
    expect(files.has('streamingassets/quests/questa.txt')).toBe(true);
  });

  it('still removes truly stale files', async () => {
    const { io, files } = memoryIo('win32');
    await exportFilesWithManifestCleanup(io, [f('A.txt'), f('B.txt')], 'win32');
    const res = await exportFilesWithManifestCleanup(io, [f('a.txt')], 'win32');
    expect(res.removed).toBe(1);
    expect(files.has('b.txt')).toBe(false);
  });

  it('rejects case-colliding outputs before writing anything', async () => {
    const { io, files } = memoryIo('win32');
    await expect(exportFilesWithManifestCleanup(io, [f('Q/QuestA.txt'), f('Q/questa.txt')], 'win32')).rejects.toThrow(/letter case/);
    expect(files.size).toBe(0);
  });

  it('allows case-differing outputs on linux', async () => {
    const { io } = memoryIo('linux');
    await expect(exportFilesWithManifestCleanup(io, [f('Q/QuestA.txt'), f('Q/questa.txt')], 'linux')).resolves.toMatchObject({ written: 2 });
  });
});
