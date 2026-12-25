import { degToFileRot, listAllNodes } from '@astrolabe/core';
import {
  evaluateSnapPlacement,
  getModularPieceByModelId,
  listOpenArchSockets,
  pickSealCapPiece,
  rotatePointY,
  type ModularKitId,
} from '@astrolabe/spatial';
import type { AuthoringToolHost } from './authoringToolHost.ts';

export const ARCH_SNAP_TOOL_NAMES = new Set<string>([
  'add_arch_model',
  'list_open_sockets',
  'snap_arch_piece',
  'seal_open_ends',
]);

/** Executes modular arch placement, snapping, and sealing MCP tools. */
export async function runArchSnapTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'add_arch_model': {
        const modelId = Number(args.modelId);
        if (!Number.isInteger(modelId) || modelId <= 0) {
          throw new Error(`add_arch_model requires positive integer modelId, got '${String(args.modelId)}'`);
        }
        const t = host.requireVec3(args.t, 't');
        const rDeg = args.rDeg !== undefined ? host.requireVec3(args.rDeg, 'rDeg') : ([0, 0, 0] as [number, number, number]);
        const s = args.s !== undefined ? host.requireVec3(args.s, 's', true) : ([1, 1, 1] as [number, number, number]);
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const description = typeof args.description === 'string' && args.description.trim() ? args.description.trim() : 'ARCH';
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `ARCH3D #${modelId}`;
        const id = host.nextId('arch-piece');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'mesh',
          t,
          r: degToFileRot(rDeg),
          s,
          components: [{ kind: 'archRef', modelId, description }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, modelId, t, rDeg, revision: host.projectStore.version };
      }
      case 'list_open_sockets': {
        const kit = typeof args.kit === 'string' ? args.kit : 'all';
        const all = listOpenArchSockets(host.projectStore.activeDoc);
        const filtered = kit && kit !== 'all' ? all.filter((s) => s.kit === (kit as ModularKitId)) : all;
        return { ok: true, count: filtered.length, openSockets: filtered };
      }
      case 'snap_arch_piece': {
        const modelId = Number(args.modelId);
        const piece = getModularPieceByModelId(modelId);
        if (!piece) {
          throw new Error(`Unknown modular ARCH3D modelId '${String(args.modelId)}'`);
        }
        const doc = host.projectStore.activeDoc;
        const autoLight = Boolean(args.autoLight);
        const allowOverlap = Boolean(args.allowOverlap);
        const attachSocketIndex =
          typeof args.attachSocketIndex === 'number' && Number.isFinite(args.attachSocketIndex)
            ? Math.round(args.attachSocketIndex)
            : 0;

        const hasStarterArch = listAllNodes(doc).some(
          (n) => n.kind === 'room' || n.components.some((c) => c.kind === 'archRef'),
        );
        if (!hasStarterArch && !args.targetSocketId) {
          const starterT: [number, number, number] =
            host.projectStore.currentStage.kind === 'dungeon' ? [16.0, 0, 12.8] : [0, 0, 0];
          const starterR: [number, number, number] = [0, 0, 0];
          const id = host.nextId('arch-piece');
          const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : piece.label;
          let lightNodeId: string | null = null;
          host.projectStore.transact(`Place ${name}`, (draft) => {
            draft.nodes[id] = {
              id,
              parentId: null,
              name,
              kind: 'mesh',
              t: starterT,
              r: starterR,
              s: [1, 1, 1],
              components: [{ kind: 'archRef', modelId: piece.modelId, description: piece.description }],
            };
            draft.rootOrder.push(id);
            draft.children[id] = [];
            if (autoLight && !piece.isOverlay) {
              lightNodeId = host.nextId('agent-light');
              const lp: [number, number, number] = [
                Number((starterT[0] + piece.lightOffset[0]).toFixed(3)),
                Number((starterT[1] + piece.lightOffset[1]).toFixed(3)),
                Number((starterT[2] + piece.lightOffset[2]).toFixed(3)),
              ];
              draft.nodes[lightNodeId] = {
                id: lightNodeId,
                parentId: id,
                name: `${name} Light`,
                kind: 'light',
                t: lp,
                r: [0, 0, 0],
                s: [1, 1, 1],
                components: [{ kind: 'light', radius: 10.5, color: '#ffa84c', unknown1: 0, unknown2: 0 }],
              };
              draft.children[id]!.push(lightNodeId);
              draft.children[lightNodeId] = [];
            }
          }, { origin: 'agent' });
          const openAfter = listOpenArchSockets(host.projectStore.activeDoc);
          const nextSock = openAfter.find((s) => s.nodeId === id) ?? openAfter[0] ?? null;
          return {
            ok: true,
            nodeId: id,
            modelId: piece.modelId,
            t: starterT,
            rDeg: [0, 0, 0],
            nextSocketId: nextSock?.socketId ?? null,
            openSocketCount: openAfter.length,
            openSockets: openAfter,
            lightNodeId,
            revision: host.projectStore.version,
          };
        }

        const open = listOpenArchSockets(doc);
        const targetSocket =
          typeof args.targetSocketId === 'string' && args.targetSocketId.trim()
            ? open.find((s) => s.socketId === args.targetSocketId)
            : open[open.length - 1];
        if (!targetSocket) {
          return {
            ok: false,
            error: 'NO_OPEN_SOCKET',
            message: typeof args.targetSocketId === 'string'
              ? `Open socket '${args.targetSocketId}' not found.`
              : 'No unpaired open doorway socket exists to snap onto.',
          };
        }

        const check = evaluateSnapPlacement(doc, piece, targetSocket, attachSocketIndex);
        if (check.collides && !allowOverlap) {
          return {
            ok: false,
            error: 'SNAP_COLLISION',
            message: `${piece.label} overlaps existing geometry (${check.collidingNodeIds.join(', ')}).`,
            collidingNodeIds: check.collidingNodeIds,
            t: check.transform.t,
            rDeg: check.transform.rDeg,
          };
        }

        const explicitParent =
          typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const parentId = explicitParent ?? doc.rootOrder[0] ?? null;
        const id = host.nextId('arch-piece');
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : piece.label;
        let lightNodeId: string | null = null;

        host.projectStore.transact(`Snap ${name}`, (draft) => {
          draft.nodes[id] = {
            id,
            parentId,
            name,
            kind: 'mesh',
            t: check.transform.t,
            r: degToFileRot(check.transform.rDeg),
            s: [1, 1, 1],
            components: [{ kind: 'archRef', modelId: piece.modelId, description: piece.description }],
          };
          if (parentId === null) {
            draft.rootOrder.push(id);
          } else {
            (draft.children[parentId] ??= []).push(id);
          }
          draft.children[id] = [];

          if (autoLight && !piece.isOverlay) {
            lightNodeId = host.nextId('agent-light');
            const off = rotatePointY(piece.lightOffset, check.transform.yawDeg);
            const lp: [number, number, number] = [
              Number((check.transform.t[0] + off[0]).toFixed(3)),
              Number((check.transform.t[1] + off[1]).toFixed(3)),
              Number((check.transform.t[2] + off[2]).toFixed(3)),
            ];
            draft.nodes[lightNodeId] = {
              id: lightNodeId,
              parentId: id,
              name: `${name} Light`,
              kind: 'light',
              t: lp,
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{ kind: 'light', radius: 10.5, color: '#ffa84c', unknown1: 0, unknown2: 0 }],
            };
            draft.children[id]!.push(lightNodeId);
            draft.children[lightNodeId] = [];
          }
        }, { origin: 'agent' });

        const openAfter = listOpenArchSockets(host.projectStore.activeDoc);
        const nextSock = openAfter.find((s) => s.nodeId === id) ?? openAfter[openAfter.length - 1] ?? null;
        return {
          ok: true,
          nodeId: id,
          modelId: piece.modelId,
          t: check.transform.t,
          rDeg: check.transform.rDeg,
          nextSocketId: nextSock?.socketId ?? null,
          openSocketCount: openAfter.length,
          openSockets: openAfter,
          lightNodeId,
          revision: host.projectStore.version,
        };
      }
      case 'seal_open_ends': {
        const allowOverlap = Boolean(args.allowOverlap);
        const explicitParent =
          typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const parentId = explicitParent ?? host.projectStore.activeDoc.rootOrder[0] ?? null;
        const open = listOpenArchSockets(host.projectStore.activeDoc);
        const nodeIds: string[] = [];
        let skippedCount = 0;

        if (open.length > 0) {
          host.projectStore.transact('Seal open doorway ends', (draft) => {
            for (const target of open) {
              const capPiece = pickSealCapPiece(target.kit);
              const check = capPiece ? evaluateSnapPlacement(draft, capPiece, target, 0) : null;
              if (!capPiece || !check || (check.collides && !allowOverlap)) {
                skippedCount++;
                continue;
              }
              const cid = host.nextIdIn(draft.nodes, 'arch-cap');
              draft.nodes[cid] = {
                id: cid,
                parentId,
                name: `${capPiece.label} (Seal)`,
                kind: 'mesh',
                t: check.transform.t,
                r: degToFileRot(check.transform.rDeg),
                s: [1, 1, 1],
                components: [{ kind: 'archRef', modelId: capPiece.modelId, description: capPiece.description }],
              };
              if (parentId === null) {
                draft.rootOrder.push(cid);
              } else {
                (draft.children[parentId] ??= []).push(cid);
              }
              draft.children[cid] = [];
              nodeIds.push(cid);
            }
          }, { origin: 'agent' });
        }

        return {
          ok: true,
          sealedCount: nodeIds.length,
          skippedCount,
          nodeIds,
          remainingSockets: listOpenArchSockets(host.projectStore.activeDoc).length,
          revision: host.projectStore.version,
        };
      }
    default:
      throw new Error(`Unknown arch snap tool '${name}'`);
  }
}
