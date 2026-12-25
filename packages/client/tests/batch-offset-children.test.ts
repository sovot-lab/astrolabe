// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { DocNode, Vec3 } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { click, makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

function add(shell: AstrolabeV2Shell, id: string, t: Vec3, parentId: string | null = null): void {
  shell.store.addNode({
    id,
    parentId,
    name: id,
    kind: 'prim',
    t,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 119, textureRecord: 0 }],
  } as DocNode);
}

function applyOffset(dx: number, dy = 0, dz = 0): void {
  (document.getElementById('batch-offset-x') as HTMLInputElement).value = String(dx);
  (document.getElementById('batch-offset-y') as HTMLInputElement).value = String(dy);
  (document.getElementById('batch-offset-z') as HTMLInputElement).value = String(dz);
  click('batch-apply-offset-btn');
}

const pos = (shell: AstrolabeV2Shell, id: string): Vec3 => shell.store.activeDoc.nodes[id]!.t;

async function setup(): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  add(shell, 'parent', [0, 0, 0]);
  add(shell, 'child', [1, 0, 0], 'parent');
  add(shell, 'grandchild', [2, 0, 0], 'child');
  add(shell, 'sibling', [5, 0, 0]);
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  return shell;
}

describe('batch apply offset with hierarchies', () => {
  it('moves unselected descendants of a selected parent', async () => {
    const shell = await setup();
    shell.selectNodes(['parent', 'sibling']);
    applyOffset(2, 0, 3);
    expect(pos(shell, 'parent')).toEqual([2, 0, 3]);
    expect(pos(shell, 'child')).toEqual([3, 0, 3]);
    expect(pos(shell, 'grandchild')).toEqual([4, 0, 3]);
    expect(pos(shell, 'sibling')).toEqual([7, 0, 3]);
  });

  it('offsets a child only once when both parent and child are selected', async () => {
    const shell = await setup();
    shell.selectNodes(['parent', 'child']);
    applyOffset(4, 1, 0);
    expect(pos(shell, 'parent')).toEqual([4, 1, 0]);
    expect(pos(shell, 'child')).toEqual([5, 1, 0]);
    expect(pos(shell, 'grandchild')).toEqual([6, 1, 0]);
  });

  it('leaves a locked child in place and respects Edit Linked mode', async () => {
    const shell = await setup();
    shell.store.updateNode('child', { locked: true });
    shell.selectNodes(['parent', 'sibling']);
    applyOffset(3, 0, 0);
    expect(pos(shell, 'parent')).toEqual([3, 0, 0]);
    expect(pos(shell, 'child')).toEqual([1, 0, 0]);
    expect(pos(shell, 'sibling')).toEqual([8, 0, 0]);

    shell.store.updateNode('child', { locked: false });
    shell.renderer.subSelect = 'linked';
    shell.selectNodes(['parent', 'sibling']);
    applyOffset(1, 0, 0);
    expect(pos(shell, 'parent')).toEqual([4, 0, 0]);
    expect(pos(shell, 'child')).toEqual([1, 0, 0]);
    expect(pos(shell, 'sibling')).toEqual([9, 0, 0]);
  });
});
