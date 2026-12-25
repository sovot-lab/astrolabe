import { vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { AssetSource } from '../../src/studio/assetSource.ts';
import { AutosaveManager } from '../../src/studio/app/autosave.ts';
import { DocumentController } from '../../src/studio/app/documentController.ts';
import { EditorSessionStore } from '../../src/studio/app/editorSessionStore.ts';
import { StageController } from '../../src/studio/app/stageController.ts';

/** A DocumentController over the real stores, with a stub renderer. */
export function studio() {
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  const renderer = { camera: { target: [0, 0, 0] }, walkMode: false, exitWalkMode() {}, invalidateScene() {}, frameDocument() {}, render() {}, applyStageEnvironment() {} };
  const toasts: string[] = [];
  const host: any = {
    store: new ProjectStore(createTwoRoomCryptFixture()), assets: new AssetSource(), renderer,
    autosave: new AutosaveManager(storage, 'k'), session: new EditorSessionStore(), compileResult: null, recoverySnapshot: null,
    setLastDocId: vi.fn(), cancelPlacement: vi.fn(), syncUi() {}, showToast: (m: string) => void toasts.push(m), selectNodes() {},
    replaceProjectState(raw: any, label: string) { this.stages.replaceProject(raw, label); },
  };
  host.stages = new StageController(host);
  return { host, toasts, docs: new DocumentController(host) };
}
