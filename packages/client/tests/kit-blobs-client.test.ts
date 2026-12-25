// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { packAstrolabeProjectV4, unpackAstrolabeProjectV4 } from '@astrolabe/core';
import { AstrolabeV2Shell } from '../src/studio/app/shell.ts';

const OBJ = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');

function stubCanvas() {
  const ctx: object = new Proxy({}, {
    get: (_t, key) => key === 'measureText' ? () => ({ width: 10 })
      : key === 'createImageData' || key === 'getImageData' ? () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 })
      : () => ctx,
    set: () => true,
  });
  HTMLCanvasElement.prototype.getContext = ((kind: string) => (kind === '2d' ? ctx : null)) as never;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:,';
}

const q = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;

async function shellWithMesh() {
  const root = document.createElement('div');
  root.id = 'proto-app';
  document.body.replaceChildren(root);
  const shell = new AstrolabeV2Shell(root);
  const toasts: string[] = [];
  vi.spyOn(shell, 'showToast').mockImplementation((msg: string) => { toasts.push(msg); });
  const mesh = await shell.importCustomMeshFile('tri.obj', OBJ);
  return { shell, toasts, mesh };
}

async function packedHashes(shell: AstrolabeV2Shell) {
  const bytes = await packAstrolabeProjectV4(shell.store.snapshot, shell.store.blobs);
  return (await unpackAstrolabeProjectV4(bytes)).blobs.keys();
}

/** Starts a blank project and agrees to discard the unsaved one. */
async function startNewProject(shell: AstrolabeV2Shell) {
  const before = shell.store.snapshot.id;
  shell.createNewBlankDungeon();
  q('#ask-dialog-discard').click();
  await vi.waitFor(() => expect(shell.store.snapshot.id).not.toBe(before));
  expect(shell.store.blobs.keys()).toEqual([]);
}

function openKits(shell: AstrolabeV2Shell) {
  shell.libraryOpen = true;
  shell.libraryTab = 'kits';
  shell.syncUi();
}

describe('client copy, paste, and kits carry binary assets', () => {
  beforeEach(() => {
    localStorage.clear();
    stubCanvas();
  });

  it('pastes into another project that then packs and reads back', async () => {
    const { shell, mesh } = await shellWithMesh();
    shell.selectNodes([mesh.nodeId]);
    expect(shell.copySelection()).toBe(1);
    await startNewProject(shell);
    expect(shell.pasteClipboard().length).toBe(1);
    expect(await packedHashes(shell)).toEqual([mesh.assetHash]);
  });

  it('refuses a paste whose assets are unavailable and says why', async () => {
    const { shell, mesh, toasts } = await shellWithMesh();
    shell.selectNodes([mesh.nodeId]);
    shell.copySelection();
    delete shell.clipboard!.blobs;
    await startNewProject(shell);
    const before = shell.store.version;
    expect(shell.pasteClipboard()).toEqual([]);
    expect(shell.store.version).toBe(before);
    expect(toasts.at(-1)).toMatch(/Paste failed: Missing data for asset/);
  });

  it('saves a kit and stamps it into another project', async () => {
    const { shell, mesh } = await shellWithMesh();
    shell.selectNodes([mesh.nodeId]);
    openKits(shell);
    q<HTMLInputElement>('#kit-name-input').value = 'Mesh Kit';
    q('#kit-save-selection-btn').click();
    await startNewProject(shell);
    openKits(shell);
    q('[data-stamp-kit="mesh-kit"]').click();
    expect(await packedHashes(shell)).toEqual([mesh.assetHash]);
  });

  it('reports a kit that browser storage rejects', async () => {
    const { shell, mesh, toasts } = await shellWithMesh();
    shell.selectNodes([mesh.nodeId]);
    openKits(shell);
    q<HTMLInputElement>('#kit-name-input').value = 'Lost Kit';
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    q('#kit-save-selection-btn').click();
    write.mockRestore();
    expect(toasts.at(-1)).toMatch(/was not saved/);
  });

  it('imports an exported kit, and reports an import that storage rejects', async () => {
    const { shell, mesh, toasts } = await shellWithMesh();
    shell.selectNodes([mesh.nodeId]);
    openKits(shell);
    q<HTMLInputElement>('#kit-name-input').value = 'Mesh Kit';
    q('#kit-save-selection-btn').click();
    const file = JSON.stringify(JSON.parse(localStorage.getItem('astrolabe.userKits.v1')!)[0]);
    localStorage.clear();
    await startNewProject(shell);
    openKits(shell);
    const importFile = async () => {
      const input = q<HTMLInputElement>('#kit-import-input');
      Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => file }] });
      await (input.onchange as (e: Event) => Promise<void>)(new Event('change'));
    };

    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await importFile();
    write.mockRestore();
    expect(toasts.at(-1)).toMatch(/was not saved/);

    await importFile();
    openKits(shell);
    q('[data-stamp-kit="mesh-kit"]').click();
    expect(await packedHashes(shell)).toEqual([mesh.assetHash]);
  });
});
