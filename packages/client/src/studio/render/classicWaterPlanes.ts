import {
  CLASSIC_BLOCK_METRES,
  listAllNodes,
  METRES_PER_UNIT,
  type AstrolabeDocument,
  type StageLiquidPlane,
} from '@astrolabe/core';
import { parentBlockOf } from '@astrolabe/spatial';

/** A liquid plane to draw; classic water also names its root block for Solo Block and border hiding. */
export type RenderLiquidPlane = StageLiquidPlane & { blockId?: string };

/** Converts classic RDB waterLevel (10000 = dry, negative = height below origin) into world Y metres. */
export function classicWaterLevelToMetres(waterLevel: number): number | null {
  if (!Number.isFinite(waterLevel) || waterLevel === 10000) return null;
  return -waterLevel * METRES_PER_UNIT;
}

/** Collects one translucent 51.2 m x 51.2 m water plane per visible flooded classic gridCell block. */
export function collectClassicWaterPlanes(doc: AstrolabeDocument): RenderLiquidPlane[] {
  const out: RenderLiquidPlane[] = [];
  for (const node of listAllNodes(doc)) {
    if (node.visible === false) continue;
    const gc = node.components.find((c) => c.kind === 'gridCell');
    if (gc?.kind !== 'gridCell' || gc.waterLevel === undefined) continue;
    const waterY = classicWaterLevelToMetres(gc.waterLevel);
    if (waterY === null) continue;
    const half = CLASSIC_BLOCK_METRES * 0.5;
    out.push({
      key: `rdb-water-${node.id}`,
      blockId: parentBlockOf(doc, node),
      kind: 'water',
      t: [gc.x * CLASSIC_BLOCK_METRES + half, waterY, gc.z * CLASSIC_BLOCK_METRES + half],
      size: [CLASSIC_BLOCK_METRES, CLASSIC_BLOCK_METRES],
      depth: 12,
      swimmable: true,
      color: [0.16, 0.56, 0.86, 0.52],
    });
  }
  return out;
}

/** Merges explicit stage liquids with flooded classic RDB water planes for rendering and Walk Mode swimming. */
export function mergeStageAndClassicLiquids(
  doc: AstrolabeDocument,
  stageLiquids: readonly StageLiquidPlane[],
): RenderLiquidPlane[] {
  const classic = collectClassicWaterPlanes(doc);
  if (classic.length === 0) return stageLiquids as StageLiquidPlane[];
  return [...stageLiquids, ...classic];
}
