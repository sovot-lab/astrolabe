import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import { ClassicBsa, createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { StageController, type StageControllerHost } from '../../src/studio/app/stageController.ts';
import { EditorSessionStore } from '../../src/studio/app/editorSessionStore.ts';

const arena2 = process.env.ASTROLABE_ARENA2 ?? '';
const blocksPath = arena2 ? path.join(arena2, 'BLOCKS.BSA') : '';
export const hasClassicBlocks = Boolean(blocksPath) && fs.existsSync(blocksPath);
export const loadBlocksBsa = (): ClassicBsa => ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));

/** A StageController over real classic blocks, with the renderer and autosave stubbed. */
export function harness(bsa: ClassicBsa) {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const session = new EditorSessionStore({ assetMode: 'fallback' });
  const host: StageControllerHost = {
    store,
    assets: {
      activeTargetId: 'dfu',
      folder: null,
      clearMissingAssets: vi.fn(),
      getBlocksBsa: () => bsa,
      getArch3dMesh: () => null,
    } as unknown as StageControllerHost['assets'],
    renderer: {
      camera: { target: [0, 0, 0] },
      applyStageEnvironment: vi.fn(),
      invalidateScene: vi.fn(),
      frameDocument: vi.fn(),
      render: vi.fn(),
      walkRuntime: { setStageLiquids: vi.fn(), setAmbientZones: vi.fn() },
    } as unknown as StageControllerHost['renderer'],
    autosave: { scheduleSave: vi.fn(), replaced: vi.fn(), hasUnsaved: () => false } as unknown as StageControllerHost['autosave'],
    session,
    compileResult: null,
    inspectorOpen: true,
    libraryOpen: false,
    missingPopoverOpen: false,
    recoverySnapshot: null,
    setLastDocId: vi.fn(),
    cancelPlacement: vi.fn(),
    syncUi: vi.fn(),
    showToast: vi.fn(),
    selectNodes: (ids) => session.setSelection(ids),
  };
  return { store, host, controller: new StageController(host) };
}
