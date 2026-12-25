// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { ProjectStore, buildRoomFromRdbSnapshot, createBlankDungeonDocument, type ClassicObjectSnapshot, type DocNode, type GridPlacementComponent } from '@astrolabe/core';
import { bunnyfallTarget, dfuTarget } from '@astrolabe/targets';
import { buildBatchInspectorSection } from '../src/studio/panels/batchInspector.ts';
import { renderMinimap, setGridMetadataExpanded } from '../src/studio/panels/gridMatrixPanel.ts';
import { promoteClassicPinToSet } from '@astrolabe/spatial';
import { createPanelHost } from './support/panelHost.ts';

const spawn = (x: number): DocNode => ({ id: 'start', parentId: null, name: 'Player Start', kind: 'spawn', t: [x, 0, 10], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'spawn', tag: 'start', isStarting: true }] });
const prop = (id: string, name: string, x: number): DocNode => ({ id, parentId: null, name, kind: 'pin', t: [x, 0, 10], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'archRef', modelId: 41100, description: 'CHR' }] });

function harness(nodes: DocNode[]) {
  const { host } = createPanelHost();
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'Freeform' }));
  for (const n of nodes) store.addNode(n);
  Object.assign(host, { store, minimapOpen: true, promoteClassicPinToSet });
  const wrap = document.createElement('div');
  document.body.replaceChildren(wrap);
  const click = (nodeId: string, selector: string): void => {
    host.selectNodes([nodeId]);
    setGridMetadataExpanded(true);
    renderMinimap(host, wrap);
    const button = wrap.querySelector<HTMLElement>(selector);
    expect(button, selector).not.toBeNull();
    button!.click();
  };
  const cells = (): GridPlacementComponent[] => Object.values(store.activeDoc.nodes).flatMap((n) => n.components.filter((c): c is GridPlacementComponent => c.kind === 'gridCell'));
  return { host, store, click, cells };
}

describe('grid map settings on freeform rooms', () => {
  it('flooding one room keeps every room in the export with one starting block', async () => {
    const { store, click, cells } = harness([spawn(10), prop('hall', 'Entrance Hall', 12), prop('vault', 'Flooded Vault', 105)]);
    click('vault', '#grid-cell-water-toggle-btn');
    expect(cells().map((c) => c.blockName).sort()).toEqual(['NBF00001.RDB', 'NBF00002.RDB']);
    expect(cells().filter((c) => c.isStartingBlock)).toHaveLength(1);
    expect(cells().find((c) => c.isStartingBlock)!.x).toBe(0);
    expect(cells().filter((c) => c.waterLevel !== undefined)).toHaveLength(1);
    for (const target of [dfuTarget, bunnyfallTarget]) {
      const res = await target.compile(store.activeDoc);
      const objects = res.files.filter((f) => /^WorldData\/N(BF|DFU).*\.json$/.test(f.path)).map((f) => JSON.parse(new TextDecoder().decode(f.bytes)).RdbBlock.ObjectRootList[0].RdbObjects.length);
      // The flooded room has its prop and the start marker that stores the water level.
      expect(objects.sort(), target.id).toEqual([2, 2]);
      expect(res.diagnostics.filter((d) => d.severity === 'error'), target.id).toEqual([]);
    }
  });

  it('one undo removes all the placements', () => {
    const { store, click, cells } = harness([spawn(10), prop('vault', 'Flooded Vault', 105)]);
    click('vault', '#grid-cell-water-toggle-btn');
    expect(cells()).toHaveLength(2);
    store.undo();
    expect(cells()).toHaveLength(0);
  });

  it('a room added later gets its own block name', () => {
    const { store, click, cells } = harness([spawn(10), prop('vault', 'Vault', 105)]);
    click('vault', '#grid-cell-water-toggle-btn');
    store.addNode(prop('annex', 'Annex', 205));
    click('annex', '#grid-cell-water-toggle-btn');
    expect(new Set(cells().map((c) => c.blockName)).size).toBe(3);
    expect(cells().every((c) => /^NBF\d{5}\.RDB$/.test(c.blockName))).toBe(true);
  });
});

describe('batch edits on imported classic objects', () => {
  const model = (position: number, x: number): ClassicObjectSnapshot['roots'][number]['objects'][number] => ({
    position, index: 0, x, y: 0, z: 400, type: 'Model',
    model: { xRotation: 0, yRotation: 0, zRotation: 0, modelIndex: 0, triggerFlagStartingLock: 0, soundIndex: 0, actionOffset: 0, action: { position: 0, axis: 0, duration: 0, magnitude: 0, nextObjectOffset: -1, flags: 0, previousObjectOffset: -1, nextObjectIndex: -1 } },
  });

  function imported() {
    const h = harness([]);
    const built = buildRoomFromRdbSnapshot({ width: 1, height: 1, modelRefs: [{ modelId: '41000', modelIdNum: 41000, description: 'BED' }], roots: [{ offset: 0, objects: [model(100, 400), model(200, 800)] }] }, 'N0000004.RDB', 4);
    h.store.transact('Import', (doc) => {
      for (const n of [built.roomNode, ...built.children]) doc.nodes[n.id] = n;
      doc.rootOrder.push(built.roomNode.id);
      doc.children[built.roomNode.id] = built.children.map((c) => c.id);
      doc.blockSnapshots = { 'N0000004.RDB': built.snapshot };
    });
    const ids = built.children.map((c) => c.id);
    h.host.selectNodes(ids);
    const pins = () => ids.map((id) => h.store.activeDoc.nodes[id]!.components.find((c) => c.kind === 'classicPin')!);
    return { ...h, ids, pins, section: buildBatchInspectorSection(h.host) };
  }

  it('an offset is exported and remembers where each object was', async () => {
    const { store, ids, pins, section } = imported();
    section.querySelector<HTMLInputElement>('#batch-offset-x')!.value = '3';
    section.querySelector<HTMLButtonElement>('#batch-apply-offset-btn')!.click();
    expect(ids.map((id) => store.activeDoc.nodes[id]!.t[0])).toEqual([13, 23]);
    expect(pins()).toMatchObject([{ mode: 'set', fields: { _origT: [10, -0, 10] } }, { mode: 'set', fields: { _origT: [20, -0, 10] } }]);
    const res = await dfuTarget.compile(store.activeDoc);
    const file = res.files.find((f) => /^WorldData\/AST.*\.RDB\.json$/.test(f.path))!;
    expect(JSON.parse(new TextDecoder().decode(file.bytes)).RdbBlock.ObjectRootList[0].RdbObjects.map((o: { XPos: number }) => o.XPos)).toEqual([520, 920]);
  });
});
