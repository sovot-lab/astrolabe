// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AstrolabeV2Shell } from '../src/studio/app/shell.ts';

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

beforeEach(() => {
  localStorage.clear();
  stubCanvas();
});

afterEach(() => {
  for (const shell of shells.splice(0)) {
    (shell.autosave as unknown as { cancelPending(): void }).cancelPending();
  }
});

describe('default startup document', () => {
  it('opens an empty dungeon with Start Screen closed and unique blank ids', async () => {
    const root = document.createElement('div');
    root.id = 'proto-app';
    document.body.replaceChildren(root);
    const shell = new AstrolabeV2Shell(root);
    shells.push(shell);
    await shell.arena2AutoPromise;

    expect(Object.keys(shell.store.activeDoc.nodes)).toHaveLength(0);
    expect(shell.store.activeDoc.rootOrder).toEqual([]);
    expect(shell.store.activeDoc.title).toBe('Untitled Dungeon');
    expect(shell.startModalOpen).toBe(false);
    expect(shell.autosave.hasUnsaved(shell.store.snapshot)).toBe(false);

    const firstId = shell.store.snapshot.id;
    shell.createNewBlankDungeon();
    expect(shell.store.snapshot.id).not.toBe(firstId);
  });
});
