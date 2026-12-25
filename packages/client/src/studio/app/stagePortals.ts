import type { DocNode, PortalLinkComponent, Vec3 } from '@astrolabe/core';

/** A root-level exit that leads to the entry spawn of another stage. */
export function makePortalNode(
  id: string,
  targetName: string,
  targetStageId: string,
  pos: Vec3,
  portalKind: PortalLinkComponent['portalKind'],
  lockKeyId?: string,
): DocNode {
  return {
    id,
    parentId: null,
    name: `Portal to ${targetName}`,
    kind: 'exit',
    t: pos,
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      { kind: 'exit', tag: 'portal' },
      {
        kind: 'portalLink',
        targetStageId,
        targetSpawnTag: 'entry',
        portalKind,
        bidirectional: true,
        ...(lockKeyId ? { lockKeyId } : {}),
      },
    ],
  };
}
