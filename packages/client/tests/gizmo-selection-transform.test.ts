// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { fileRotToDeg, nodeFileRotation, type DocComponent, type DocNode, type Vec3 } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { applyDragDelta, applyRotateDelta, applyScaleDelta, duplicateForShiftDrag } from '../src/studio/app/transformController.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

const prim: DocComponent = { kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 74, textureRecord: 2 };

function add(shell: AstrolabeV2Shell, id: string, t: Vec3, parentId: string | null = null, components: DocComponent[] = [prim]): void {
  shell.store.addNode({ id, parentId, name: id, kind: 'prim', t, r: [0, 0, 0], s: [1, 1, 1], components } as DocNode);
}

const at = (shell: AstrolabeV2Shell, id: string): Vec3 => shell.store.activeDoc.nodes[id]!.t;
const yaw = (shell: AstrolabeV2Shell, id: string): number => fileRotToDeg(nodeFileRotation(shell.store.activeDoc.nodes[id]!))[1];

/** A parent with a child and a grandchild, plus one unrelated node. */
async function family(): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  add(shell, 'room', [10, 0, 10]);
  add(shell, 'table', [12, 0, 10], 'room');
  add(shell, 'cup', [12, 1, 11], 'table');
  add(shell, 'other', [30, 0, 30]);
  return shell;
}

describe('gizmo edits of several objects', () => {
  it('move every selected object by the same amount, as one undo step', async () => {
    const shell = await family();
    shell.selectNodes(['other', 'cup']);
    const steps = shell.store.getHistoryEntries().length;
    shell.beginGesture('move X');
    applyDragDelta(shell, 'other', 'x', 1);
    applyDragDelta(shell, 'other', 'x', 1);
    shell.endGesture();
    expect([at(shell, 'other'), at(shell, 'cup'), at(shell, 'table')]).toEqual([[32, 0, 30], [14, 1, 11], [12, 0, 10]]);
    expect(shell.store.getHistoryEntries()).toHaveLength(steps + 1);
    shell.store.undo();
    expect([at(shell, 'other'), at(shell, 'cup')]).toEqual([[30, 0, 30], [12, 1, 11]]);
  });

  it('move the children of a dragged parent, and the patrol points they own', async () => {
    const shell = await family();
    add(shell, 'patrol', [10, 0, 10], 'room', [{ kind: 'waypointPath', points: [[10, 0, 10], [14, 0, 10]], loop: true, waitSec: 0, speed: 2 }]);
    shell.selectNodes(['room']);
    applyDragDelta(shell, 'room', 'z', -3);
    expect([at(shell, 'room'), at(shell, 'table'), at(shell, 'cup'), at(shell, 'other')]).toEqual([[10, 0, 7], [12, 0, 7], [12, 1, 8], [30, 0, 30]]);
    expect(shell.store.activeDoc.nodes.patrol!.components[0]).toMatchObject({ points: [[10, 0, 7], [14, 0, 7]] });
  });

  it('move an object once when its parent, its linked set, and the selection all include it', async () => {
    const shell = await family();
    shell.store.linkNodes(['room', 'cup']);
    shell.selectNodes(['room', 'table']);
    applyDragDelta(shell, 'room', 'x', 2);
    expect([at(shell, 'room'), at(shell, 'table'), at(shell, 'cup')]).toEqual([[12, 0, 10], [14, 0, 10], [14, 1, 11]]);
  });

  it('move only the selected object in Edit Linked', async () => {
    const shell = await family();
    shell.store.linkNodes(['room', 'other']);
    shell.selectNodes(['room']);
    shell.renderer.subSelect = 'linked';
    applyDragDelta(shell, 'room', 'x', 2);
    expect([at(shell, 'room'), at(shell, 'table'), at(shell, 'other')]).toEqual([[12, 0, 10], [12, 0, 10], [30, 0, 30]]);
  });

  it('turn the group around the object that holds the gizmo', async () => {
    const shell = await family();
    shell.selectNodes(['room']);
    for (let i = 0; i < 6; i++) applyRotateDelta(shell, 'room', 'y', 15);
    expect(at(shell, 'room')).toEqual([10, 0, 10]);
    // Classic rotations hold 2048 steps a turn, so each 15 degree step lands within 0.09 degrees.
    expect(Math.abs(yaw(shell, 'room') - 90)).toBeLessThan(0.2);
    expect(yaw(shell, 'table')).toBeCloseTo(yaw(shell, 'room'), 3);
    const table = at(shell, 'table');
    expect(table[0]).toBeCloseTo(10, 1);
    expect(Math.abs(table[2] - 10)).toBeCloseTo(2, 1);
    const cup = at(shell, 'cup');
    expect(cup[1]).toBe(1);
    expect(Math.hypot(cup[0] - table[0], cup[2] - table[2])).toBeCloseTo(1, 2);
  });

  it('scale the spacing of the group with its size', async () => {
    const shell = await family();
    shell.selectNodes(['room']);
    applyScaleDelta(shell, 'room', 'x', 1);
    expect(shell.store.activeDoc.nodes.room!.s).toEqual([2, 1, 1]);
    expect(shell.store.activeDoc.nodes.table!.s).toEqual([2, 1, 1]);
    expect([at(shell, 'room'), at(shell, 'table'), at(shell, 'cup')]).toEqual([[10, 0, 10], [14, 0, 10], [14, 1, 11]]);
  });

  it('mark moved imported children as overrides that remember where they were', async () => {
    const shell = await family();
    add(shell, 'pinned', [11, 0, 11], 'room', [{ kind: 'archRef', modelId: 41100 }, { kind: 'classicPin', bsaIndex: 1, blockName: 'N0000002.RDB', rootIndex: 0, objectIndex: 3, mode: 'adopt' }]);
    shell.selectNodes(['room']);
    applyDragDelta(shell, 'room', 'x', 2);
    applyDragDelta(shell, 'room', 'x', 2);
    expect(at(shell, 'pinned')).toEqual([15, 0, 11]);
    expect(shell.store.activeDoc.nodes.pinned!.components[1]).toMatchObject({ mode: 'set', fields: { _origT: [11, 0, 11] } });
  });

  it('carry the children of a parent whose position is typed', async () => {
    const shell = await family();
    shell.inspectorOpen = true;
    shell.inspectorTab = 'props';
    shell.selectNodes(['room']);
    const input = document.querySelector<HTMLInputElement>('label[title="Position X (m)"] input')!;
    input.value = '15';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect([at(shell, 'room'), at(shell, 'table'), at(shell, 'cup')]).toEqual([[15, 0, 10], [17, 0, 10], [17, 1, 11]]);
  });
});

