// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { nodeFileRotation, type DocNode } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { applyRotateDelta, applyScaleDelta } from '../src/studio/app/transformController.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { click, makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

async function pinned(): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  shell.store.addNode({
    id: 'wall', parentId: null, name: 'wall', kind: 'pin', t: [9.55, 0, 3], r: [0, 504, 0], s: [1, 1, 1],
    components: [{ kind: 'archRef', modelId: 41100 }, { kind: 'classicPin', bsaIndex: 1, blockName: 'N0000002.RDB', rootIndex: 0, objectIndex: 3, mode: 'adopt' }],
  } as DocNode);
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  shell.selectNodes(['wall']);
  return shell;
}

function type(title: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(`label[title="${title}"] input`)!;
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

const wall = (shell: AstrolabeV2Shell): DocNode => shell.store.activeDoc.nodes.wall!;
const mode = (shell: AstrolabeV2Shell): string | undefined => wall(shell).components.flatMap((c) => (c.kind === 'classicPin' ? [c.mode] : []))[0];

describe('Revert on an imported object', () => {
  it('restores a position that was typed', async () => {
    const shell = await pinned();
    type('Position X (m)', '14.55');
    expect([wall(shell).t[0], mode(shell)]).toEqual([14.55, 'set']);
    click('pin-revert-btn');
    expect([wall(shell).t, mode(shell)]).toEqual([[9.55, 0, 3], 'adopt']);
  });

  it('restores the rotation after a typed yaw, a gizmo turn, and a scale', async () => {
    const shell = await pinned();
    type('Yaw (deg)', '30');
    applyRotateDelta(shell, 'wall', 'x', 15);
    applyScaleDelta(shell, 'wall', 'y', 0.5);
    expect(nodeFileRotation(wall(shell))[1]).not.toBeCloseTo(504, 0);
    shell.syncUi();
    click('pin-revert-btn');
    expect(wall(shell).r).toEqual([0, 504, 0]);
    expect(nodeFileRotation(wall(shell)).map((v) => v + 0)).toEqual([0, 504, 0]);
    expect(wall(shell).s).toEqual([1, 1, 1]);
    expect(mode(shell)).toBe('adopt');
  });

  it('keeps the first position when the object is hidden after a move', async () => {
    const shell = await pinned();
    applyRotateDelta(shell, 'wall', 'y', 45);
    shell.syncUi();
    click('pin-hide-btn');
    click('pin-revert-btn');
    expect(wall(shell).r).toEqual([0, 504, 0]);
    expect(wall(shell).visible).not.toBe(false);
  });
});
