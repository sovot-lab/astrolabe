// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeInputShell } from './support/viewportDriver.ts';
import { makeShell } from './support/shellHarness.ts';

beforeEach(() => localStorage.clear());

const press = (key: string, mods: KeyboardEventInit = {}): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));
};
const box = (id: string, x: number) => ({ id, parentId: null, name: id, kind: 'prim' as const, t: [x, 0, 0] as [number, number, number], r: [0, 0, 0] as [number, number, number], s: [1, 1, 1] as [number, number, number], components: [] });

describe('Duplicate with several nodes selected', () => {
  for (const [how, act] of [
    ['Ctrl+D', () => press('d', { ctrlKey: true })],
    ['the Duplicate button', () => document.querySelector<HTMLButtonElement>('#duplicate-node-btn')!.click()],
  ] as const) {
    it(`copies all of them in one undo step and selects the copies: ${how}`, async () => {
      const shell = await makeShell();
      const ids = ['a', 'b', 'c'];
      ids.forEach((id, i) => shell.store.addNode(box(id, i * 3)));
      shell.inspectorOpen = true;
      shell.selectNodes(ids);
      const before = Object.keys(shell.store.activeDoc.nodes);
      act();
      const copies = Object.keys(shell.store.activeDoc.nodes).filter((id) => !before.includes(id));
      expect(copies).toHaveLength(3);
      expect([...shell.selectedNodeIds].sort()).toEqual(copies.sort());
      shell.store.undo();
      expect(Object.keys(shell.store.activeDoc.nodes)).toEqual(before);
    });
  }
});

describe('undo during a pointer drag', () => {
  it('waits for the release, so the drag is one undo step', async () => {
    const { shell, emit, gizmo } = await makeInputShell();
    const id = 'room-b-pedestal';
    shell.selectNodes([id]);
    shell.setTool('move');
    const start = shell.store.activeDoc.nodes[id]!.t;
    const steps = shell.store.getHistoryEntries().length;
    const h = gizmo(id, 'x');
    const move = (px: number): void => emit('pointermove', h.x + px, h.y + px / 2);
    emit('pointerdown', h.x, h.y);
    for (const px of [20, 40, 60]) move(px);
    press('z', { ctrlKey: true });
    press('y', { ctrlKey: true });
    for (const px of [80, 100, 120]) move(px);
    emit('pointerup', h.x + 120, h.y + 60);
    expect(shell.store.activeDoc.nodes[id]!.t).not.toEqual(start);
    expect(shell.store.getHistoryEntries()).toHaveLength(steps + 1);
    press('z', { ctrlKey: true });
    expect(shell.store.activeDoc.nodes[id]!.t).toEqual(start);
  });
});

describe('single-key shortcuts', () => {
  it('S cycles the snap step and keeps the tool', async () => {
    const shell = await makeShell();
    shell.setTool('move');
    const step = shell.renderer.snapStepM;
    press('s');
    expect(shell.renderer.tool).toBe('move');
    expect(shell.renderer.snapStepM).not.toBe(step);
  });

  it('Shift+G closes the Flow graph it opened', async () => {
    const shell = await makeShell();
    press('G', { shiftKey: true });
    expect(shell.flowGraphOpen).toBe(true);
    press('G', { shiftKey: true });
    expect(shell.flowGraphOpen).toBe(false);
  });

  it('Ctrl+K closes the Start Screen and About before it opens the palette', async () => {
    const shell = await makeShell();
    for (const dialog of ['startModalOpen', 'aboutModalOpen'] as const) {
      shell[dialog] = true;
      shell.syncUi();
      press('k', { ctrlKey: true });
      expect(shell.paletteOpen).toBe(true);
      expect(shell[dialog]).toBe(false);
      expect(document.getElementById('palette-modal')!.contains(document.activeElement)).toBe(true);
      press('k', { ctrlKey: true });
    }
  });
});

it('an empty click during a target pick keeps both the pick and the selection', async () => {
  const shell = await makeShell();
  const [lever, door] = Object.keys(shell.store.activeDoc.nodes);
  const onPicked = vi.fn();
  shell.selectNodes([lever!]);
  shell.startTargetPick('Lever', onPicked);
  const hit = (id: string | null): void => (shell as unknown as { handleViewportSelect(id: string | null): void }).handleViewportSelect(id);
  hit(null);
  expect(shell.selectedNodeId).toBe(lever);
  expect(shell.session.modeKind).toBe('pickTarget');
  hit(door!);
  expect(onPicked).toHaveBeenCalledWith(door);
  expect(shell.session.modeKind).toBe('idle');
});