describe('Shift-drag copies', () => {
  function shiftDrag(shell: AstrolabeV2Shell, id: string): string {
    const copy = duplicateForShiftDrag(shell, id)!;
    shell.beginGesture('move X');
    applyDragDelta(shell, copy, 'x', 5);
    shell.endGesture();
    return copy;
  }

  it('move a copied parent with its copied children and leave the originals', async () => {
    const shell = await family();
    shell.selectNodes(['room']);
    const count = Object.keys(shell.store.activeDoc.nodes).length;
    const copy = shiftDrag(shell, 'room');
    const kid = shell.store.activeDoc.children[copy]![0]!;
    expect([at(shell, copy), at(shell, kid)]).toEqual([[15, 0, 10], [17, 0, 10]]);
    expect([at(shell, 'room'), at(shell, 'table'), at(shell, 'cup')]).toEqual([[10, 0, 10], [12, 0, 10], [12, 1, 11]]);
    shell.store.undo();
    expect(Object.keys(shell.store.activeDoc.nodes)).toHaveLength(count);
  });

  it('copy every member of a linked set into a new set', async () => {
    const shell = await family();
    const group = shell.store.linkNodes(['cup', 'other']);
    shell.selectNodes(['other']);
    const copy = shiftDrag(shell, 'other');
    const next = shell.store.activeDoc.nodes[copy]!.linkGroupId;
    const members = Object.values(shell.store.activeDoc.nodes).filter((n) => n.linkGroupId === next);
    expect(next).not.toBe(group);
    expect(members.map((n) => n.t).sort()).toEqual([[17, 1, 11], [35, 0, 30]]);
    expect([at(shell, 'cup'), at(shell, 'other')]).toEqual([[12, 1, 11], [30, 0, 30]]);
  });

  it('copy the whole selection and select the copies', async () => {
    const shell = await family();
    shell.selectNodes(['other', 'table']);
    const copy = shiftDrag(shell, 'other');
    expect(shell.selectedNodeId).toBe(copy);
    expect([...shell.selectedNodeIds].map((id) => at(shell, id)).sort()).toEqual([[17, 0, 10], [35, 0, 30]]);
  });
});
