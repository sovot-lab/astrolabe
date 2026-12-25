import fs from 'node:fs';
import path from 'node:path';
import {
  createBlankDungeonDocument,
  packAstrolabeProjectV4,
  ProjectStore,
  validateProjectV4,
} from '../packages/core/src/index.ts';
import { validatePlayability } from '../packages/simulation/src/index.ts';
import { bunnyfallTarget, dfuTarget } from '../packages/targets/src/index.ts';

const OUT_DIR = path.resolve(process.cwd(), 'exports', 'live-runtime-smoke');
const OUT_ARCHIVE = path.join(OUT_DIR, 'runtime-smoke.astrolabe');

function makeNode(id, parentId, name, kind, t, components, extra = {}) {
  return { id, parentId, name, kind, t, r: [0, 0, 0], s: [1, 1, 1], components, ...extra };
}

function addToDoc(doc, node) {
  doc.nodes[node.id] = node;
  doc.children[node.id] ??= [];
  if (node.parentId) {
    doc.children[node.parentId] ??= [];
    doc.children[node.parentId].push(node.id);
  } else {
    doc.rootOrder.push(node.id);
  }
}

function jsonOf(files, matcher) {
  const decoder = new TextDecoder();
  return files
    .filter((f) => matcher(f.path))
    .map((f) => JSON.parse(decoder.decode(f.bytes)));
}

function rdbObjects(files) {
  const blocks = jsonOf(files, (p) => /\.RDB\.json$/i.test(p));
  return blocks.flatMap((b) => (b.RdbBlock?.ObjectRootList ?? []).flatMap((r) => r.RdbObjects ?? []));
}

