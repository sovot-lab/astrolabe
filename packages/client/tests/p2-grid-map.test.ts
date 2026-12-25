// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { DocNode, GridPlacementComponent } from '@astrolabe/core';
import { buildDeduplicatedGridCells, markMinimapUserToggled, renderMinimap, setGridMetadataExpanded } from '../src/studio/panels/gridMatrixPanel.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';
import { createPanelHost } from './support/panelHost.ts';

function room(id: string, x: number, gridCell?: Partial<GridPlacementComponent>): DocNode {
  return {
    id, parentId: null, name: id, kind: 'room', t: [x, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
    components: gridCell ? [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: false, blockName: 'NBF00001.RDB', ...gridCell }] : [],
  };
}

function gridMap(nodes: DocNode[]) {
  const { host, store } = createPanelHost();
  store.transact('rooms', (doc) => {
    doc.nodes = Object.fromEntries(nodes.map((n) => [n.id, n]));
    doc.rootOrder = nodes.map((n) => n.id);
    doc.children = {};
  });
  host.minimapOpen = true;
  markMinimapUserToggled();
  const wrap = document.createElement('div');
  const draw = () => renderMinimap(host, wrap);
  const change = (id: string, patch: { value?: string; checked?: boolean }) => {
    draw();
    const input = wrap.querySelector(id) as HTMLInputElement;
    Object.assign(input, patch);
    input.dispatchEvent(new Event('change'));
  };
  const flags = (id: string) => store.activeDoc.nodes[id]!.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent;
  return { host: host as StudioPanelHost, store, wrap, draw, change, flags };
}

describe('grid map', () => {
  it('changes castle and water on every room in the cell', () => {
    const map = gridMap([room('a', 0, { castleBlock: true, waterLevel: -80 }), room('b', 0, { castleBlock: true, waterLevel: -80 })]);
    map.change('#grid-cell-castle-check', { checked: false });
    map.change('#grid-cell-water-input', { value: '' });
    for (const id of ['a', 'b']) {
      expect(map.flags(id).castleBlock).toBe(false);
      expect(map.flags(id).waterLevel).toBeUndefined();
    }
    map.draw();
    expect((map.wrap.querySelector('#grid-cell-castle-check') as HTMLInputElement).checked).toBe(false);
  });

  it('keeps one start block and clears it on every room in the cell', () => {
    const map = gridMap([room('a', 0, { isStartingBlock: true }), room('b', 0, { isStartingBlock: true })]);
    map.draw();
    (map.wrap.querySelector('#grid-cell-start-btn') as HTMLButtonElement).click();
    expect([map.flags('a').isStartingBlock, map.flags('b').isStartingBlock]).toEqual([false, false]);
    map.draw();
    (map.wrap.querySelector('#grid-cell-start-btn') as HTMLButtonElement).click();
    expect([map.flags('a').isStartingBlock, map.flags('b').isStartingBlock]).toEqual([true, false]);
  });

  it('keeps the dungeon number when its field is left blank', () => {
    const map = gridMap([room('a', 0)]);
    setGridMetadataExpanded(true);
    map.store.transact('number', (doc) => { doc.stage.dungeonNumber = 321; });
    map.change('#grid-meta-dungeon-number', { value: '' });
    expect(map.store.activeDoc.stage.dungeonNumber).toBe(321);
    map.change('#grid-meta-dungeon-number', { value: '99999' });
    expect(map.store.activeDoc.stage.dungeonNumber).toBe(65535);
  });

  it('files a freeform room under the cell that holds it', () => {
    const { store } = gridMap([room('far', 40), room('west', -10)]);
    expect(buildDeduplicatedGridCells(store.activeDoc).map((c) => c.x)).toEqual([0, -1]);
  });

  it('sends overworld slot fields through the Overworld Slot rules', () => {
    const map = gridMap([room('a', 0, {}), room('b', 51.2, { x: 1 })]);
    setGridMetadataExpanded(true);
    for (const [id, value, patch] of [
      ['#grid-meta-pixel-x', '210', { pixelX: 210 }],
      ['#grid-meta-pixel-y', '190', { pixelY: 190 }],
      ['#grid-meta-entrance-block', ' custaa30.rmb ', { entranceBlock: ' custaa30.rmb ' }],
      ['#grid-meta-region', '5', { regionIndex: 5 }],
      ['#grid-meta-climate', '224', { worldClimate: 224 }],
    ] as const) {
      map.change(id, { value });
      expect(map.host.updateOverworldSlot).toHaveBeenLastCalledWith(patch);
    }
    setGridMetadataExpanded(false);
  });
});
