import type { AuthoringToolHost } from './authoringToolHost.ts';

export const SCENARIO_TOOL_NAMES = new Set<string>([
  'add_encounter',
  'add_loot',
  'add_scenario_beat',
  'add_custom_monster',
  'add_spawn',
  'add_exit',
]);

/** Executes encounter, loot, objective, monster, and player marker authoring MCP tools. */
export async function runScenarioTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'add_encounter': {
        const enemyId = typeof args.enemyId === 'number' && Number.isFinite(args.enemyId) ? Math.max(0, Math.round(args.enemyId)) : 15;
        const enemyName = typeof args.enemyName === 'string' && args.enemyName.trim() ? args.enemyName.trim() : 'Skeleton Guardian';
        const count = typeof args.count === 'number' ? args.count : 1;
        const levelTier = typeof args.levelTier === 'number' ? args.levelTier : 3;
        if (!Number.isFinite(count) || count < 1 || !Number.isFinite(levelTier) || levelTier < 1) {
          throw new Error('Encounter count and levelTier must be finite integers >= 1');
        }
        const t = args.t !== undefined ? host.requireVec3(args.t, 't') : ([31, 0, 11] as [number, number, number]);
        const parentId = typeof args.parentId === 'string' ? args.parentId : null;
        const id = host.nextId('agent-encounter');
        host.projectStore.addNode({
          id, parentId, name: typeof args.name === 'string' ? args.name : enemyName,
          kind: 'encounter', t, r: [0, 0, 0], s: [1, 1, 1],
          components: [{ kind: 'encounter', enemyId, enemyName, count: Math.round(count), levelTier: Math.round(levelTier) }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id };
      }
      case 'add_loot': {
        const containerName = typeof args.containerName === 'string' && args.containerName.trim() ? args.containerName.trim() : 'Reliquary Chest';
        const lootTable = (typeof args.lootTable === 'string' ? args.lootTable : 'gold') as 'gold' | 'potion' | 'weapon' | 'armor' | 'artifact' | 'key';
        const t = args.t !== undefined ? host.requireVec3(args.t, 't') : ([20, 0, 14] as [number, number, number]);
        const parentId = typeof args.parentId === 'string' ? args.parentId : null;
        const id = host.nextId('agent-loot');
        host.projectStore.addNode({
          id, parentId, name: containerName, kind: 'loot', t, r: [0, 0, 0], s: [1, 1, 1],
          components: [{
            kind: 'loot',
            containerName,
            lootTable,
            lockLevel: typeof args.lockLevel === 'number' && Number.isFinite(args.lockLevel) ? Math.max(0, args.lockLevel) : 0,
            keyId: typeof args.keyId === 'string' ? args.keyId : undefined,
            grantsKeyId: typeof args.grantsKeyId === 'string' ? args.grantsKeyId : undefined,
          }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id };
      }
      case 'add_scenario_beat': {
        const beatKind = (typeof args.beatKind === 'string' ? args.beatKind : 'objective') as 'entryMessage' | 'objective' | 'unlockGate' | 'bossDefeat' | 'exitUnlock';
        const order = typeof args.order === 'number' && Number.isFinite(args.order) ? Math.round(args.order) : 1;
        const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Dungeon Objective';
        const text = typeof args.text === 'string' && args.text.trim() ? args.text.trim() : 'Explore the chamber.';
        const t = args.t !== undefined ? host.requireVec3(args.t, 't') : ([32, 0.2, 13] as [number, number, number]);
        const parentId = typeof args.parentId === 'string' ? args.parentId : null;
        const id = host.nextId('agent-beat');
        host.projectStore.addNode({
          id, parentId, name: title, kind: 'scenario', t, r: [0, 0, 0], s: [1, 1, 1],
          components: [{
            kind: 'scenarioBeat',
            beatKind, order, title, text,
            requiredKeyId: typeof args.requiredKeyId === 'string' ? args.requiredKeyId : undefined,
            targetNodeId: typeof args.targetNodeId === 'string' ? args.targetNodeId : undefined,
          }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id };
      }
      case 'add_custom_monster': {
        const t = host.requireVec3(args.t, 't');
        const enemyId = typeof args.enemyId === 'number' && Number.isFinite(args.enemyId) && args.enemyId >= 0 ? Math.round(args.enemyId) : -1;
        if (enemyId < 0) throw new Error('add_custom_monster requires non-negative numeric enemyId');
        const count = args.count !== undefined ? Number(args.count) : 1;
        const levelTier = args.levelTier !== undefined ? Number(args.levelTier) : 3;
        if (!Number.isFinite(count) || count < 1 || !Number.isFinite(levelTier) || levelTier < 1) {
          throw new Error('add_custom_monster requires positive count and levelTier');
        }
        const behavior = (args.behavior ?? 'guard') as 'guard' | 'patrol' | 'ambush' | 'boss';
        if (behavior !== 'guard' && behavior !== 'patrol' && behavior !== 'ambush' && behavior !== 'boss') {
          throw new Error(`Invalid monster behavior '${String(args.behavior)}'`);
        }
        const hp = args.hp !== undefined ? Number(args.hp) : undefined;
        if (hp !== undefined && (!Number.isFinite(hp) || hp < 1)) throw new Error('hp must be >= 1');
        const damageMin = args.damageMin !== undefined ? Number(args.damageMin) : undefined;
        const damageMax = args.damageMax !== undefined ? Number(args.damageMax) : undefined;
        if (damageMin !== undefined && (!Number.isFinite(damageMin) || damageMin < 0)) throw new Error('damageMin must be >= 0');
        if (damageMax !== undefined && (!Number.isFinite(damageMax) || (damageMin !== undefined && damageMax < damageMin))) {
          throw new Error('damageMax must be >= damageMin');
        }
        const speed = args.speed !== undefined ? Number(args.speed) : undefined;
        if (speed !== undefined && (!Number.isFinite(speed) || speed <= 0)) throw new Error('speed must be > 0');
        const patrolPathId = typeof args.patrolPathId === 'string' && args.patrolPathId.trim() ? args.patrolPathId.trim() : undefined;
        if (patrolPathId) {
          const pNode = host.getNode(patrolPathId);
          if (!pNode.components.some((c) => c.kind === 'waypointPath')) {
            throw new Error(`Node '${patrolPathId}' does not have a waypointPath component`);
          }
        }
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const displayName = typeof args.displayName === 'string' && args.displayName.trim()
          ? args.displayName.trim()
          : typeof args.name === 'string' && args.name.trim()
            ? args.name.trim()
            : `Custom Monster #${enemyId}`;
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : displayName;
        const id = host.nextId('agent-monster');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'encounter',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{
            kind: 'encounter',
            enemyId,
            enemyName: displayName,
            displayName,
            count: Math.round(count),
            levelTier: Math.round(levelTier),
            hp: hp !== undefined ? Math.round(hp) : undefined,
            damageMin: damageMin !== undefined ? Math.round(damageMin) : undefined,
            damageMax: damageMax !== undefined ? Math.round(damageMax) : undefined,
            speed,
            behavior,
            dropsKeyId: typeof args.dropsKeyId === 'string' && args.dropsKeyId.trim() ? args.dropsKeyId.trim() : undefined,
            patrolPathId,
          }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, displayName };
      }
      case 'add_spawn': {
        const t = host.requireVec3(args.t, 't');
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Player Start';
        const id = host.nextId('agent-spawn');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'spawn',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ kind: 'spawn', tag: 'start', isStarting: true }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, t, revision: host.projectStore.version };
      }
      case 'add_exit': {
        const t = host.requireVec3(args.t, 't');
        const parentId = typeof args.parentId === 'string' && args.parentId ? host.getNode(args.parentId).id : null;
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : 'Dungeon Exit';
        const id = host.nextId('agent-exit');
        host.projectStore.addNode({
          id,
          parentId,
          name,
          kind: 'exit',
          t,
          r: [0, 0, 0],
          s: [1, 1, 1],
          components: [{ kind: 'exit', tag: 'exit' }],
        }, { origin: 'agent' });
        return { ok: true, nodeId: id, t, revision: host.projectStore.version };
      }
    default:
      throw new Error(`Unknown scenario tool '${name}'`);
  }
}
