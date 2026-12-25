import {
  createDocumentFromClassicBlock,
  EDGE_DIR,
  EDGE_OPPOSITE,
  type DocNode,
  type EdgeAxis,
} from '@astrolabe/core';
import { estimateNodeHorizontalOffsets } from '@astrolabe/spatial';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import { installDungeon } from './installDungeon.ts';

export const DUNGEON_BUILD_TOOL_NAMES = new Set<string>([
  'place_room_at_socket',
  'open_classic_block',
]);

/** Executes socket room placement and classic block import MCP tools. */
export async function runDungeonBuildTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'place_room_at_socket': {
        const anchorId = String(args.anchorNodeId ?? host.projectStore.activeDoc.rootOrder[0] ?? '');
        const anchor = host.getNode(anchorId);
        const edgeRaw = typeof args.edge === 'string' ? args.edge.toUpperCase() : args.edge === undefined ? 'E' : '';
        if (edgeRaw !== 'N' && edgeRaw !== 'E' && edgeRaw !== 'S' && edgeRaw !== 'W') {
          throw new Error(`Invalid doorway edge '${String(args.edge)}'; expected N, E, S, or W`);
        }
        const edge = edgeRaw as EdgeAxis;
        const size = args.size !== undefined ? host.requireVec3(args.size, 'size', true) : ([10, 4.4, 10] as [number, number, number]);
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Chamber (${edge})`;
        const opp = EDGE_OPPOSITE;
        const childIds = host.projectStore.activeDoc.children[anchor.id] ?? [];
        const childNodes = childIds.map((cid) => host.projectStore.activeDoc.nodes[cid]).filter((n): n is DocNode => Boolean(n));
        const baseT: [number, number, number] =
          childNodes.length > 0
            ? [
                Number((childNodes.reduce((s, n) => s + n.t[0], 0) / childNodes.length).toFixed(2)),
                0,
                Number((childNodes.reduce((s, n) => s + n.t[2], 0) / childNodes.length).toFixed(2)),
              ]
            : anchor.t;
        const axis = EDGE_DIR[edge][0] !== 0 ? 0 : 2;
        const dir = EDGE_DIR[edge][axis];
        // Distance from the anchor center to its far wall on the chosen edge.
        const reach = [anchor, ...childNodes]
          .filter((n) => n.components.some((c) => c.kind === 'prim'))
          .reduce((max, n) => Math.max(max, (n.t[axis] - baseT[axis]!) * dir + dir * estimateNodeHorizontalOffsets(n)[axis + (dir > 0 ? 1 : 0)]!), 0);
        const spacing = Math.max(12, reach + size[axis] / 2);
        const off = EDGE_DIR[edge].map((v) => v * spacing) as [number, number, number];
        const t: [number, number, number] = [
          Number((baseT[0] + off[0]).toFixed(2)),
          baseT[1],
          Number((baseT[2] + off[2]).toFixed(2)),
        ];
        const roomId = `agent-room-${Date.now().toString(36)}-${Object.keys(host.projectStore.activeDoc.nodes).length}`;
        const roomNode: DocNode = {
          id: roomId,
          parentId: null,
          name,
          kind: 'room',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [
            {
              kind: 'prim',
              shape: 'box',
              size,
              hollow: 0.85,
              textureArchive: 119,
              textureRecord: 0,
            },
            { kind: 'doorSocket', edge: opp[edge] ?? 'W', slot: 0 },
          ],
        };
        host.projectStore.addNode(roomNode, { origin: 'agent' });
        return { ok: true, nodeId: roomId, t, edge: opp[edge] ?? 'W' };
      }
      case 'open_classic_block': {
        if (!host.blocksBsa) {
          throw new Error('No BLOCKS.BSA mounted in agent engine');
        }
        const blockName = String(args.blockName ?? 'S0000001.RDB');
        const doc = createDocumentFromClassicBlock(host.blocksBsa, blockName);
        installDungeon(host.projectStore, `Open classic ${blockName}`, doc);
        return { ok: true, id: doc.id, title: doc.title, nodeCount: Object.keys(doc.nodes).length };
      }
    default:
      throw new Error(`Unknown dungeon build tool '${name}'`);
  }
}
