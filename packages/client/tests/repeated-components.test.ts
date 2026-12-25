// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { DocComponent, DocNode } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

async function twoOf(components: DocComponent[]): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  shell.store.addNode({ id: 'host', parentId: null, name: 'host', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components } as DocNode);
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  shell.selectNodes(['host']);
  return shell;
}

function set(id: string, value: string, event: 'change' | 'input' = 'change'): void {
  const field = document.getElementById(id) as HTMLInputElement | null;
  if (!field) throw new Error(`No field #${id}`);
  field.value = value;
  field.dispatchEvent(new Event(event, { bubbles: true }));
}

const comps = (shell: AstrolabeV2Shell): any[] => shell.store.activeDoc.nodes.host!.components;

type Case = [kind: string, a: DocComponent, b: DocComponent, field: string, value: string, key: string, expected: unknown];
const rule = (triggerEvent: string, value: string): DocComponent => ({ kind: 'scriptRule', triggerEvent, actions: [{ type: 'message', value }] } as DocComponent);
const CASES: Case[] = [
  ['encounter', { kind: 'encounter', enemyId: 1, enemyName: 'Rat', count: 1, levelTier: 1 }, { kind: 'encounter', enemyId: 15, enemyName: 'Skeleton', count: 2, levelTier: 5 }, 'enc-count-input', '4', 'count', 4],
  ['loot', { kind: 'loot', containerName: 'Urn', lootTable: 'gold' }, { kind: 'loot', containerName: 'Chest', lootTable: 'armor' }, 'loot-container-name-input', 'Box', 'containerName', 'Box'],
  ['scenarioBeat', { kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'A', text: 'a' }, { kind: 'scenarioBeat', beatKind: 'bossDefeat', order: 2, title: 'B', text: 'b' }, 'beat-title-input', 'New', 'title', 'New'],
  ['trigger', { kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 2, action: { kind: 'door' } }, { kind: 'trigger', shape: 'sphere', halfExtents: [2, 2, 2], radius: 5, action: { kind: 'trap' } }, 'trigger-radius-input', '3', 'radius', 3],
  ['light', { kind: 'light', radius: 4, color: '#111111' }, { kind: 'light', radius: 9, color: '#222222' }, 'light-radius-input', '6', 'radius', 6],
  ['ambientSound', { kind: 'ambientSound', soundIndex: 1, radius: 10, volume: 0.5, loop: true }, { kind: 'ambientSound', soundIndex: 2, radius: 20, volume: 1, loop: false }, 'ambient-sound-radius-input', '12', 'radius', 12],
  ['scriptRule', rule('onEnter', 'one'), rule('onKill', 'two'), 'script-event-select', 'onTimer', 'triggerEvent', 'onTimer'],
  ['actionLink', { kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis: 1, duration: 10, magnitude: 5, targetNodeId: 'a' }, { kind: 'actionLink', triggerFlag: 2, actionFlag: 8, axis: 3, duration: 20, magnitude: 9, targetNodeId: 'b' }, 'action-duration-input', '33', 'duration', 33],
];

describe('an object with two components of one kind', () => {
  for (const [kind, a, b, field, value, key, expected] of CASES) {
    it(`shows both ${kind} components, and each field edits its own`, async () => {
      const first = await twoOf([a, b]);
      set(field, value);
      expect(comps(first)[0]).toEqual({ ...a, [key]: expected });
      expect(comps(first)[1]).toEqual(b);

      const second = await twoOf([a, b]);
      set(`${field}-2`, value);
      expect(comps(second)[0]).toEqual(a);
      expect(comps(second)[1]).toEqual({ ...b, [key]: expected });
    });
  }

  it('drags the slider of the second light alone', async () => {
    const shell = await twoOf([{ kind: 'light', radius: 4 }, { kind: 'light', radius: 9 }]);
    set('light-radius-slider-2', '15', 'input');
    expect(comps(shell).map((c) => c.radius)).toEqual([4, 15]);
  });

  it('adds an action to the second rule alone', async () => {
    const shell = await twoOf([rule('onEnter', 'one'), rule('onKill', 'two')]);
    document.getElementById('script-add-action-btn-2')!.click();
    expect(comps(shell).map((c) => c.actions.map((x: { value: string }) => x.value))).toEqual([['one'], ['two', '']]);
  });
});
