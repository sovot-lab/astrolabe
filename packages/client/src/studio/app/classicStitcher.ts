import type { AstrolabeDocument, DocNode, EdgeAxis, ProjectStore } from '@astrolabe/core';
import {
  applyClassicStitch,
  classicBlockPortalInspector,
  edgeOffset,
  freeStitchPrefix,
  listStitchCandidatesForNode as listStitchCandidates,
  oppositeEdge,
  planClassicStitch,
  resolveAnchorRoom,
  type ClassicStitchCandidate,
} from '@astrolabe/spatial';
import type { AssetSource } from '../assetSource.ts';

export { getNeighborCellCoords } from '@astrolabe/spatial';

/** Stitch candidates for the panel, from the blocks the connected ARENA2 folder provides. */
export function listStitchCandidatesForNode(
  doc: AstrolabeDocument,
  assets: AssetSource,
  anchorNodeId: string,
  edge: EdgeAxis,
): ClassicStitchCandidate[] {
  const bsa = assets.getBlocksBsa();
  const inspect = bsa ? classicBlockPortalInspector(bsa) : undefined;
  return listStitchCandidates(doc, anchorNodeId, edge, assets.listClassicRdbBlockNames(), inspect);
}

/** Stitches a real classic BLOCKS.BSA .RDB block onto the open edge of an anchor cell. */
export function stitchClassicBlockToNode(
  store: ProjectStore,
  assets: AssetSource,
  anchorNodeId: string,
  edge: EdgeAxis,
  preferredBlockName?: string,
): { nodeId: string; blockName: string; isClassic: boolean } | null {
  const doc = store.activeDoc;
  const anchor = resolveAnchorRoom(doc, anchorNodeId);
  if (!anchor) return null;

  const bsa = assets.getBlocksBsa();
  if (bsa) {
    const plan = planClassicStitch(doc, bsa, anchor.id, edge, {
      preferredBlockName,
      availableBlockNames: assets.listClassicRdbBlockNames(),
    });
    if (plan.ok) {
      let rootId = '';
      store.transact(`Stitch ${plan.blockName} (${edge})`, (draft) => {
        rootId = applyClassicStitch(draft, plan).rootId;
      });
      return rootId ? { nodeId: rootId, blockName: plan.blockName, isClassic: true } : null;
    }
    if (plan.error !== 'NO_CLASSIC_CANDIDATE') return null;
  }

  // Fallback chamber prim when ARENA2 is disconnected in standalone fallback mode.
  const { dx, dz } = edgeOffset(edge);
  const id = `${freeStitchPrefix(doc, 'snapped')}chamber`;
  const newNode: DocNode = {
    id,
    parentId: null,
    name: `Snapped Chamber (${anchor.name})`,
    kind: 'room',
    t: [Number((anchor.t[0] + dx * 12).toFixed(2)), anchor.t[1], Number((anchor.t[2] + dz * 12).toFixed(2))],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      { kind: 'prim', shape: 'box', size: [10, 4.4, 10], hollow: 0.85, textureArchive: 119, textureRecord: 0 },
      { kind: 'doorSocket', edge: oppositeEdge(edge), slot: 0 },
    ],
  };
  store.addNode(newNode);
  return { nodeId: id, blockName: newNode.name, isClassic: false };
}
