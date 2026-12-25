import {
  degToFileRot,
  type AstrolabeDocument,
  type AuthoringMode,
  type DocNode,
  type ProjectStore,
} from '@astrolabe/core';
import { validatePlayability } from '@astrolabe/simulation';
import type { AuthoringToolHost } from './authoringToolHost.ts';
import { installDungeon } from './installDungeon.ts';

function transactDungeon(store: ProjectStore, label: string, mutator: (draft: AstrolabeDocument) => void): void {
  const draft = structuredClone(store.activeDoc);
  mutator(draft);
  draft.blockSnapshots = undefined;
  installDungeon(store, label, draft);
}

export const MULTIPART_DUNGEON_TOOL_NAMES = new Set<string>([
  'build_multipart_dungeon',
]);

/** Executes the multi-room dungeon builder MCP tool. */
export async function runMultipartDungeonTool(
  host: AuthoringToolHost,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
      case 'build_multipart_dungeon': {
        const roomsRaw = args.rooms !== undefined ? Number(args.rooms) : 3;
        const roomCount = Math.max(2, Math.min(6, Math.round(Number.isFinite(roomsRaw) ? roomsRaw : 3)));
        const themeRaw = typeof args.theme === 'string' ? args.theme : 'crypt';
        const theme = themeRaw === 'vault' || themeRaw === 'citadel' || themeRaw === 'catacomb' ? themeRaw : 'crypt';
        const mode: AuthoringMode =
          args.authoringMode === 'dungeonOnly'
            ? 'dungeonOnly'
            : args.includeScenario === false
              ? 'dungeonOnly'
              : 'dungeonAndScenario';
        const includePatrols = args.includePatrols !== false;
        const includeCustomBoss = args.includeCustomBoss !== false;
        const includeScripts = args.includeScripts !== false;
        const includeScenario = mode === 'dungeonAndScenario' && args.includeScenario !== false;
        const title =
          typeof args.title === 'string' && args.title.trim()
            ? args.title.trim()
            : `Assembled ${theme[0]!.toUpperCase()}${theme.slice(1)} (${roomCount} Rooms)`;

        const texRecByTheme: Record<string, number> = { crypt: 4, vault: 2, citadel: 1, catacomb: 3 };
        const wallRec = texRecByTheme[theme] ?? 4;
        const spacing = 18;
        const createdIds: string[] = [];

        transactDungeon(host.projectStore, `Build multi-part dungeon: ${title}`, (draft) => {
          draft.title = title;
          draft.authoringMode = mode;
          draft.stage = { ...draft.stage, name: title };
          draft.nodes = {};
          draft.rootOrder = [];
          draft.children = {};

          const addRec = (n: DocNode) => {
            draft.nodes[n.id] = n;
            createdIds.push(n.id);
            if (n.parentId === null) {
              draft.rootOrder.push(n.id);
            } else {
              (draft.children[n.parentId] ??= []).push(n.id);
            }
            draft.children[n.id] ??= [];
          };

          const roomIds: string[] = [];
          for (let i = 0; i < roomCount; i++) {
            const cx = 14 + i * spacing;
            const cz = 12.8;
            const rid = `mp-room-${i + 1}`;
            roomIds.push(rid);
            const roomComps: DocNode['components'] = [
              {
                kind: 'gridCell',
                x: i,
                z: 0,
                isStartingBlock: i === 0,
                // Custom cell names: a stock block name without its classic data is not exported.
                blockName: `NBF${String(i + 1).padStart(5, '0')}.RDB`,
                waterLevel: 0,
                castleBlock: theme === 'citadel',
              },
            ];
            if (i < roomCount - 1) roomComps.push({ kind: 'doorSocket', edge: 'E', slot: 0 });
            if (i > 0) roomComps.push({ kind: 'doorSocket', edge: 'W', slot: 0 });
            addRec({
              id: rid,
              parentId: null,
              name: i === 0 ? 'Chamber 1: Entry Hall' : i === roomCount - 1 ? `Chamber ${i + 1}: Inner Sanctum` : `Chamber ${i + 1}: Guarded Passage`,
              kind: 'room',
              t: [cx, 0, cz],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: roomComps,
            });
            addRec({
              id: `${rid}-shell`,
              parentId: rid,
              name: `Room ${i + 1} Floor Plate`,
              kind: 'prim',
              t: [cx, -0.25, cz],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{
                kind: 'prim',
                shape: 'box',
                size: [18, 0.25, 12],
                hollow: 0,
                textureArchive: 74,
                textureRecord: wallRec,
              }],
            });
            addRec({
              id: `${rid}-wall-n`,
              parentId: rid,
              name: `Room ${i + 1} North Wall`,
              kind: 'prim',
              t: [cx, 0, cz - 5.8],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{ kind: 'prim', shape: 'box', size: [18, 4.4, 0.55], hollow: 0, textureArchive: 74, textureRecord: wallRec }],
            });
            addRec({
              id: `${rid}-wall-s`,
              parentId: rid,
              name: `Room ${i + 1} South Wall`,
              kind: 'prim',
              t: [cx, 0, cz + 5.8],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{ kind: 'prim', shape: 'box', size: [18, 4.4, 0.55], hollow: 0, textureArchive: 74, textureRecord: wallRec }],
            });
            addRec({
              id: `${rid}-light`,
              parentId: rid,
              name: `Room ${i + 1} Brazier Light`,
              kind: 'light',
              t: [cx, 3.0, cz],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{ kind: 'light', radius: 8.5, color: '#ffa94d', unknown1: 0, unknown2: 0 }],
            });

            if (i < roomCount - 1) {
              const gateX = cx + spacing * 0.5;
              const gateId = `mp-gate-${i + 1}`;
              addRec({
                id: gateId,
                parentId: null,
                name: `Archway Gate ${i + 1}`,
                kind: 'prim',
                t: [gateX, 0, cz],
                r: degToFileRot([0, 90, 0]),
                s: [1, 1, 1],
                components: [{
                  kind: 'prim',
                  shape: 'archway',
                  size: [4.2, 4.2, 3.2],
                  hollow: 0.25,
                  textureArchive: 74,
                  textureRecord: 1,
                }],
              });
              const leverId = `mp-lever-${i + 1}`;
              addRec({
                id: leverId,
                parentId: rid,
                name: `Gate Lever ${i + 1}`,
                kind: 'prim',
                t: [cx + 4.8, 0, cz - 2.6],
                r: [0, 0, 0],
                s: [1, 1, 1],
                components: [
                  { kind: 'prim', shape: 'cylinder', size: [0.45, 1.35, 0.45], textureArchive: 75, textureRecord: 1 },
                  {
                    kind: 'actionLink',
                    triggerFlag: 0x02,
                    actionFlag: 0x12,
                    axis: 3,
                    duration: 20,
                    magnitude: 90,
                    lockLevel: 0,
                    targetNodeId: gateId,
                    label: `Open Gate ${i + 1}`,
                  },
                ],
              });
              if (includeScripts && i === 0) {
                addRec({
                  id: 'mp-gate-script',
                  parentId: rid,
                  name: 'Gate Opening Script',
                  kind: 'script',
                  t: [cx + 4.8, 0.4, cz - 2.6],
                  r: [0, 0, 0],
                  s: [1, 1, 1],
                  components: [{
                    kind: 'scriptRule',
                    triggerEvent: 'onInteract',
                    sourceNodeId: leverId,
                    actions: [
                      { type: 'activate', targetNodeId: gateId, value: 'open' },
                      { type: 'message', value: 'Counterweights drop and the stone gate unseals.' },
                    ],
                  }],
                });
              }
            }
          }

          const firstRoom = roomIds[0]!;
          const lastIdx = roomCount - 1;
          const lastRoom = roomIds[lastIdx]!;
          const entryX = 14;
          const lastX = 14 + lastIdx * spacing;

          addRec({
            id: 'mp-spawn',
            parentId: firstRoom,
            name: 'Dungeon Entrance Spawn',
            kind: 'spawn',
            t: [entryX - 3.5, 0, 12.8],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'spawn', tag: 'mp-start', isStarting: true }],
          });
          addRec({
            id: 'mp-key-chest',
            parentId: firstRoom,
            name: 'Sanctum Key Chest',
            kind: 'loot',
            t: [entryX + 2.2, 0, 15.6],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'loot', containerName: 'Sanctum Key Chest', lootTable: 'key', lockLevel: 0, grantsKeyId: 'sanctum-key' }],
          });

          if (includePatrols) {
            const patrolRoom = roomIds[Math.min(1, lastIdx)]!;
            const px = 14 + Math.min(1, lastIdx) * spacing;
            const pathId = 'mp-guard-patrol';
            addRec({
              id: pathId,
              parentId: patrolRoom,
              name: 'Crypt Patrol Route',
              kind: 'waypoint',
              t: [px - 3.0, 0, 10.2],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{
                kind: 'waypointPath',
                points: [
                  [px - 3.0, 0, 10.2],
                  [px + 3.0, 0, 10.2],
                  [px + 3.0, 0, 15.4],
                  [px - 3.0, 0, 15.4],
                ],
                loop: true,
                waitSec: 0.4,
                speed: 2.2,
              }],
            });
            addRec({
              id: 'mp-patrol-guard',
              parentId: patrolRoom,
              name: 'Patrolling Crypt Sentinel',
              kind: 'encounter',
              t: [px - 3.0, 0, 10.2],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{
                kind: 'encounter',
                enemyId: 15,
                enemyName: 'Patrolling Crypt Sentinel',
                displayName: 'Crypt Sentinel',
                count: 1,
                levelTier: 4,
                hp: 110,
                damageMin: 8,
                damageMax: 18,
                speed: 2.2,
                behavior: 'patrol',
                patrolPathId: pathId,
              }],
            });
          }

          if (includeCustomBoss) {
            addRec({
              id: 'mp-boss',
              parentId: lastRoom,
              name: 'Sanctum Overseer (Custom Boss)',
              kind: 'encounter',
              t: [lastX + 2.0, 0, 12.8],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{
                kind: 'encounter',
                enemyId: 33,
                enemyName: 'Sanctum Overseer',
                displayName: 'Arch-Lich Overseer',
                count: 1,
                levelTier: 7,
                hp: 260,
                damageMin: 14,
                damageMax: 32,
                speed: 1.9,
                behavior: 'boss',
                dropsKeyId: 'sanctum-seal',
              }],
            });
          }

          addRec({
            id: 'mp-sanctum-trigger',
            parentId: lastRoom,
            name: 'Sanctum Altar Trigger',
            kind: 'trigger',
            t: [lastX, 0.1, 12.8],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{
              kind: 'trigger',
              shape: 'box',
              halfExtents: [2.0, 1.5, 2.0],
              radius: 2.0,
              action: { kind: 'message', duration: 10, magnitude: 20, message: 'You claim the Sanctum Altar.' },
            }],
          });

          addRec({
            id: 'mp-exit',
            parentId: lastRoom,
            name: 'Sanctum Return Portal',
            kind: 'exit',
            t: [lastX + 4.5, 0, 12.8],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [{ kind: 'exit', tag: 'mp-exit' }],
          });

          if (includeScenario) {
            addRec({
              id: 'mp-beat-1',
              parentId: firstRoom,
              name: 'Beat 1: Enter the Halls',
              kind: 'scenario',
              t: [entryX, 0.2, 12.8],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{
                kind: 'scenarioBeat',
                beatKind: 'entryMessage',
                order: 1,
                title: 'Breach the Outer Chambers',
                text: 'Collect the Sanctum Key and fight through to the Inner Sanctum.',
              }],
            });
            addRec({
              id: 'mp-beat-2',
              parentId: lastRoom,
              name: 'Beat 2: Unseal the Altar',
              kind: 'scenario',
              t: [lastX, 0.2, 15.0],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{
                kind: 'scenarioBeat',
                beatKind: 'objective',
                order: 2,
                title: 'Unlock the Sanctum Altar',
                text: 'Present the Sanctum Key to unlock the Sanctum Altar.',
                requiredKeyId: 'sanctum-key',
                targetNodeId: 'mp-sanctum-trigger',
              }],
            });
          }

          draft.focusNodeId = firstRoom;
        });

        const playability = validatePlayability(host.projectStore.activeDoc);
        return {
          ok: playability.ok,
          title,
          rooms: roomCount,
          authoringMode: mode,
          nodeCount: createdIds.length,
          playability,
        };
      }
    default:
      throw new Error(`Unknown multi-part dungeon tool '${name}'`);
  }
}
