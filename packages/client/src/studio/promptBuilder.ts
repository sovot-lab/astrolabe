import {
  AUTHORING_SCHEMA_VERSION,
  CLASSIC_BLOCK_METRES,
  ClassicBsa,
  createDocumentFromClassicDungeon,
  createTwoRoomCryptFixture,
  degToFileRot,
  type ProjectStore,
  listAllNodes,
  type AuthoringMode,
  type ClassicDungeonPlacementSpec,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import { SpatialWorld, type Arch3dMeshData } from '@astrolabe/spatial';

export interface PromptBuildResult {
  title: string;
  rooms: number;
  authoringMode: AuthoringMode;
  nodeCount: number;
  actions: string[];
  summary: string;
}

const WORD_COUNTS: ReadonlyArray<[RegExp, number]> = [
  [/\b(six)\s*[-]?\s*(room|chamber|hall|wing|part)?\b/i, 6],
  [/\b(five)\s*[-]?\s*(room|chamber|hall|wing|part)?\b/i, 5],
  [/\b(four)\s*[-]?\s*(room|chamber|hall|wing|part)?\b/i, 4],
  [/\b(three)\s*[-]?\s*(room|chamber|hall|wing|part)?\b/i, 3],
  [/\b(two)\s*[-]?\s*(room|chamber|hall|wing|part)?\b/i, 2],
];

function parseRoomCount(prompt: string): number {
  const explicit = prompt.match(/(\d+)\s*[-]?\s*(room|chamber|hall|wing|part)/i);
  if (explicit) {
    return Math.max(2, Math.min(6, Number(explicit[1])));
  }
  const explicitWord = prompt.match(/\b(two|three|four|five|six)\s*[-]?\s*(room|chamber|hall|wing|part)/i);
  if (explicitWord) {
    const wordMap: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };
    return wordMap[explicitWord[1]!.toLowerCase()] ?? 3;
  }
  for (const [re, num] of WORD_COUNTS) {
    if (re.test(prompt)) return num;
  }
  return 3;
}

function parseEnemySpec(prompt: string): { enemyId: number; title: string } {
  if (/lich/i.test(prompt)) return { enemyId: 33, title: 'Arch-Lich Overseer' };
  if (/vampire/i.test(prompt)) return { enemyId: 28, title: 'Crimson Vampire Lord' };
  if (/daedra/i.test(prompt)) return { enemyId: 31, title: 'Daedric Warden' };
  if (/knight|paladin/i.test(prompt)) return { enemyId: 145, title: 'Obsidian Death Knight' };
  if (/dragon|wyrm/i.test(prompt)) return { enemyId: 40, title: 'Crypt Wyrmkeeper' };
  return { enemyId: 15, title: 'Sanctum Warden' };
}

function parseBossHp(prompt: string): number {
  const m = prompt.match(/(\d+)\s*hp/i);
  if (m) return Math.max(50, Math.min(5000, Number(m[1])));
  return 260;
}

function parseTheme(prompt: string): { key: 'crypt' | 'vault' | 'citadel' | 'catacomb'; label: string; wallRec: number } {
  if (/vault|treasury/i.test(prompt)) return { key: 'vault', label: 'Vault', wallRec: 2 };
  if (/citadel|fort|keep|castle/i.test(prompt)) return { key: 'citadel', label: 'Citadel', wallRec: 1 };
  if (/catacomb|tomb|ossuary/i.test(prompt)) return { key: 'catacomb', label: 'Catacomb', wallRec: 3 };
  return { key: 'crypt', label: 'Crypt', wallRec: 4 };
}

