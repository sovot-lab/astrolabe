import type { Vec3, WaypointPathComponent } from '@astrolabe/core';
import type { AuthoringToolHost } from './authoringToolHost.ts';

export const PATROL_TOOL_NAMES = new Set<string>([
  'create_waypoint_path',
  'attach_patrol',
  'edit_waypoint_point',
]);

/** Executes waypoint path and patrol authoring MCP tools. */
export async function runPatrolTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'create_waypoint_path': {
        if (!Array.isArray(args.points) || args.points.length < 2) {
          throw new Error('create_waypoint_path requires an array of >= 2 [x, y, z] points');
        }
        const points = args.points.map((pt, i) => host.requireVec3(pt, `points[${i}]`));
        const speed = args.speed !== undefined ? Number(args.speed) : 2.2;
        if (!Number.isFinite(speed) || speed <= 0) throw new Error('waypoint speed must be > 0');
        const waitSec = args.waitSec !== undefined ? Number(args.waitSec) : 0.4;
        if (!Number.isFinite(waitSec) || waitSec < 0) throw new Error('waypoint waitSec must be >= 0');
        const loop = args.loop !== undefined ? Boolean(args.loop) : true;
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Patrol Waypoint Path';
        const id = host.nextId('agent-waypoint');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'waypoint',
          t: [...points[0]!],
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ kind: 'waypointPath', points, loop, waitSec, speed }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, pointCount: points.length };
      }
      case 'attach_patrol': {
        const monsterId = String(args.monsterNodeId ?? '');
        const waypointPathId = String(args.waypointPathId ?? '');
        const monster = host.getNode(monsterId);
        const pathNode = host.getNode(waypointPathId);
        if (!monster.components.some((c) => c.kind === 'encounter')) {
          throw new Error(`Node '${monsterId}' is not an encounter`);
        }
        if (!pathNode.components.some((c) => c.kind === 'waypointPath')) {
          throw new Error(`Node '${waypointPathId}' does not have a waypointPath component`);
        }
        const nextComps = monster.components.map((c) =>
          c.kind === 'encounter' ? { ...c, behavior: 'patrol' as const, patrolPathId: waypointPathId } : c,
        );
        host.projectStore.updateNode(monsterId, { components: nextComps }, `Attach patrol ${pathNode.name}`, { origin: 'agent' });
        return { ok: true, monsterNodeId: monsterId, waypointPathId };
      }
      case 'edit_waypoint_point': {
        const nodeId = String(args.nodeId ?? '');
        const node = host.getNode(nodeId);
        const wp = node.components.find((c) => c.kind === 'waypointPath') as WaypointPathComponent | undefined;
        if (!wp) {
          throw new Error(`Node '${nodeId}' does not have a waypointPath component`);
        }
        const op = String(args.op ?? '');
        const requireIndex = (raw: unknown, label: string, maxInclusive: number): number => {
          if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > maxInclusive) {
            throw new Error(`Invalid ${label} '${String(raw)}'; expected integer in [0, ${maxInclusive}]`);
          }
          return raw;
        };
        let nextPoints: Vec3[] = wp.points.map((pt) => [...pt] as Vec3);
        let nextLoop = wp.loop;
        let nextWaitSec = wp.waitSec;
        let nextSpeed = wp.speed;
        switch (op) {
          case 'add': {
            const position = host.requireVec3(args.position, 'position');
            const insertIdx = args.index === undefined
              ? nextPoints.length
              : requireIndex(args.index, 'index', nextPoints.length);
            nextPoints.splice(insertIdx, 0, [...position] as Vec3);
            break;
          }
          case 'move': {
            const index = requireIndex(args.index, 'index', nextPoints.length - 1);
            const position = host.requireVec3(args.position, 'position');
            nextPoints[index] = [...position] as Vec3;
            break;
          }
          case 'remove': {
            if (nextPoints.length <= 2) {
              throw new Error('Cannot remove point: waypointPath requires at least 2 points');
            }
            const index = requireIndex(args.index, 'index', nextPoints.length - 1);
            nextPoints.splice(index, 1);
            break;
          }
          case 'reorder': {
            const index = requireIndex(args.index, 'index', nextPoints.length - 1);
            const toIndex = requireIndex(args.toIndex, 'toIndex', nextPoints.length - 1);
            const [moved] = nextPoints.splice(index, 1);
            nextPoints.splice(toIndex, 0, moved!);
            break;
          }
          case 'settings': {
            if (args.waitSec !== undefined) {
              if (typeof args.waitSec !== 'number' || !Number.isFinite(args.waitSec) || args.waitSec < 0) {
                throw new Error('waypoint waitSec must be a finite number >= 0');
              }
              nextWaitSec = args.waitSec;
            }
            if (args.speed !== undefined) {
              if (typeof args.speed !== 'number' || !Number.isFinite(args.speed) || args.speed <= 0) {
                throw new Error('waypoint speed must be a finite number > 0');
              }
              nextSpeed = args.speed;
            }
            if (args.loop !== undefined) {
              if (typeof args.loop !== 'boolean') {
                throw new Error('waypoint loop must be a boolean');
              }
              nextLoop = args.loop;
            }
            break;
          }
          default:
            throw new Error(`Invalid edit_waypoint_point op '${op}'; expected add, move, remove, reorder, or settings`);
        }
        const nextWp: WaypointPathComponent = {
          ...wp,
          points: nextPoints,
          loop: nextLoop,
          waitSec: nextWaitSec,
          speed: nextSpeed,
        };
        const nextComps = node.components.map((c) => (c.kind === 'waypointPath' ? nextWp : c));
        host.projectStore.updateNode(
          nodeId,
          { components: nextComps },
          `Edit waypoint (${op}) on ${node.name}`,
          { origin: 'agent' },
        );
        return {
          ok: true,
          nodeId,
          op,
          pointCount: nextWp.points.length,
          waypointPath: nextWp,
          revision: host.projectStore.version,
        };
      }
    default:
      throw new Error(`Unknown patrol tool '${name}'`);
  }
}
