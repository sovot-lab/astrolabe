import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type AstrolabeDocument, type DocNode } from '@astrolabe/core';
import { buildInsertNodesFromWorldDataJson, createDocumentFromWorldDataJson } from '@astrolabe/spatial';

const rmbJson = (name: string) => ({
  Name: name,
  RmbBlock: { FldHeader: {}, SubRecords: [], Misc3dObjectRecords: [], MiscFlatObjectRecords: [] },
});

const rmbRef = (n: DocNode) => n.components.find((c) => c.kind === 'rmbBlockRef') as { gridX: number; gridZ: number } | undefined;

function insertRmb(doc: AstrolabeDocument, opts?: { gridX?: number; gridZ?: number }): DocNode {
  const ins = buildInsertNodesFromWorldDataJson(rmbJson('MYTOWN01.RMB'), 'MYTOWN01.RMB.json', doc, opts);
  doc.nodes[ins.rootNode.id] = ins.rootNode;
  doc.rootOrder.push(ins.rootNode.id);
  return ins.rootNode;
}

describe('RMB JSON insert cell', () => {
  it('uses the requested grid cell', () => {
    const doc = createDocumentFromWorldDataJson(rmbJson('MYTOWN01.RMB'), 'MYTOWN01.RMB.json').doc;
    const root = insertRmb(doc, { gridX: 2, gridZ: 1 });
    expect(root.t).toEqual([204.8, 0, 102.4]);
    expect(rmbRef(root)).toMatchObject({ gridX: 2, gridZ: 1 });
  });

  it('takes the next free cell when none is requested', () => {
    const doc = createDocumentFromWorldDataJson(rmbJson('MYTOWN01.RMB'), 'MYTOWN01.RMB.json').doc;
    const second = insertRmb(doc);
    const third = insertRmb(doc);
    expect([rmbRef(second), rmbRef(third)]).toMatchObject([{ gridX: 1, gridZ: 0 }, { gridX: 2, gridZ: 0 }]);
    expect(second.t).toEqual([102.4, 0, 0]);
  });

  it('does not take a cell covered by a dungeon block', () => {
    const doc = createTwoRoomCryptFixture();
    doc.nodes = {
      a: {
        id: 'a', parentId: null, name: 'A', kind: 'block', t: [51.2, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'gridCell', x: 1, z: 0, isStartingBlock: true, blockName: 'N0000001.RDB' }],
      },
    };
    doc.rootOrder = ['a'];
    expect(rmbRef(insertRmb(doc))).toMatchObject({ gridX: 1, gridZ: 0 });
  });
});
