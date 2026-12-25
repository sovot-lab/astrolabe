// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { buildPrimMesh, triggerFootprintAreaM2, type DocNode, type PrimComponent, type TriggerComponent } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

async function place(shell: AstrolabeV2Shell, preset: string): Promise<DocNode[]> {
  shell.libraryOpen = true;
  shell.libraryTab = 'parts';
  shell.syncUi();
  const before = new Set(Object.keys(shell.store.activeDoc.nodes));
  document.querySelector<HTMLButtonElement>(`[data-kit-preset="${preset}"]`)!.click();
  (shell as unknown as { handlePlaceAtPoint(pos: number[], keep: boolean): void }).handlePlaceAtPoint([40, 0, 40], false);
  return Object.values(shell.store.activeDoc.nodes).filter((n) => !before.has(n.id));
}

const prim = (n: DocNode): PrimComponent => n.components.find((c): c is PrimComponent => c.kind === 'prim')!;

/** World extent of the prims of a set of unrotated nodes. */
function extent(nodes: DocNode[]): { min: number[]; max: number[] } {
  const pts = nodes.filter((n) => prim(n)).flatMap((n) => buildPrimMesh(prim(n)).points.map((p) => p.map((v, i) => v / 40 + n.t[i]!)));
  return { min: [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i]!))), max: [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i]!))) };
}

describe('Parts cards', () => {
  it('build the archway and the trigger zone at the sizes they state', async () => {
    const shell = await makeShell();
    const [arch] = await place(shell, 'prim-stone-arch');
    expect(prim(arch!)).toMatchObject({ shape: 'archway', size: [4, 4.2, 3.2] });
    const [zone] = await place(shell, 'trigger-shrine-plate');
    expect(triggerFootprintAreaM2(zone!.components[0] as TriggerComponent)).toBeCloseTo(12.5, 6);
  });

  it('build a 12 m chamber with a floor, walls, and a west doorway to walk through, as one undo step', async () => {
    const shell = await makeShell();
    const steps = shell.store.getHistoryEntries().length;
    const made = await place(shell, 'room-stone-shrine');
    expect(shell.store.getHistoryEntries()).toHaveLength(steps + 1);
    const root = made.find((n) => n.kind === 'room')!;
    expect(made.filter((n) => n !== root).every((n) => n.parentId === root.id)).toBe(true);
    const box = extent(made);
    expect(box.max[0]! - box.min[0]!).toBeGreaterThanOrEqual(12);
    expect(box.max[2]! - box.min[2]!).toBeGreaterThanOrEqual(12);
    const solidAt = (x: number, y: number, z: number): boolean => made.some((n) => {
      if (!prim(n)) return false;
      const e = extent([n]);
      return [x, y, z].every((v, i) => v > e.min[i]! && v < e.max[i]!);
    });
    const [cx, , cz] = root.t;
    expect(solidAt(cx, 1.5, cz)).toBe(false);
    expect(solidAt(cx, -0.1, cz)).toBe(true);
    expect(solidAt(cx - 6.1, 1.5, cz)).toBe(false);
    for (const [dx, dz] of [[6.1, 0], [0, 6.1], [0, -6.1]] as const) expect(solidAt(cx + dx, 1.5, cz + dz)).toBe(true);
    expect(root.components).toContainEqual({ kind: 'doorSocket', edge: 'W', slot: 0 });
  });

  it('offers no card for a classic block it cannot place', async () => {
    const shell = await makeShell();
    shell.libraryOpen = true;
    shell.libraryTab = 'parts';
    shell.syncUi();
    expect([...document.querySelectorAll<HTMLElement>('[data-kit-preset]')].map((c) => c.textContent).join()).not.toMatch(/\.RDB/);
  });
});
