// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { DocNode, Vec3 } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { applyDragDelta, applyRotateDelta, applyScaleDelta, duplicateForShiftDrag } from '../src/studio/app/transformController.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { click, makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

function add(shell: AstrolabeV2Shell, id: string, t: Vec3, parentId: string | null = null): void {
  shell.store.addNode({ id, parentId, name: id, kind: 'prim', t, r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 119, textureRecord: 0 }] } as DocNode);
}

/** `safe` is locked with the button that locks a selection. */
async function withLocked(): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  add(shell, 'parent', [0, 0, 0]);
  add(shell, 'safe', [2, 0, 0], 'parent');
  add(shell, 'loose', [4, 0, 0]);
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  shell.store.updateNode('safe', { locked: true });
  return shell;
}

const node = (shell: AstrolabeV2Shell, id: string): DocNode | undefined => shell.store.activeDoc.nodes[id];
const pressDelete = (): boolean => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }));

describe('a locked object', () => {
  it('stays put under the gizmo, alone or with a group', async () => {
    const shell = await withLocked();
    shell.selectNodes(['safe']);
    applyDragDelta(shell, 'safe', 'x', 1);
    applyRotateDelta(shell, 'safe', 'y', 15);
    applyScaleDelta(shell, 'safe', 'x', 1);
    expect(node(shell, 'safe')).toMatchObject({ t: [2, 0, 0], r: [0, 0, 0], s: [1, 1, 1] });
    expect(duplicateForShiftDrag(shell, 'safe')).toBeNull();
    shell.selectNodes(['loose', 'safe']);
    applyDragDelta(shell, 'loose', 'x', 1);
    expect([node(shell, 'loose')!.t, node(shell, 'safe')!.t]).toEqual([[5, 0, 0], [2, 0, 0]]);
  });

  it('is kept by Delete, and so is a parent that would take it along', async () => {
    const shell = await withLocked();
    shell.selectNodes(['safe', 'loose', 'parent']);
    pressDelete();
    expect([node(shell, 'safe'), node(shell, 'parent')].every(Boolean)).toBe(true);
    expect(node(shell, 'loose')).toBeUndefined();
    shell.selectNodes(['safe', 'parent']);
    click('batch-delete-btn');
    expect([node(shell, 'safe'), node(shell, 'parent')].every(Boolean)).toBe(true);
  });

  it('is skipped by batch edits until it is unlocked', async () => {
    const shell = await withLocked();
    const offset = (): void => {
      shell.selectNodes(['loose', 'safe']);
      const dx = document.getElementById('batch-offset-x') as HTMLInputElement;
      dx.value = '3';
      click('batch-apply-offset-btn');
    };
    offset();
    expect([node(shell, 'loose')!.t[0], node(shell, 'safe')!.t[0]]).toEqual([7, 2]);
    click('batch-locked-btn');
    click('batch-locked-btn');
    expect([node(shell, 'loose')!.locked, node(shell, 'safe')!.locked]).toEqual([false, false]);
    offset();
    expect(node(shell, 'safe')!.t[0]).toBe(5);
  });

  it('has a disabled inspector with a working Unlock button', async () => {
    const shell = await withLocked();
    shell.selectNodes(['safe']);
    const fields = [...document.querySelectorAll<HTMLInputElement>('label[title^="Position"] input, #delete-node-btn')];
    expect(fields).toHaveLength(4);
    expect(fields.every((f) => f.disabled)).toBe(true);
    click('lock-node-btn');
    expect(node(shell, 'safe')!.locked).toBe(false);
    expect(document.querySelector<HTMLInputElement>('label[title="Position X (m)"] input')!.disabled).toBe(false);
  });
});
