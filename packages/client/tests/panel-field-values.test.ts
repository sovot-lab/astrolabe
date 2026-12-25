// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { buildAmbientZonesSection } from '../src/studio/panels/ambientZonePanel.ts';
import { buildOverworldRoadsSection } from '../src/studio/panels/overworldRoadsPanel.ts';
import { buildDfuQrcEditorSection } from '../src/studio/panels/qrcEditorPanel.ts';
import { buildMultiStageNodeSections } from '../src/studio/panels/stageInspectorSection.ts';
import { createPanelHost } from './support/panelHost.ts';
import { makeShell } from './support/shellHarness.ts';

beforeEach(() => localStorage.clear());

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const node = (id: string, t: [number, number, number], components: unknown[] = []): DocNode =>
  ({ id, parentId: null, name: id, kind: 'prim', t, r: [0, 0, 0], s: [1, 1, 1], components }) as DocNode;

it('Apply Offset leaves an axis with no offset exactly as it was', async () => {
  const shell = await makeShell();
  shell.store.addNode(node('a', [10.123, 1.456, 3.789]));
  shell.store.addNode(node('b', [1.005, 0, 0], [{ kind: 'waypointPath', pathId: 'p', points: [[4, 0, 4]], loop: false }]));
  shell.inspectorOpen = true;
  shell.selectNodes(['a', 'b']);
  type(document.querySelector('#batch-offset-y')!, '1.5');
  document.querySelector<HTMLButtonElement>('#batch-apply-offset-btn')!.click();
  expect(shell.store.activeDoc.nodes.a!.t).toEqual([10.123, 2.96, 3.789]);
  expect(shell.store.activeDoc.nodes.b!.components[0]).toMatchObject({ points: [[4, 1.5, 4]] });
});

it('a zone cannot take the key of another zone', () => {
  const { host, store } = createPanelHost();
  host.showToast = vi.fn();
  const zone = (key: string) => ({ key, shape: 'sphere', center: [0, 0, 0], radius: 8, falloffMeters: 2 });
  store.transactStage('Zones', (d) => void (d.environment.atmosphere.ambientZones = [zone('crypt'), zone('yard')] as never));
  host.getStagesSnapshot = () => ({ ...createPanelHost().host.getStagesSnapshot(), currentStage: store.currentStage });
  const input = buildAmbientZonesSection(host).querySelectorAll<HTMLInputElement>('.zone-key-input')[1]!;
  type(input, 'crypt');
  expect(input.value).toBe('yard');
  expect(host.showToast).toHaveBeenCalledWith(expect.stringMatching(/crypt/));
  expect(store.canUndo() && store.getHistoryEntries()).toHaveLength(1);
});

it('the foundation skirt width stays after the panel is rebuilt', () => {
  const { host } = createPanelHost();
  const width = () => buildOverworldRoadsSection(host).querySelector<HTMLInputElement>('#foundation-skirt-width')!;
  const first = width();
  expect(first.value).toBe('5');
  type(first, '8.5');
  expect(width().value).toBe('8.5');
  type(width(), '900');
  expect(width().value).toBe('24');
});

it('Jump to Target Stage is off when the stage is gone', () => {
  const { host, store } = createPanelHost();
  const jump = (targetStageId: string) => {
    const id = store.allocId('door');
    store.addNode({ ...node(id, [0, 0, 0], [{ kind: 'portalLink', targetStageId, portalKind: 'dungeon_door' }]), kind: 'exit' });
    const root = document.createElement('div');
    root.append(...buildMultiStageNodeSections(host, store.activeDoc.nodes[id]!));
    return root.querySelector<HTMLButtonElement>('#portal-jump-stage-btn')!;
  };
  const gone = jump('deleted-stage');
  expect(gone.disabled).toBe(true);
  expect(gone.title).toMatch(/deleted/);
  expect(jump(store.currentStageId).disabled).toBe(false);
});

describe('a blank name', () => {
  it('goes back to the kept enemy, person, or container name', async () => {
    const shell = await makeShell();
    shell.inspectorOpen = true;
    for (const [selector, component, field] of [
      ['#enc-enemy-name-input', { kind: 'encounter', enemyId: 7, enemyName: 'Skeleton', count: 1 }, 'enemyName'],
      ['#npc-name-input', { kind: 'flat', textureArchive: 182, textureRecord: 1, flags: 0, magnitude: 1, npcProfile: { name: 'Ann', lines: ['hi'] } }, 'npcName'],
      ['#loot-container-name-input', { kind: 'loot', containerName: 'Old Chest', lootTable: 'K', items: [] }, 'containerName'],
    ] as const) {
      const id = `n-${component.kind}`;
      shell.store.addNode(node(id, [0, 0, 0], [component]));
      shell.selectNodes([id]);
      const input = document.querySelector<HTMLInputElement>(selector)!;
      const kept = input.value;
      type(input, '   ');
      await vi.waitFor(() => expect(document.querySelector<HTMLInputElement>(selector)!.value, field).toBe(kept));
    }
  });
});

it('a stale quest override is reported only on its own stage', () => {
  const { host, store } = createPanelHost();
  host.setQrcOverride = (source) => store.setQrcOverride(source);
  const save = () => buildDfuQrcEditorSection(host).querySelector<HTMLButtonElement>('#qrc-save-override-btn')!.click();
  const stale = () => buildDfuQrcEditorSection(host).querySelector('#qrc-stale-warning') !== null;
  const first = store.currentStageId;
  save();
  expect(stale()).toBe(false);
  store.createStage({ id: 'second', name: 'Second', kind: 'dungeon', switchTo: true });
  save();
  store.switchStage(first);
  expect(stale()).toBe(false);
  store.switchStage('second');
  expect(stale()).toBe(false);
});
