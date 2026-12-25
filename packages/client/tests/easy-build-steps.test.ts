// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDungeonDocument } from '@astrolabe/core';
import { listOpenArchSockets } from '@astrolabe/spatial';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { makeShell } from './support/shellHarness.ts';

beforeEach(() => localStorage.clear());

async function building(): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  const doc = createBlankDungeonDocument({ title: 'Halls' });
  Object.assign(doc, { nodes: {}, rootOrder: [], children: {} });
  shell.replaceProjectState(doc, 'Load halls');
  shell.easyBuild.toggle(true);
  return shell;
}

const pieces = (shell: AstrolabeV2Shell): string[] => Object.values(shell.store.activeDoc.nodes).filter((n) => n.components.some((c) => c.kind === 'archRef')).map((n) => n.id);

describe('Easy Build Step Back', () => {
  it('never undoes an edit that is not a placement', async () => {
    const shell = await building();
    const eb = shell.easyBuild;
    expect(eb.commitPiece()).toBe(true);
    const id = pieces(shell)[0]!;
    expect(eb.commitPiece(67000)).toBe(true);
    shell.store.undo();
    shell.store.updateNode(id, { name: 'Renamed' }, 'Rename');
    expect(eb.stepBackUndo()).toBe(false);
    expect(shell.store.activeDoc.nodes[id]!.name).toBe('Renamed');
  });

  it('leaves the newest edit alone when the undo list is full', async () => {
    const shell = await building();
    const eb = shell.easyBuild;
    eb.commitPiece();
    const id = pieces(shell)[0]!;
    for (let i = 0; i < 120; i++) shell.store.updateNode(id, { name: `Edit ${i}` }, 'Rename');
    eb.commitPiece(67000);
    shell.store.updateNode(id, { name: 'Last' }, 'Rename');
    expect(eb.stepBackUndo()).toBe(false);
    expect(shell.store.activeDoc.nodes[id]!.name).toBe('Last');
  });

  it('steps back through a redone placement, then the one before it', async () => {
    const shell = await building();
    const eb = shell.easyBuild;
    eb.commitPiece();
    eb.commitPiece(67000);
    shell.store.undo();
    shell.store.redo();
    expect(eb.stepBackUndo()).toBe(true);
    expect(pieces(shell)).toHaveLength(1);
    expect(eb.stepBackUndo()).toBe(true);
    expect(pieces(shell)).toHaveLength(0);
  });
});

describe('Easy Build Seal Ends', () => {
  it('is a step that Step Back removes', async () => {
    const shell = await building();
    const eb = shell.easyBuild;
    eb.commitPiece();
    const before = pieces(shell).length;
    expect(eb.sealOpenEnds()).toBeGreaterThan(0);
    expect(document.querySelector<HTMLButtonElement>('#eb-back-btn')!.disabled).toBe(false);
    expect(eb.stepBackUndo()).toBe(true);
    expect(pieces(shell)).toHaveLength(before);
  });

  it('selects and shows an end it had to skip', async () => {
    const shell = await building();
    const eb = shell.easyBuild;
    eb.commitPiece();
    eb.commitPiece(67000);
    const open = listOpenArchSockets(shell.store.activeDoc);
    const blocked = open.at(-1)!;
    const [x, y, z] = blocked.worldPos;
    shell.store.addNode({ id: 'rubble', parentId: null, name: 'rubble', kind: 'prim', t: [x, y, z], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 67000, description: 'BLK' }] });
    const toast = vi.spyOn(shell, 'showToast');
    const steps = shell.store.getHistoryEntries().length;
    const sealed = eb.sealOpenEnds();
    const left = listOpenArchSockets(shell.store.activeDoc);
    expect(left.length).toBeGreaterThan(0);
    expect(toast.mock.lastCall![0]).toMatch(/skipped \d+ end/);
    expect(left.map((s) => s.socketId)).toContain(eb.activeSocketId);
    const active = left.find((s) => s.socketId === eb.activeSocketId)!;
    expect(shell.renderer.activeSocketId).toBe(active.socketId);
    expect([shell.renderer.camera.target[0], shell.renderer.camera.target[2]]).toEqual([active.worldPos[0], active.worldPos[2]]);
    expect(shell.store.getHistoryEntries()).toHaveLength(steps + (sealed > 0 ? 1 : 0));
  });
});
