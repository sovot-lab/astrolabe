import { afterEach, vi } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument } from '@astrolabe/core';
import { AstrolabeV2Shell } from '../../src/studio/app/shell.ts';

export const LIVE_KEY = 'astrolabe.v2.autosave';

function stubCanvas(): void {
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, p) => {
      if (p in t) return t[p];
      if (p === 'measureText') return () => ({ width: 10 });
      if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (p === 'getImageData' || p === 'createImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return () => undefined;
    },
    set: (t, p, v) => { t[p] = v; return true; },
  });
  (HTMLCanvasElement.prototype as unknown as { getContext: (kind: string) => unknown }).getContext = (kind) => (kind === '2d' ? ctx : null);
}

const shells: AstrolabeV2Shell[] = [];
// An autosave timer that outlives its test file would run without a page.
afterEach(() => {
  for (const shell of shells.splice(0)) (shell.autosave as unknown as { cancelPending(): void }).cancelPending();
});

/** A real studio shell in a fresh document; storage carries over so a second call is a relaunch. */
export async function makeShell(initialDoc: AstrolabeDocument = createTwoRoomCryptFixture()): Promise<AstrolabeV2Shell> {
  stubCanvas();
  const root = document.createElement('div');
  root.id = 'proto-app';
  document.body.replaceChildren(root);
  const shell = new AstrolabeV2Shell(root, initialDoc);
  shells.push(shell);
  await shell.arena2AutoPromise;
  return shell;
}

export function click(id: string): void {
  const node = document.getElementById(id);
  if (!node) throw new Error(`No element #${id}`);
  node.click();
}

/** Text of every node name in the project JSON held by a localStorage slot, or null when the slot is empty. */
export function slotNames(key = LIVE_KEY): string[] | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  const project = JSON.parse((JSON.parse(raw) as { projectJson: string }).projectJson) as { stages: Record<string, { nodes: Record<string, { name: string }> }> };
  return Object.values(project.stages).flatMap((s) => Object.values(s.nodes).map((n) => n.name));
}

export function firstNodeId(shell: AstrolabeV2Shell): string {
  return Object.keys(shell.store.activeDoc.nodes)[0]!;
}

export async function dialogOpen(): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const found = document.querySelector<HTMLElement>('.ask-dialog-overlay');
    if (!found) throw new Error('No dialog is open');
    return found;
  });
}