async function main() {
  const doc = createBlankDungeonDocument({
    id: 'live-runtime-smoke',
    title: 'Vault of the Cross-Block Lever',
    author: 'Astrolabe',
    description: 'Compact two-block dungeon for Daggerfall Unity and Bunnyfall runtime smoke checks.',
  });
  doc.authoringMode = 'dungeonAndScenario';
  doc.stage.name = 'Vault of the Cross-Block Lever';
  doc.stage.regionName = 'Daggerfall';
  doc.stage.locationId = 60290;
  doc.nodes = {};
  doc.children = {};
  doc.rootOrder = [];

  addToDoc(doc, makeNode('room-start', null, 'Entry Block', 'room', [25.6, 0, 25.6], [
    { kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB', waterLevel: 10000, castleBlock: false },
  ]));
  addToDoc(doc, makeNode('room-start-s', 'room-start', 'Start South Door', 'pin', [25.6, 0, 51.2], [
    { kind: 'doorSocket', edge: 'S', slot: 0 },
  ]));
  addToDoc(doc, makeNode('room-start-floor', 'room-start', 'Entry Floor', 'prim', [25.6, -0.25, 25.6], [
    { kind: 'prim', shape: 'box', size: [20, 0.5, 51.2], textureArchive: 119, textureRecord: 0, surface: 'floor' },
  ]));
  addToDoc(doc, makeNode('start-marker', 'room-start', 'Player Start', 'spawn', [25.6, 0, 12], [
    { kind: 'spawn', tag: 'start', isStarting: true },
  ]));
  addToDoc(doc, makeNode('exit-marker', 'room-start', 'Dungeon Exit', 'exit', [25.6, 0, 6], [
    { kind: 'exit', tag: 'out' },
  ]));
  addToDoc(doc, makeNode('start-light', 'room-start', 'Entry Brazier', 'light', [25.6, 2.4, 16], [
    { kind: 'light', radius: 10, color: '#ffc470', unknown1: 0, unknown2: 0 },
  ]));
  addToDoc(doc, makeNode('entry-sound', 'room-start', 'Entry Rumble', 'sound', [25.6, 1.5, 20], [
    { kind: 'ambientSound', soundIndex: 4, soundName: 'Crypt Rumble', radius: 18, volume: 0.65, loop: true },
  ]));
  addToDoc(doc, makeNode('entry-beat', 'room-start', 'Entry Beat', 'scenario', [25.6, 1.0, 14], [
    { kind: 'scenarioBeat', beatKind: 'entryMessage', order: 1, title: 'Enter the Vault', text: 'Pull the iron lever to open the vault gate in the next chamber.' },
  ]));
  addToDoc(doc, makeNode('cross-lever', 'room-start', 'Vault Lever', 'mesh', [22, 1.2, 34], [
    { kind: 'archRef', modelId: 61027, description: 'LEV' },
    { kind: 'actionLink', triggerFlag: 6, actionFlag: 1, axis: 2, duration: 20, magnitude: 64, targetNodeId: 'vault-gate', label: 'Open Vault Gate' },
  ]));
  addToDoc(doc, makeNode('entry-rule', 'room-start', 'Entry Rule', 'script', [25.6, 1.2, 15], [
    {
      kind: 'scriptRule',
      triggerEvent: 'onEnter',
      actions: [
        { type: 'message', value: 'The cross-block lever controls the gate ahead.' },
        { type: 'completeBeat', targetNodeId: 'entry-beat' },
      ],
    },
  ]));

  addToDoc(doc, makeNode('room-vault', null, 'Vault Block', 'room', [25.6, 0, 76.8], [
    { kind: 'gridCell', x: 0, z: 1, isStartingBlock: false, blockName: 'NBF00002.RDB', waterLevel: -16, castleBlock: false },
  ]));
  addToDoc(doc, makeNode('room-vault-n', 'room-vault', 'Vault North Door', 'pin', [25.6, 0, 51.2], [
    { kind: 'doorSocket', edge: 'N', slot: 0 },
  ]));
  addToDoc(doc, makeNode('room-vault-floor', 'room-vault', 'Vault Floor', 'prim', [25.6, -0.25, 76.8], [
    { kind: 'prim', shape: 'box', size: [20, 0.5, 51.2], textureArchive: 119, textureRecord: 2, surface: 'floor' },
  ]));
  addToDoc(doc, makeNode('vault-light', 'room-vault', 'Vault Torch', 'light', [25.6, 2.4, 72], [
    { kind: 'light', radius: 11, color: '#ffa84c', unknown1: 0, unknown2: 0 },
  ]));
  addToDoc(doc, makeNode('vault-gate', 'room-vault', 'Vault Gate', 'mesh', [25.6, 0, 62], [
    { kind: 'archRef', modelId: 41100, description: 'WAL' },
  ]));
  addToDoc(doc, makeNode('guard-route', 'room-vault', 'Guard Patrol Route', 'waypoint', [25.6, 0, 76], [
    {
      kind: 'waypointPath',
      loop: true,
      waitSec: 1.5,
      speed: 2.2,
      points: [
        [20, 0, 70],
        [31, 0, 70],
        [31, 0, 82],
        [20, 0, 82],
      ],
    },
  ]));
  addToDoc(doc, makeNode('vault-guard', 'room-vault', 'Vault Warden', 'encounter', [25.6, 0, 76], [
    {
      kind: 'encounter',
      enemyId: 4,
      enemyName: 'Skeleton',
      displayName: 'Vault Warden',
      count: 1,
      levelTier: 2,
      hp: 45,
      damageMin: 4,
      damageMax: 9,
      speed: 2.6,
      behavior: 'patrol',
      dropsKeyId: 'vault-key',
      patrolPathId: 'guard-route',
    },
  ]));
  addToDoc(doc, makeNode('warden-beat', 'room-vault', 'Defeat Warden', 'scenario', [25.6, 1.0, 78], [
    { kind: 'scenarioBeat', beatKind: 'objective', order: 2, title: 'Defeat the Warden', text: 'Slay the Vault Warden patrolling the inner chamber.', targetNodeId: 'vault-guard' },
  ]));
  addToDoc(doc, makeNode('warden-rule', 'room-vault', 'Warden Kill Rule', 'script', [25.6, 1.2, 77], [
    {
      kind: 'scriptRule',
      triggerEvent: 'onKill',
      sourceNodeId: 'vault-guard',
      actions: [
        { type: 'grantKey', value: 'vault-key' },
        { type: 'completeBeat', targetNodeId: 'warden-beat' },
        { type: 'message', value: 'The Vault Warden falls and yields the vault key.' },
      ],
    },
  ]));
  addToDoc(doc, makeNode('key-chest', 'room-vault', 'Vault Key Chest', 'loot', [20, 0, 86], [
    { kind: 'loot', containerName: 'Iron Key Coffer', lootTable: 'key', lockLevel: 0, grantsKeyId: 'coffer-key' },
  ]));
  addToDoc(doc, makeNode('random-chest', 'room-vault', 'Vault Treasure Pile', 'loot', [31, 0, 86], [
    { kind: 'loot', containerName: 'Warden Spoils', lootTable: 'gold', lockLevel: 0 },
  ]));
  addToDoc(doc, makeNode('archivist-beat', 'room-vault', 'Speak with Archivist', 'scenario', [25.6, 1.0, 86], [
    { kind: 'scenarioBeat', beatKind: 'objective', order: 3, title: 'Speak with the Archivist', text: 'Talk to the Archivist after defeating the Vault Warden.', targetNodeId: 'archivist-npc', requiredKeyId: 'vault-key' },
  ]));
  addToDoc(doc, makeNode('archivist-npc', 'room-vault', 'Vault Archivist', 'flat', [25.6, 0, 88], [
    {
      kind: 'flat',
      textureArchive: 184,
      textureRecord: 1,
      flags: 0,
      magnitude: 0,
      npcProfile: {
        name: 'Vault Archivist',
        lines: ['Pull the entry lever, defeat the Vault Warden, and check back with me.'],
        yawDeg: 180,
        dialogueNodes: [
          {
            id: 'greet',
            speaker: 'Vault Archivist',
            text: 'Did you test the cross-block lever and defeat the Warden?',
            choices: [
              { id: 'done', label: 'The Warden is defeated.', nextNodeId: 'farewell', whenKeyId: 'vault-key', completeBeatId: 'archivist-beat' },
              { id: 'leave', label: 'Not yet.' },
            ],
          },
          {
            id: 'farewell',
            speaker: 'Vault Archivist',
            text: 'Good. Save and reload now to verify persistent state, then take the exit.',
            choices: [{ id: 'end', label: 'Farewell.' }],
          },
        ],
      },
    },
  ]));
  addToDoc(doc, makeNode('timer-rule', 'room-vault', 'Timer Check Rule', 'script', [25.6, 1.2, 82], [
    {
      kind: 'scriptRule',
      triggerEvent: 'onTimer',
      delaySec: 12,
      actions: [{ type: 'message', value: 'Delayed timer script fired after twelve seconds.' }],
    },
  ]));

  const play = validatePlayability(doc);
  if (!play.reachableExit || play.issues.length > 0) {
    throw new Error(`Smoke dungeon failed playability: ${JSON.stringify(play)}`);
  }

  const store = new ProjectStore(doc);
  store.transactStage('Add vault water', (draft) => {
    draft.environment.liquids.push({
      key: 'vault-water',
      name: 'Vault Water',
      kind: 'water',
      t: [25.6, -0.05, 76.8],
      size: [16, 12],
      depth: 1.2,
      color: [0.16, 0.42, 0.56, 0.72],
      swimmable: true,
      damagePerSec: 0,
    });
  });
  const project = store.snapshot;
  validateProjectV4(project);

  const dfuRes = await dfuTarget.compile(project);
  const bfRes = await bunnyfallTarget.compile(project);
  if (!dfuRes.summary.zeroSilentDrops) {
    throw new Error(`DFU export dropped inputs: ${JSON.stringify(dfuRes.ledger)}`);
  }
  if (!bfRes.summary.zeroSilentDrops) {
    throw new Error(`Bunnyfall export dropped inputs: ${JSON.stringify(bfRes.ledger)}`);
  }

  const requiredSidecars = [
    'AstrolabeScripts/manifest.json',
    'AstrolabeScripts/custom-encounters.json',
    'AstrolabeScripts/patrol-paths.json',
    'AstrolabeScripts/script-rules.json',
    'AstrolabeScripts/action-links.json',
    'AstrolabeScripts/npcs.json',
    'AstrolabeScripts/ambient-sounds.json',
    'AstrolabeScripts/liquids.json',
  ];
  const dfuPaths = new Set(dfuRes.files.map((f) => f.path));
  for (const req of requiredSidecars) {
    if (!dfuPaths.has(req)) throw new Error(`Missing required DFU sidecar: ${req}`);
  }
  const manifestJson = jsonOf(dfuRes.files, (p) => p === 'AstrolabeScripts/manifest.json')[0];
  if (manifestJson?.format !== 'astrolabe-runtime/1') {
    throw new Error(`Unexpected DFU manifest format: ${JSON.stringify(manifestJson?.format)}`);
  }
  const liquidsJson = jsonOf(dfuRes.files, (p) => p === 'AstrolabeScripts/liquids.json')[0];
  const liquidList = Array.isArray(liquidsJson) ? liquidsJson : liquidsJson?.liquids ?? [];
  if (!liquidList.some((l) => l.key === 'vault-water')) {
    throw new Error('DFU liquids.json is missing vault-water');
  }

  const dfuActions = rdbObjects(dfuRes.files)
    .flatMap((o) => (o.Resources?.ModelResource?.ActionResource ? [o.Resources.ModelResource.ActionResource] : []))
    .filter((a) => a.Flags === 1);
  if (dfuActions.length < 2) {
    throw new Error(`Expected both lever and cross-block gate to have Flags=1 in DFU export, got ${dfuActions.length}`);
  }

  const questFiles = dfuRes.files.filter((f) => /^StreamingAssets\/Quests\/.*\.txt$/i.test(f.path));
  if (questFiles.length === 0) {
    throw new Error('DFU export did not emit a runnable quest file under StreamingAssets/Quests/');
  }

  const bfFlats = rdbObjects(bfRes.files).flatMap((o) => (o.Resources?.FlatResource ? [o.Resources.FlatResource] : []));
  const badLoot = bfFlats.filter((f) => f.TextureArchive === 210);
  const fixedLoot = bfFlats.filter((f) => f.TextureArchive === 216 && f.TextureRecord === 0);
  const randomLoot = bfFlats.filter((f) => f.TextureArchive === 199 && f.TextureRecord === 19);
  if (badLoot.length > 0 || fixedLoot.length !== 1 || randomLoot.length !== 1) {
    throw new Error(`Unexpected Bunnyfall loot flats: bad=${badLoot.length} fixed=${fixedLoot.length} random=${randomLoot.length}`);
  }

  const bytes = await packAstrolabeProjectV4(project, store.blobs);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_ARCHIVE, bytes);
  console.log(JSON.stringify({
    archive: OUT_ARCHIVE,
    bytes: bytes.byteLength,
    playabilityOk: true,
    dfuFiles: dfuRes.files.length,
    dfuDrivenActions: dfuActions.length,
    dfuQuest: questFiles.map((q) => q.path),
    bunnyfallFiles: bfRes.files.length,
    bunnyfallLoot: { fixed216_0: fixedLoot.length, random199_19: randomLoot.length, archive210: badLoot.length },
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
