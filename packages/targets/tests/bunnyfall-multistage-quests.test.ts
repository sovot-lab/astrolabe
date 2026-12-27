import { describe, expect, it } from 'vitest';
import {
  AUTHORING_SCHEMA_VERSION_V4,
  createFlatTerrainData,
  encodeTerrainBlob,
  type AstrolabeProjectV4,
} from '@astrolabe/core';
import { bunnyfallTarget } from '../src/bunnyfall.ts';

const decoder = new TextDecoder();

function readJson(files: ReadonlyArray<{ path: string; bytes: Uint8Array }>, filePath: string): any {
  const hit = files.find((f) => f.path === filePath);
  expect(hit, `missing ${filePath}`).toBeDefined();
  return JSON.parse(decoder.decode(hit!.bytes));
}

describe('bunnyfall multi-stage interior_shell and quest export', () => {
  it('compiles outdoor_parcel and interior_shell stages with distinct RMB prefixes, spawns, switches, and grouped beats', async () => {
    const terrainBytes = encodeTerrainBlob(createFlatTerrainData(65, 65, 2, 0));
    const terrainHash = 'ms-terrain-hash';

    const project: AstrolabeProjectV4 = {
      schema: AUTHORING_SCHEMA_VERSION_V4,
      id: 'ms-quest-test',
      title: 'Multi-Stage Quest Test',
      author: 'Astrolabe',
      description: 'Generic multi-stage outdoor_parcel + interior_shell contract test.',
      authoringMode: 'dungeonAndScenario',
      entryStageId: 'stage-hub',
      stageOrder: ['stage-hub', 'stage-crypt'],
      assets: {
        [terrainHash]: {
          hash: terrainHash, kind: 'land', byteLength: terrainBytes.byteLength, mime: 'application/octet-stream', label: 'hub.alnd',
        },
      },
      stages: {
        'stage-hub': {
          id: 'stage-hub',
          name: 'Hub Town',
          kind: 'outdoor_parcel',
          metadata: {
            name: 'Hub Town', regionIndex: 17, locationType: 3, dungeonType: 0, worldClimate: 231,
            pixelX: 210, pixelY: 200, discovered: true, entranceBlock: 'HUBT0000.RMB', idRange: 0, dungeonNumber: 1,
          },
          environment: {
            atmosphere: {
              skybox: 'temperate', timeOfDayHours: 12, freezeTime: false, weather: 'sunny',
              ambientColor: [0.4, 0.4, 0.42],
              fog: { mode: 'linear', color: [0.6, 0.7, 0.8], start: 100, end: 400, density: 0.001, excludeSky: true },
            },
            ground: {
              mode: 'land', terrainBlobHash: terrainHash,
              config: { terrainFile: 'hub.alnd', gridX: 65, gridZ: 65, origin: [0, 0], cellSize: 2, baseY: 0, splatPalette: [{ name: 'Grass', dfTexture: [302, 2], tileMeters: 4 }] },
            },
            roads: [], liquids: [],
          },
          nodes: {
            'spawn-start': {
              id: 'spawn-start', parentId: null, name: 'Start', kind: 'spawn', t: [10, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'spawn', tag: 'start', isStarting: true }],
            },
            'spawn-return': {
              id: 'spawn-return', parentId: null, name: 'Return', kind: 'spawn', t: [14, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'spawn', tag: 'return-crypt', isStarting: false }],
            },
            'portal-down': {
              id: 'portal-down', parentId: null, name: 'Crypt Hatch', kind: 'portal', t: [12, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'portalLink', targetStageId: 'stage-crypt', targetSpawnTag: 'entry-crypt', portalKind: 'ladder' }],
            },
            'hub-floor': {
              id: 'hub-floor', parentId: null, name: 'Hub Prop', kind: 'mesh', t: [12, 0, 14], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'archRef', modelId: 41108, description: 'ARC' }],
            },
            'herb-1': {
              id: 'herb-1', parentId: null, name: 'Wild Herb', kind: 'loot', t: [16, 0, 14], r: [0, 0, 0], s: [1, 1, 1],
              components: [{
                kind: 'loot', containerName: 'Wild Herb', lootTable: 'artifact', grantsGold: 5,
                grantsItem: { matchMode: 'exact', itemId: 'wild-herb', label: 'Wild Herb', count: 1, consume: true },
              }],
            },
            'beat-hub': {
              id: 'beat-hub', parentId: null, name: 'Hub Objective', kind: 'scenario', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Enter Crypt', text: 'Use hatch.', questId: 'q-crypt', questTitle: 'Crypt Run' }],
            },
          },
          rootOrder: ['spawn-start', 'spawn-return', 'portal-down', 'hub-floor', 'herb-1', 'beat-hub'],
          children: {},
        },
        'stage-crypt': {
          id: 'stage-crypt',
          name: 'Vault Two',
          kind: 'interior_shell',
          metadata: {
            name: 'Vault Two', regionIndex: 17, locationType: 3, dungeonType: 0, worldClimate: 231,
            pixelX: 211, pixelY: 200, discovered: true, entranceBlock: 'VLT20000.RMB', idRange: 1, dungeonNumber: 2,
          },
          environment: {
            atmosphere: {
              skybox: 'dungeon_dark', timeOfDayHours: null, freezeTime: true, weather: 'sunny',
              ambientColor: [0.08, 0.085, 0.1],
              fog: { mode: 'exp', color: [0.02, 0.02, 0.03], start: 2, end: 40, density: 0.03, excludeSky: true },
            },
            ground: { mode: 'grid', y: 0 },
            roads: [], liquids: [],
          },
          nodes: {
            'spawn-in': {
              id: 'spawn-in', parentId: null, name: 'Entry', kind: 'spawn', t: [10, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'spawn', tag: 'entry-crypt', isStarting: true }],
            },
            'portal-up': {
              id: 'portal-up', parentId: null, name: 'Ladder Up', kind: 'portal', t: [10, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'portalLink', targetStageId: 'stage-hub', targetSpawnTag: 'return-crypt', portalKind: 'ladder' }],
            },
            'sliding-wall': {
              id: 'sliding-wall', parentId: null, name: 'Secret Wall', kind: 'prim', t: [18, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              meta: { door: true, switchOnly: true },
              components: [
                { kind: 'prim', shape: 'box', size: [2, 3, 0.4], textureArchive: 120, textureRecord: 0 },
                { kind: 'actionLink', triggerFlag: 6, actionFlag: 0x01, axis: 4, duration: 10, magnitude: 140 },
              ],
            },
            'torch-sw': {
              id: 'torch-sw', parentId: null, name: 'Wall Torch', kind: 'flat', t: [16, 1.5, 10], r: [0, 0, 0], s: [1, 1, 1],
              meta: { switchLabel: 'Pull Wall Torch' },
              components: [{ kind: 'flat', textureArchive: 210, textureRecord: 16 }],
            },
            'torch-rule': {
              id: 'torch-rule', parentId: null, name: 'Open Wall', kind: 'script', t: [16, 0, 10], r: [0, 0, 0], s: [1, 1, 1],
              components: [{ kind: 'scriptRule', triggerEvent: 'onInteract', sourceNodeId: 'torch-sw', actions: [{ type: 'activate', targetNodeId: 'sliding-wall' }] }],
            },
          },
          rootOrder: ['spawn-in', 'portal-up', 'sliding-wall', 'torch-sw', 'torch-rule'],
          children: {},
        },
      },
    };

    const res = await bunnyfallTarget.compile(project, {
      versionGate: 'main',
      getBlob: (h) => (h === terrainHash ? terrainBytes : undefined),
    });
    expect(res.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(res.summary.zeroSilentDrops).toBe(true);

    const stagesIdx = readJson(res.files, 'AstrolabeScripts/stages.json');
    expect(stagesIdx.stages).toHaveLength(2);
    expect(res.files.some((f) => f.path === 'WorldData/VLT20000.RMB.json')).toBe(true);

    const hubRt = readJson(res.files, 'Astrolabe/dungeon-runtime.json');
    expect(hubRt.spawns['return-crypt']).toEqual([14, 0, 10]);

    const hubScen = readJson(res.files, 'WorldData/scenario.json');
    expect(hubScen.loot[0]).toMatchObject({ nodeId: 'herb-1', grantsGold: 5, grantsItem: { itemId: 'wild-herb' } });
    expect(hubScen.beats[0]).toMatchObject({ nodeId: 'beat-hub', questId: 'q-crypt', questTitle: 'Crypt Run' });

    const cryptRt = readJson(res.files, 'Stages/stage-crypt/Astrolabe/dungeon-runtime.json');
    expect(cryptRt.doors[0]).toMatchObject({ nodeId: 'sliding-wall', switchOnly: true });
    expect(cryptRt.switches).toHaveLength(1);
    expect(cryptRt.switches[0]).toMatchObject({ nodeId: 'torch-sw', label: 'Pull Wall Torch' });
  });
});