function pickClassicPlacements(blocksBsa: ClassicBsa, roomCount: number): {
  placements: ClassicDungeonPlacementSpec[];
  wingCount: number;
} {
  const allNames = blocksBsa.entries.map((e) => e.name.toUpperCase());
  const pickFirst = (prefs: readonly string[], prefix: string, used: Set<string>): string | null => {
    for (const p of prefs) {
      if (blocksBsa.findByName(p) !== undefined) return p;
    }
    return allNames.find((n) => n.startsWith(prefix) && n.endsWith('.RDB') && !used.has(n)) ?? allNames.find((n) => n.startsWith(prefix) && n.endsWith('.RDB')) ?? null;
  };

  const placements: ClassicDungeonPlacementSpec[] = [];
  const usedInterior = new Set<string>();
  const startBlock = pickFirst(['N0000004.RDB', 'N0000001.RDB', 'N0000002.RDB'], 'N', usedInterior);
  if (!startBlock) return { placements: [], wingCount: 0 };

  usedInterior.add(startBlock);
  placements.push({ x: 0, z: 0, blockName: startBlock, isStartingBlock: true });

  const pool = ['N0000078.RDB', 'W0000011.RDB', 'N0000005.RDB', 'N0000006.RDB', 'N0000007.RDB', 'M0000001.RDB'];
  for (let i = 1; i < roomCount; i++) {
    const nextBlock =
      pool.find((n) => !usedInterior.has(n) && blocksBsa.findByName(n) !== undefined) ??
      allNames.find((n) => (n.startsWith('N') || n.startsWith('W') || n.startsWith('M')) && n.endsWith('.RDB') && !usedInterior.has(n)) ??
      startBlock;
    usedInterior.add(nextBlock);
    placements.push({ x: i, z: 0, blockName: nextBlock, isStartingBlock: false });
  }

  const borderCap = (prefs: readonly string[]): string | null => {
    for (const p of prefs) {
      if (blocksBsa.findByName(p) !== undefined) return p;
    }
    return allNames.find((n) => n.startsWith('B') && n.endsWith('.RDB')) ?? null;
  };
  const bWest = borderCap(['B0000013.RDB', 'B0000004.RDB']);
  const bEast = borderCap(['B0000004.RDB', 'B0000007.RDB']);
  const bNorth = borderCap(['B0000006.RDB']);
  const bSouth = borderCap(['B0000007.RDB', 'B0000008.RDB']);
  if (bWest) placements.push({ x: -1, z: 0, blockName: bWest, isStartingBlock: false });
  if (bEast) placements.push({ x: roomCount, z: 0, blockName: bEast, isStartingBlock: false });
  for (let i = 0; i < roomCount; i++) {
    if (bNorth) placements.push({ x: i, z: -1, blockName: bNorth, isStartingBlock: false });
    if (bSouth) placements.push({ x: i, z: 1, blockName: bSouth, isStartingBlock: false });
  }
  return { placements, wingCount: roomCount };
}

function findWingAnchorPos(
  doc: ReturnType<typeof createDocumentFromClassicDungeon>,
  wingId: string,
  cellX: number,
  spatial: SpatialWorld,
): Vec3 {
  const childIds = doc.children[wingId] ?? [];
  const candidates: Vec3[] = [];
  for (const cid of childIds) {
    const n = doc.nodes[cid];
    if (!n) continue;
    if (n.kind === 'spawn' || n.kind === 'flat' || n.kind === 'light') {
      candidates.push(n.t);
    }
  }
  for (const pt of candidates) {
    const floor = spatial.floorsAt(pt[0], pt[2], { maxY: pt[1] + 2.0 })[0];
    if (floor && !spatial.testClearance(pt[0], floor.y, pt[2]).blocked) {
      return [Number(pt[0].toFixed(2)), Number(floor.y.toFixed(2)), Number(pt[2].toFixed(2))];
    }
  }
  if (candidates[0]) return [...candidates[0]];
  const cx = cellX * CLASSIC_BLOCK_METRES + CLASSIC_BLOCK_METRES * 0.5;
  const cz = CLASSIC_BLOCK_METRES * 0.5;
  const centerFloor = spatial.floorsAt(cx, cz)[0];
  return [Number(cx.toFixed(2)), Number((centerFloor?.y ?? 0).toFixed(2)), Number(cz.toFixed(2))];
}

