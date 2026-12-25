import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa, createDocumentFromClassicBlock, createTwoRoomCryptFixture, type AstrolabeDocument, type DocNode, type EdgeAxis } from '@astrolabe/core';
import {
  classicBlockPortalInspector,
  extractBlockPortals,
  planClassicStitch,
  validateSpatialConnectivity,
} from '@astrolabe/spatial';
import { validatePlayability } from '@astrolabe/simulation';

/** A column of 51.2 m rooms with north and south doorways at their shared edges. */
function column(cells: number[]): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  doc.nodes = {};
  doc.children = {};
  doc.rootOrder = [];
  const add = (n: DocNode): void => {
    doc.nodes[n.id] = n;
    doc.children[n.id] ??= [];
    if (n.parentId) doc.children[n.parentId]!.push(n.id);
    else doc.rootOrder.push(n.id);
  };
  const node = (id: string, parentId: string | null, kind: DocNode['kind'], z: number, components: DocNode['components']): DocNode =>
    ({ id, parentId, name: id, kind, t: [25.6, 0, z], r: [0, 0, 0], s: [1, 1, 1], components });
  cells.forEach((cell, i) => {
    const id = `room-${i}`;
    add(node(id, null, 'room', cell * 51.2 + 25.6, [{ kind: 'gridCell', x: 0, z: cell, isStartingBlock: i === 0, blockName: 'N0000001.RDB', waterLevel: 10000, castleBlock: false }]));
    if (i > 0) add(node(`${id}-n`, id, 'pin', cell * 51.2, [{ kind: 'doorSocket', edge: 'N', slot: 0 }]));
    if (i < cells.length - 1) add(node(`${id}-s`, id, 'pin', (cell + 1) * 51.2, [{ kind: 'doorSocket', edge: 'S', slot: 0 }]));
  });
  add(node('start', 'room-0', 'spawn', cells[0]! * 51.2 + 20, [{ kind: 'spawn', tag: 'start', isStarting: true }]));
  add(node('out', `room-${cells.length - 1}`, 'exit', cells.at(-1)! * 51.2 + 30, [{ kind: 'exit', tag: 'out' }]));
  return doc;
}

describe('doorway adjacency', () => {
  it('pairs only neighboring rooms and raises no warning for distant ones', () => {
    const doc = column([0, 1, 2, 3]);
    const report = validateSpatialConnectivity(doc);
    expect(report.pairs).toHaveLength(3);
    expect(report.openPortals).toHaveLength(0);
    expect(report.warnings).toEqual([]);
    const play = validatePlayability(doc);
    expect(play.reachableExit).toBe(true);
    expect(play.unalignedSockets).toEqual([]);
  });

  it('does not connect rooms across an empty cell', () => {
    const doc = column([0, 2]);
    const report = validateSpatialConnectivity(doc);
    expect(report.pairs).toEqual([]);
    expect(report.openPortals).toHaveLength(2);
    const play = validatePlayability(doc);
    expect(play.reachableExit).toBe(false);
    expect(play.unalignedSockets).toHaveLength(2);
  });
});

describe('portal keys in the playability check', () => {
  it('reports a portal key that nothing grants', () => {
    const doc = column([0, 1]);
    doc.nodes['out']!.components.push({ kind: 'portalLink', targetStageId: 'elsewhere', targetSpawnTag: 'entry', portalKind: 'dungeon_door', lockKeyId: 'nobody-has-this' });
    expect(validatePlayability(doc).issues).toContain("Required key 'nobody-has-this' on 'out' cannot be legally obtained.");
    expect(validatePlayability(doc, { externalKeyIds: new Set(['nobody-has-this']) }).issues.join()).not.toMatch(/nobody-has-this/);
  });
});

const arena2 = process.env.ASTROLABE_ARENA2 ?? '';
const blocksPath = arena2 ? path.join(arena2, 'BLOCKS.BSA') : '';

describe.skipIf(!blocksPath || !fs.existsSync(blocksPath))('classic doorway stitching', () => {
  it('picks a block with a doorway facing the anchor doorway', () => {
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));
    const inspect = classicBlockPortalInspector(bsa);
    const opposite: Record<EdgeAxis, EdgeAxis> = { N: 'S', S: 'N', E: 'W', W: 'E' };
    let matched = 0;
    for (const name of ['N0000002.RDB', 'N0000004.RDB', 'W0000000.RDB', 'S0000004.RDB']) {
      const doc = createDocumentFromClassicBlock(bsa, name);
      for (const portal of extractBlockPortals(doc, doc.rootOrder[0]!)) {
        const plan = planClassicStitch(doc, bsa, doc.rootOrder[0]!, portal.edge);
        if (!plan.ok) continue;
        expect(inspect(plan.blockName).map((p) => p.edge), `${name} ${portal.edge}`).toContain(opposite[portal.edge]);
        matched++;
      }
    }
    expect(matched).toBeGreaterThan(0);
  });
});
