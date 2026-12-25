// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildPrimMesh, createTwoRoomCryptFixture, ProjectStore, type PrimComponent } from '@astrolabe/core';
import { computeBounds, SpatialWorld } from '@astrolabe/spatial';
import type { CompileResult, TargetId } from '@astrolabe/targets';
import { ExportController } from '../src/studio/app/exportController.ts';
import type { AutosaveManager } from '../src/studio/app/autosave.ts';
import { exportFilesWithManifestCleanup } from '../src/studio/desktopBridge.ts';
import { renderAgentPanel } from '../src/studio/panels/agentPanel.ts';
import { renderLibraryPanel } from '../src/studio/panels/libraryPanel.ts';
import { buildDfuQrcEditorSection } from '../src/studio/panels/qrcEditorPanel.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';

function makeCompileResult(target: TargetId, files = [{ path: 'out.txt', bytes: new Uint8Array([1]), mime: 'text/plain' }], diagnostics: CompileResult['diagnostics'] = []): CompileResult {
  return {
    target,
    label: target,
    files,
    diagnostics,
    ledger: [],
    summary: { totalInputs: 0, accountedInputs: 0, nativeCount: 0, adaptedCount: 0, unsupportedCount: 0, runtimeRequiredCount: 0, zeroSilentDrops: true, scoreLabel: '0/0' },
    manifest: {},
  };
}

describe('P0 client export safety, panel controls, culling, and stale QRC warning', () => {
  it('refuses zero-file export without writing or removing prior manifest files', async () => {
    const io = {
      read: vi.fn(async () => new TextEncoder().encode(JSON.stringify({ version: 1, files: ['old.json'] }))),
      write: vi.fn(async () => {}),
      remove: vi.fn(async () => true),
    };
    await expect(exportFilesWithManifestCleanup(io, [])).rejects.toThrow(/zero files/i);
    expect(io.write).not.toHaveBeenCalled();
    expect(io.remove).not.toHaveBeenCalled();
  });

  it('recompiles stale revisions and aborts on FORK_HOOK_FAILED without downloading', async () => {
    const toasts: string[] = [];
    const doc = createTwoRoomCryptFixture();
    const compileFn = vi.fn(async (target: TargetId) => makeCompileResult(
      target,
      [],
      [{ id: 'err', severity: 'error', nodeId: '', componentIndex: -1, disposition: 'unsupported', code: 'FORK_HOOK_FAILED', message: 'worker crashed' }],
    ));
    const ctrl = new ExportController(
      { applyCompileResult: vi.fn(), showToast: (m) => toasts.push(m), syncUi: vi.fn() },
      compileFn,
    );
    const dlSpy = vi.spyOn(ctrl, 'downloadBlob').mockImplementation(() => {});
    const cached = makeCompileResult('dfu');
    await ctrl.triggerExport('target', doc, 'dfu', {}, cached, {} as AutosaveManager, vi.fn(), undefined, 's1', 2);
    expect(compileFn).toHaveBeenCalledTimes(1);
    expect(dlSpy).not.toHaveBeenCalled();
    expect(toasts.at(-1)).toContain('worker crashed');
  });

  it('masks agent bridge token, drops header icon, and moves offline seed generator to Library', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const host = {
      store,
      target: 'dfu',
      agentPanelOpen: true,
      agentUrlInput: 'ws://127.0.0.1:8787/?token=secret',
      liveStatus: 'disconnected',
      agentLog: [],
      followAgentCamera: false,
      libraryOpen: true,
      libraryTab: 'dungeons',
      promptDraft: '',
      dungeonSearch: '',
      session: { assetMode: 'fallback' },
      assets: { connected: false, listClassicDungeons: () => [], listClassicRdbBlockNames: () => [], listClassicRmbBlockNames: () => [], getTextureThumbnailUrl: async () => '' },
      showToast: vi.fn(),
      syncUi: vi.fn(),
    } as unknown as StudioPanelHost;

    const agentEl = document.createElement('div');
    renderAgentPanel(host, agentEl);
    expect(agentEl.querySelector('.drawer-head-left svg')).toBeNull();
    const urlInput = agentEl.querySelector('#agent-url-input') as HTMLInputElement;
    expect(urlInput.type).toBe('password');
    expect(agentEl.querySelector('#agent-build-prompt-btn')).toBeNull();

    (agentEl.querySelector('#agent-token-toggle') as HTMLButtonElement).click();
    expect((agentEl.querySelector('#agent-url-input') as HTMLInputElement).type).toBe('text');

    const libEl = document.createElement('div');
    renderLibraryPanel(host, libEl);
    expect(libEl.textContent).toContain('Offline Seed Generator (Template)');
    expect(libEl.querySelector('#agent-build-prompt-btn')).not.toBeNull();
  });

  it('culls backfaces on raycast when requested and exposes exact prism face bounds', () => {
    const positions = new Float32Array([-5, 0, -5, 5, 0, -5, 5, 0, 5, -5, 0, 5]);
    const indices = new Uint32Array([0, 2, 1, 0, 3, 2]);
    const world = new SpatialWorld([{ id: 'q', nodeId: 'q', parentBlockId: 'r', positions, indices, bounds: computeBounds(positions) }]);
    expect(world.raycast([0, 5, 0], [0, -1, 0], { cullBackfaces: true })).not.toBeNull();
    expect(world.raycast([0, -5, 0], [0, 1, 0], { cullBackfaces: true })).toBeNull();

    const doc = createTwoRoomCryptFixture();
    const prim = doc.nodes['room-b-pedestal']!.components.find((c): c is PrimComponent => c.kind === 'prim')!;
    expect(buildPrimMesh(prim).faces.length).toBeGreaterThan(0);
  });

  it('shows stale override warning in QrcEditorPanel after scene edits', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const host = {
      store,
      target: 'dfu',
      syncUi: vi.fn(),
      setQrcOverride: (src?: string) => store.setQrcOverride(src),
    } as unknown as StudioPanelHost;

    const first = buildDfuQrcEditorSection(host);
    (first.querySelector('#qrc-save-override-btn') as HTMLButtonElement).click();
    store.updateNode('room-a-key-chest', { name: 'Moved Chest', components: [{ kind: 'loot', containerName: 'Moved Chest', lootTable: 'key', grantsKeyId: 'new-silver-key' }] }, 'rename key', { origin: 'human' });
    const after = buildDfuQrcEditorSection(host);
    expect(after.querySelector('#qrc-stale-warning')).not.toBeNull();
  });

  it('keeps Easy Build piece cards tall enough and clipped so thumbnails cannot bleed', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../src/studio/styles/viewport.css'), 'utf8');
    const cardMatch = css.match(/\.eb-piece-card\s*\{([^}]*)\}/);
    expect(cardMatch).not.toBeNull();
    expect(cardMatch![1]).toContain('height: auto;');
    expect(cardMatch![1]).toContain('overflow: hidden;');
  });
});
