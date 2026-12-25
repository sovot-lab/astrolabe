import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ClassicBsa, createDocumentFromClassicBlock, type EdgeAxis } from '@astrolabe/core';
import { applyClassicStitch, extractBlockPortals, planClassicStitch } from '@astrolabe/spatial';

const arena2 = process.env.ASTROLABE_ARENA2 ?? '';
const blocksPath = arena2 ? path.join(arena2, 'BLOCKS.BSA') : '';

describe.skipIf(!blocksPath || !fs.existsSync(blocksPath))('classic stitch doorways', () => {
  const load = () => ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(blocksPath)));

  function stitch(bsa: ClassicBsa, preferredBlockName: string, edge: EdgeAxis) {
    const doc = createDocumentFromClassicBlock(bsa, 'N0000002.RDB');
    const anchorId = doc.rootOrder[0]!;
    const plan = planClassicStitch(doc, bsa, anchorId, edge, { preferredBlockName });
    if (!plan.ok) throw new Error(plan.message);
    const { rootId } = applyClassicStitch(doc, plan, 'st-');
    return { doc, anchorId, rootId, plan, portals: extractBlockPortals(doc, rootId) };
  }

  it('keeps the doorways of a block that has its own', () => {
    const bsa = load();
    const alone = createDocumentFromClassicBlock(bsa, 'M0000000.RDB');
    const own = extractBlockPortals(alone, alone.rootOrder[0]!).map((p) => `${p.edge}${p.slot}`).sort();
    const { portals } = stitch(bsa, 'M0000000.RDB', 'S');
    expect(portals.map((p) => `${p.edge}${p.slot}`).sort()).toEqual(own);
  });

  it('puts the socket of a block without doorways on the shared edge', () => {
    const bsa = load();
    const { doc, anchorId, plan, portals } = stitch(bsa, 'B0000000.RDB', 'S');
    const anchor = extractBlockPortals(doc, anchorId).find((p) => p.edge === 'S');
    const slot = anchor?.slot ?? 0;
    expect(portals).toHaveLength(1);
    expect(portals[0]).toMatchObject({ edge: 'N', slot });
    expect(portals[0]!.worldPos[0]).toBeCloseTo(plan.gridX * 51.2 + (slot === 1 ? 38.4 : 12.8), 3);
    expect(portals[0]!.worldPos[2]).toBeCloseTo(plan.gridZ * 51.2, 3);
    if (anchor) expect(portals[0]!.floorY).toBeCloseTo(anchor.floorY, 3);
  });
});