function buildClassicDungeonFromPrompt(
  store: ProjectStore,
  blocksBsa: ClassicBsa,
  opts: {
    prompt: string;
    roomCount: number;
    authoringMode: AuthoringMode;
    theme: { key: string; label: string };
    includePatrols: boolean;
    includeScripts: boolean;
    includeBoss: boolean;
    bossSpec: { enemyId: number; title: string };
    bossHp: number;
    getArch3dMesh?: (modelId: number) => Arch3dMeshData | null;
  },
): PromptBuildResult {
  const { placements, wingCount } = pickClassicPlacements(blocksBsa, opts.roomCount);
  const title = `Classic ${opts.theme.label} (${wingCount} Wings)`;
  const built = createDocumentFromClassicDungeon(
    blocksBsa,
    {
      name: title,
      regionIndex: 17,
      locationIndex: 9900 + wingCount,
      locationType: 0,
      dungeonType: opts.theme.key === 'crypt' ? 3 : 4,
      discovered: true,
    },
    placements,
  );
  built.id = `prompt-classic-${opts.theme.key}-${wingCount}w`;
  built.title = title;
  built.author = 'Astrolabe Agent Prompt';
  built.description = opts.prompt;
  built.assetMode = 'arena2';
  built.authoringMode = opts.authoringMode;

  const wingIds = built.rootOrder.slice(0, wingCount);
  const firstWing = wingIds[0]!;
  const lastWing = wingIds[wingIds.length - 1]!;

  // Preserve only the entry wing vanilla start marker as 'spawn'.
  for (const node of Object.values(built.nodes)) {
    if (node.kind === 'spawn' && node.parentId !== firstWing) {
      node.kind = 'flat';
      node.name = 'Classic 199.10 Wing Marker';
    }
  }

  const spatial = SpatialWorld.fromDocument(built, opts.getArch3dMesh);
  const snapFloor = (x: number, y: number, z: number): Vec3 => {
    const fl = spatial.floorsAt(x, z, { maxY: y + 2.0, includeShell: true })[0];
    return [Number(x.toFixed(2)), Number((fl ? fl.y : y).toFixed(2)), Number(z.toFixed(2))];
  };
  const wingAnchors = wingIds.map((wid, i) => findWingAnchorPos(built, wid, i, spatial));
  const actions: string[] = [`build_classic_dungeon(wings=${wingCount}, blocks=${placements.length}, mode=${opts.authoringMode})`];

  const appendRec = (parentId: string, node: DocNode) => {
    built.nodes[node.id] = node;
    (built.children[parentId] ??= []).push(node.id);
    built.children[node.id] ??= [];
  };

  const a0 = wingAnchors[0]!;
  const aLast = wingAnchors[wingAnchors.length - 1]!;
  const patrolIdx = Math.min(1, wingIds.length - 1);
  const patrolWing = wingIds[patrolIdx]!;
  const aPatrol = wingAnchors[patrolIdx]!;

  const hasSpawn = listAllNodes(built).some((n) => n.kind === 'spawn');
  if (!hasSpawn) {
    appendRec(firstWing, {
      id: 'mp-spawn',
      parentId: firstWing,
      name: 'Entrance Spawn Marker',
      kind: 'spawn',
      t: [a0[0], a0[1], a0[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'mp-start', isStarting: true }],
    });
  }

  const chestId = 'mp-key-chest';
  appendRec(firstWing, {
    id: chestId,
    parentId: firstWing,
    name: 'Sanctum Key Chest',
    kind: 'loot',
    t: snapFloor(a0[0] + 1.4, a0[1], a0[2] + 0.8),
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      { kind: 'loot', containerName: 'Sanctum Key Chest', lootTable: 'key', lockLevel: 0, grantsKeyId: 'sanctum-key' },
    ],
  });

  if (opts.includePatrols) {
    const pathId = 'mp-guard-patrol';
    appendRec(patrolWing, {
      id: pathId,
      parentId: patrolWing,
      name: 'Guard Patrol Route',
      kind: 'waypoint',
      t: [aPatrol[0], aPatrol[1], aPatrol[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'waypointPath',
          points: [
            [aPatrol[0], aPatrol[1], aPatrol[2]],
            [Number((aPatrol[0] + 2.2).toFixed(2)), aPatrol[1], aPatrol[2]],
            [Number((aPatrol[0] + 2.2).toFixed(2)), aPatrol[1], Number((aPatrol[2] + 2.2).toFixed(2))],
            [aPatrol[0], aPatrol[1], Number((aPatrol[2] + 2.2).toFixed(2))],
          ],
          loop: true,
          waitSec: 0.4,
          speed: 2.2,
        },
      ],
    });
    appendRec(patrolWing, {
      id: 'mp-patrol-guard',
      parentId: patrolWing,
      name: 'Patrolling Crypt Sentinel',
      kind: 'encounter',
      t: [aPatrol[0], aPatrol[1], aPatrol[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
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
        },
      ],
    });
    actions.push('create_waypoint_path(Guard Patrol Route, 4 pts)');
  }

  if (opts.includeBoss) {
    appendRec(lastWing, {
      id: 'mp-boss',
      parentId: lastWing,
      name: `${opts.bossSpec.title} (Custom Boss)`,
      kind: 'encounter',
      t: snapFloor(aLast[0] + 1.2, aLast[1], aLast[2]),
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'encounter',
          enemyId: opts.bossSpec.enemyId,
          enemyName: opts.bossSpec.title,
          displayName: opts.bossSpec.title,
          count: 1,
          levelTier: 7,
          hp: opts.bossHp,
          damageMin: 14,
          damageMax: 32,
          speed: 1.9,
          behavior: 'boss',
          dropsKeyId: 'sanctum-seal',
        },
      ],
    });
    actions.push(`add_custom_monster(${opts.bossSpec.title}, hp=${opts.bossHp})`);
  }

  const exitId = 'mp-exit';
  appendRec(lastWing, {
    id: exitId,
    parentId: lastWing,
    name: 'Sanctum Exit Portal',
    kind: 'exit',
    t: snapFloor(aLast[0] + 2.4, aLast[1], aLast[2]),
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'exit', tag: 'mp-exit' }],
  });

  if (opts.includeScripts) {
    appendRec(firstWing, {
      id: 'mp-gate-script',
      parentId: firstWing,
      name: 'Reliquary Key Script',
      kind: 'script',
      t: [a0[0], a0[1], a0[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'scriptRule',
          triggerEvent: 'onInteract',
          sourceNodeId: chestId,
          actions: [
            { type: 'activate', targetNodeId: exitId, value: 'open' },
            { type: 'message', value: 'The sanctum key resonates with the distant exit gate.' },
          ],
        },
      ],
    });
    actions.push('add_script_rule(Reliquary Key Script, onInteract)');
  }

  appendRec(lastWing, {
    id: 'mp-sanctum-trigger',
    parentId: lastWing,
    name: 'Sanctum Altar Trigger',
    kind: 'trigger',
    t: [aLast[0], Number((aLast[1] + 0.1).toFixed(2)), aLast[2]],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [
      {
        kind: 'trigger',
        shape: 'box',
        halfExtents: [2.0, 1.5, 2.0],
        radius: 2.0,
        action: { kind: 'message', duration: 10, magnitude: 20, message: 'The inner sanctum responds to your presence.' },
      },
    ],
  });

  if (opts.authoringMode === 'dungeonAndScenario') {
    appendRec(firstWing, {
      id: 'mp-beat-1',
      parentId: firstWing,
      name: 'Beat 1: Breach the Entry',
      kind: 'scenario',
      t: [a0[0], Number((a0[1] + 0.2).toFixed(2)), a0[2]],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'scenarioBeat',
          beatKind: 'entryMessage',
          order: 1,
          title: 'Breach the Entry Hall',
          text: 'Claim the Sanctum Key and fight toward the Inner Sanctum.',
        },
      ],
    });
    appendRec(lastWing, {
      id: 'mp-beat-2',
      parentId: lastWing,
      name: 'Beat 2: Claim the Sanctum',
      kind: 'scenario',
      t: [aLast[0], Number((aLast[1] + 0.2).toFixed(2)), Number((aLast[2] + 1.4).toFixed(2))],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'scenarioBeat',
          beatKind: 'objective',
          order: 2,
          title: 'Unlock the Sanctum Altar',
          text: 'Present the Sanctum Key at the Altar Trigger.',
          requiredKeyId: 'sanctum-key',
          targetNodeId: 'mp-sanctum-trigger',
        },
      ],
    });
  }

  built.focusNodeId = firstWing;
  store.transact(
    `Prompt build: ${title}`,
    (draft) => {
      draft.schema = built.schema;
      draft.id = built.id;
      draft.title = built.title;
      draft.author = built.author;
      draft.description = built.description;
      draft.assetMode = built.assetMode;
      draft.authoringMode = built.authoringMode;
      draft.focusNodeId = built.focusNodeId;
      draft.stage = built.stage;
      draft.nodes = built.nodes;
      draft.rootOrder = built.rootOrder;
      draft.children = built.children;
      draft.blockSnapshots = built.blockSnapshots;
    },
    { origin: 'agent' },
  );

  const nodeCount = listAllNodes(store.activeDoc).length;
  const summary = `Built '${title}' (${opts.authoringMode}, ${nodeCount} nodes, ${actions.length} steps).`;
  return { title, rooms: wingCount, authoringMode: opts.authoringMode, nodeCount, actions, summary };
}

