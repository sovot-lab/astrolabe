import path from 'node:path';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture } from '@astrolabe/core';
import { unregisterDynamicTargetProfile, type CompileResult } from '@astrolabe/targets';
import { ExportController } from '../src/studio/app/exportController.ts';
import type { AutosaveManager } from '../src/studio/app/autosave.ts';
import { ForkGroundSource } from '../src/studio/forkGroundSource.ts';
import { ForkRegistry } from '../src/studio/forkRegistry.ts';
import { bootDesktop, cleanupDesktopApps, put, scratch } from './support/desktopApp.ts';

const hook = (text: string) => `export function compileDocument() {
  return { files: [{ path: 'from-hook.txt', contentText: '${text}' }], diagnostics: [], ledger: [],
    summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: 'x' } };
}
`;

function writeFork(dir: string, text: string): void {
  put(path.join(dir, 'astrolabe-fork.json'), JSON.stringify({ schema: 'astrolabe-fork/1', id: 'iron', name: 'Iron', baseRuntime: 'dfu', hooks: { compilerAdapter: 'c.mjs' } }));
  put(path.join(dir, 'c.mjs'), hook(text));
}

afterEach(() => {
  unregisterDynamicTargetProfile('iron');
  cleanupDesktopApps();
});

describe('compile results follow the linked fork', () => {
  it('exports the relinked folder output although the document did not change', async () => {
    const home = scratch('export-relink');
    const before = path.join(home, 'Iron');
    const after = path.join(home, 'Iron2');
    const out = path.join(home, 'out');
    writeFork(before, 'OLD');
    writeFork(after, 'NEW');
    put(path.join(out, 'keep'));
    const app = await bootDesktop(home);
    const ground = new ForkGroundSource();
    const registry = new ForkRegistry(ground);
    app.dialog.next = before;
    await registry.addForkFromPicker();

    let cached: CompileResult | null = null;
    const exports = new ExportController({ applyCompileResult: (res) => void (cached = res), showToast() {}, syncUi() {} });
    const doc = createTwoRoomCryptFixture();
    await exports.recompile('iron', doc, {}, 1);

    app.dialog.next = after;
    expect(await ground.connectInteractive('iron')).toBe(true);
    app.dialog.next = out;
    await exports.triggerExport('target', doc, 'iron', {}, cached, {} as AutosaveManager, () => {}, undefined, undefined, 1);
    expect(readFileSync(path.join(out, 'from-hook.txt'), 'utf8')).toBe('NEW');
  }, 30000);
});
