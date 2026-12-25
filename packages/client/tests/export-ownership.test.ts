import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompiledOutputFile } from '@astrolabe/targets';
import { ExportController } from '../src/studio/app/exportController.ts';
import type { AutosaveManager } from '../src/studio/app/autosave.ts';
import { createTwoRoomCryptFixture } from '@astrolabe/core';

const enc = new TextEncoder();
const dec = new TextDecoder();
const MANIFEST = '.astrolabe-export-manifest.json';

const file = (path: string, text = path): CompiledOutputFile => ({ path, bytes: enc.encode(text), mime: 'text/plain' });

/** An export folder on a stub desktop bridge, driven through the real Export path. */
function exportFolder() {
  const disk = new Map<string, Uint8Array>();
  const toasts: string[] = [];
  vi.stubGlobal('window', {
    astrolabePlatform: {
      kind: 'desktop',
      openFolder: async () => ({ id: 'out', name: 'out', path: 'out' }),
      readFolderFile: async (_f: string, rel: string) => disk.get(rel) ?? null,
      writeFolderFile: async (_f: string, rel: string, data: Uint8Array | string) => void disk.set(rel, typeof data === 'string' ? enc.encode(data) : data),
      removeFolderFile: async (_f: string, rel: string) => disk.delete(rel),
    },
  });
  let files: CompiledOutputFile[] = [];
  const ctrl = new ExportController(
    { applyCompileResult() {}, showToast: (m) => void toasts.push(m), syncUi() {} },
    async (target) => ({
      target, label: target, files, diagnostics: [], ledger: [], manifest: {},
      summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: '' },
    }),
  );
  const exportAs = async (projectId: string, target: string, next: CompiledOutputFile[]) => {
    files = next;
    const doc = { ...createTwoRoomCryptFixture(), id: projectId };
    await ctrl.triggerExport('target', doc, target, {}, null, {} as AutosaveManager, () => {});
  };
  const names = () => [...disk.keys()].filter((k) => k !== MANIFEST).sort();
  return { disk, toasts, names, exportAs };
}

afterEach(() => vi.unstubAllGlobals());

describe('export folder cleanup only removes files it can prove are its own', () => {
  it('keeps the files of another project or target in the same folder', async () => {
    const out = exportFolder();
    await out.exportAs('a', 'dfu', [file('WorldData/a.json'), file('Quests/A.txt')]);
    await out.exportAs('b', 'dfu', [file('WorldData/b.json')]);
    await out.exportAs('a', 'dfo', [file('dfo/a.json')]);
    expect(out.names()).toEqual(['Quests/A.txt', 'WorldData/a.json', 'WorldData/b.json', 'dfo/a.json']);
  });

  it('still removes its own stale files after another export used the folder', async () => {
    const out = exportFolder();
    await out.exportAs('a', 'dfu', [file('WorldData/a.json'), file('Quests/A.txt'), file('shared.txt')]);
    await out.exportAs('b', 'dfu', [file('WorldData/b.json'), file('shared.txt')]);
    await out.exportAs('a', 'dfu', [file('WorldData/a2.json')]);
    expect(out.names()).toEqual(['WorldData/a2.json', 'WorldData/b.json', 'shared.txt']);
    expect(out.toasts.at(-1)).toContain('removed 2 stale');
  });

  it('keeps a stale file that was changed after the export, and says so', async () => {
    const out = exportFolder();
    await out.exportAs('a', 'dfu', [file('Quests/A.txt'), file('b.json')]);
    out.disk.set('Quests/A.txt', enc.encode('edited by hand'));
    await out.exportAs('a', 'dfu', [file('b.json')]);
    expect(dec.decode(out.disk.get('Quests/A.txt'))).toBe('edited by hand');
    expect(out.toasts.at(-1)).toContain('Quests/A.txt');
  });

  it('keeps files named by a manifest without ownership or hashes, and says so', async () => {
    const out = exportFolder();
    out.disk.set('Mods/other.json', enc.encode('user file'));
    out.disk.set(MANIFEST, enc.encode(JSON.stringify({ version: 1, files: ['Mods/other.json'] })));
    await out.exportAs('a', 'dfu', [file('x.json')]);
    expect(out.names()).toEqual(['Mods/other.json', 'x.json']);
    expect(out.toasts.at(-1)).toContain('Mods/other.json');
  });
});