export function buildDungeonFromPrompt(
  store: ProjectStore,
  rawPrompt: string,
  opts?: { blocksBsa?: ClassicBsa; getArch3dMesh?: (modelId: number) => Arch3dMeshData | null },
): PromptBuildResult {
  const prompt = rawPrompt.trim() || 'Build a 3-room crypt dungeon with patrolling skeletons, lever scripts, and a custom boss.';
  const roomCount = parseRoomCount(prompt);
  const dungeonOnly = /dungeon[\s-]*only|no\s+scenario|without\s+scenario/i.test(prompt);
  const authoringMode: AuthoringMode = dungeonOnly ? 'dungeonOnly' : 'dungeonAndScenario';
  const theme = parseTheme(prompt);
  const includePatrols = !/no\s+patrol|without\s+patrol/i.test(prompt);
  const includeScripts = !/no\s+script|without\s+script/i.test(prompt);
  const includeBoss = !/no\s+boss|without\s+boss/i.test(prompt);
  const bossSpec = parseEnemySpec(prompt);
  const bossHp = parseBossHp(prompt);

  if (opts?.blocksBsa) {
    const classicRes = buildClassicDungeonFromPrompt(store, opts.blocksBsa, {
      prompt,
      roomCount,
      authoringMode,
      theme,
      includePatrols,
      includeScripts,
      includeBoss,
      bossSpec,
      bossHp,
      getArch3dMesh: opts.getArch3dMesh,
    });
    if (classicRes.rooms > 0) return classicRes;
  }

  const title = `Prompt ${theme.label} (${roomCount} Rooms)`;
  const actions: string[] = [];
  const template = createTwoRoomCryptFixture();
  const spacing = 18;
  const cxStart = 14;
  const cz = 12.8;

  store.transact(`Prompt build: ${title}`, (draft) => {
    draft.schema = AUTHORING_SCHEMA_VERSION;
    draft.id = `prompt-${theme.key}-${roomCount}r`;
    draft.title = title;
    draft.author = 'Astrolabe Agent Prompt';
    draft.description = prompt;
    draft.authoringMode = authoringMode;
    draft.stage = { ...template.stage, name: title };
    draft.nodes = {};
    draft.rootOrder = [];
    draft.children = {};

    const addRec = (n: DocNode) => {
      draft.nodes[n.id] = n;
      if (n.parentId === null) {
        draft.rootOrder.push(n.id);
      } else {
        (draft.children[n.parentId] ??= []).push(n.id);
      }
      draft.children[n.id] ??= [];
    };

    const roomIds: string[] = [];
    for (let i = 0; i < roomCount; i++) {
      const cx = cxStart + i * spacing;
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
          castleBlock: theme.key === 'citadel',
        },
      ];
      if (i < roomCount - 1) roomComps.push({ kind: 'doorSocket', edge: 'E', slot: 0 });
      if (i > 0) roomComps.push({ kind: 'doorSocket', edge: 'W', slot: 0 });

      addRec({
        id: rid,
        parentId: null,
        name:
          i === 0
            ? 'Chamber 1: Entry Hall'
            : i === roomCount - 1
              ? `Chamber ${i + 1}: Inner Sanctum`
              : `Chamber ${i + 1}: Guarded Passage`,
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
        components: [
          {
            kind: 'prim',
            shape: 'box',
            size: [18, 0.25, 12],
            hollow: 0,
            textureArchive: 74,
            textureRecord: theme.wallRec,
          },
        ],
      });
      addRec({
        id: `${rid}-wall-n`,
        parentId: rid,
        name: `Room ${i + 1} North Wall`,
        kind: 'prim',
        t: [cx, 0, cz - 5.8],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'prim', shape: 'box', size: [18, 4.4, 0.55], hollow: 0, textureArchive: 74, textureRecord: theme.wallRec },
        ],
      });
      addRec({
        id: `${rid}-wall-s`,
        parentId: rid,
        name: `Room ${i + 1} South Wall`,
        kind: 'prim',
        t: [cx, 0, cz + 5.8],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          { kind: 'prim', shape: 'box', size: [18, 4.4, 0.55], hollow: 0, textureArchive: 74, textureRecord: theme.wallRec },
        ],
      });

      addRec({
        id: `${rid}-light`,
        parentId: rid,
        name: `Room ${i + 1} Torch Brazier`,
        kind: 'light',
        t: [cx, 3.0, cz],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'light', radius: 8.5, color: '#ffa94d', unknown1: 0, unknown2: 0 }],
      });

      if (i < roomCount - 1) {
        const gateId = `mp-gate-${i + 1}`;
        const gateX = cx + spacing * 0.5;
        addRec({
          id: gateId,
          parentId: null,
          name: `Archway Gate ${i + 1}`,
          kind: 'prim',
          t: [gateX, 0, cz],
          r: degToFileRot([0, 90, 0]),
          s: [1, 1, 1],
          components: [
            {
              kind: 'prim',
              shape: 'archway',
              size: [4.2, 4.2, 3.2],
              hollow: 0.25,
              textureArchive: 74,
              textureRecord: 1,
            },
          ],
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
            name: 'Lever Gate Script',
            kind: 'script',
            t: [cx + 4.8, 0.4, cz - 2.6],
            r: [0, 0, 0],
            s: [1, 1, 1],
            components: [
              {
                kind: 'scriptRule',
                triggerEvent: 'onInteract',
                sourceNodeId: leverId,
                actions: [
                  { type: 'activate', targetNodeId: gateId, value: 'open' },
                  { type: 'message', value: 'Counterweights shift and the ancient stone gate rises.' },
                ],
              },
            ],
          });
          actions.push('add_script_rule(Lever Gate Script, onInteract)');
        }
      }
    }

    const firstRoom = roomIds[0]!;
    const lastIdx = roomCount - 1;
    const lastRoom = roomIds[lastIdx]!;
    const lastX = cxStart + lastIdx * spacing;

    addRec({
      id: 'mp-spawn',
      parentId: firstRoom,
      name: 'Entrance Spawn Marker',
      kind: 'spawn',
      t: [cxStart - 3.5, 0, cz],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'spawn', tag: 'mp-start', isStarting: true }],
    });

    addRec({
      id: 'mp-key-chest',
      parentId: firstRoom,
      name: 'Sanctum Key Chest',
      kind: 'loot',
      t: [cxStart + 2.2, 0, cz + 2.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'loot', containerName: 'Sanctum Key Chest', lootTable: 'key', lockLevel: 0, grantsKeyId: 'sanctum-key' },
      ],
    });

    actions.unshift(`build_multipart_dungeon(rooms=${roomCount}, mode=${authoringMode})`);

    if (includePatrols) {
      const patrolRoom = roomIds[Math.min(1, lastIdx)]!;
      const px = cxStart + Math.min(1, lastIdx) * spacing;
      const pathId = 'mp-guard-patrol';
      addRec({
        id: pathId,
        parentId: patrolRoom,
        name: 'Guard Patrol Route',
        kind: 'waypoint',
        t: [px - 3.0, 0, cz - 2.6],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'waypointPath',
            points: [
              [px - 3.0, 0, cz - 2.6],
              [px + 3.0, 0, cz - 2.6],
              [px + 3.0, 0, cz + 2.6],
              [px - 3.0, 0, cz + 2.6],
            ],
            loop: true,
            waitSec: 0.4,
            speed: 2.2,
          },
        ],
      });
      addRec({
        id: 'mp-patrol-guard',
        parentId: patrolRoom,
        name: 'Patrolling Crypt Sentinel',
        kind: 'encounter',
        t: [px - 3.0, 0, cz - 2.6],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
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
          },
        ],
      });
      actions.push('create_waypoint_path(Guard Patrol Route, 4 pts)');
      actions.push('attach_patrol(Crypt Sentinel -> Guard Patrol Route)');
    }

    if (includeBoss) {
      addRec({
        id: 'mp-boss',
        parentId: lastRoom,
        name: `${bossSpec.title} (Custom Boss)`,
        kind: 'encounter',
        t: [lastX + 2.0, 0, cz],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'encounter',
            enemyId: bossSpec.enemyId,
            enemyName: bossSpec.title,
            displayName: bossSpec.title,
            count: 1,
            levelTier: 7,
            hp: bossHp,
            damageMin: 14,
            damageMax: 32,
            speed: 1.9,
            behavior: 'boss',
            dropsKeyId: 'sanctum-seal',
          },
        ],
      });
      actions.push(`add_custom_monster(${bossSpec.title}, hp=${bossHp})`);
    }

    addRec({
      id: 'mp-sanctum-trigger',
      parentId: lastRoom,
      name: 'Sanctum Altar Trigger',
      kind: 'trigger',
      t: [lastX, 0.1, cz],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'trigger',
          shape: 'box',
          halfExtents: [2.0, 1.5, 2.0],
          radius: 2.0,
          action: { kind: 'message', duration: 10, magnitude: 20, message: 'The inner sanctum responds to your presence.' },
        },
      ],
    });

    addRec({
      id: 'mp-exit',
      parentId: lastRoom,
      name: 'Sanctum Return Portal',
      kind: 'exit',
      t: [lastX + 4.5, 0, cz],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'exit', tag: 'mp-exit' }],
    });

    if (!dungeonOnly) {
      addRec({
        id: 'mp-beat-1',
        parentId: firstRoom,
        name: 'Beat 1: Breach the Entry',
        kind: 'scenario',
        t: [cxStart, 0.2, cz],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scenarioBeat',
            beatKind: 'entryMessage',
            order: 1,
            title: 'Breach the Entry Hall',
            text: 'Claim the Sanctum Key and fight toward the Inner Sanctum.',
          },
        ],
      });
      addRec({
        id: 'mp-beat-2',
        parentId: lastRoom,
        name: 'Beat 2: Claim the Sanctum',
        kind: 'scenario',
        t: [lastX, 0.2, cz + 2.2],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [
          {
            kind: 'scenarioBeat',
            beatKind: 'objective',
            order: 2,
            title: 'Unlock the Sanctum Altar',
            text: 'Present the Sanctum Key at the Altar Trigger.',
            requiredKeyId: 'sanctum-key',
            targetNodeId: 'mp-sanctum-trigger',
          },
        ],
      });
    }

    draft.focusNodeId = firstRoom;
  });

  const nodeCount = listAllNodes(store.activeDoc).length;
  const summary = `Built '${title}' (${authoringMode}, ${nodeCount} nodes, ${actions.length} steps).`;
  return { title, rooms: roomCount, authoringMode, nodeCount, actions, summary };
}

export function buildMcpClientConfigJson(wsUrl = 'ws://127.0.0.1:8787'): string {
  return JSON.stringify(
    {
      mcpServers: {
        astrolabe: {
          command: 'node',
          args: ['packages/mcp/dist/cli.js'],
          env: {
            ASTROLABE_LIVE_WS: wsUrl,
          },
        },
      },
    },
    null,
    2,
  );
}
