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

describe('bunnyfall exterior archRef and interactive doors', () => {
  it('places native ARCH3D models directly in RMB blocks and exports both unlocked and locked exterior doors', async () => {
    const terrainBytes = encodeTerrainBlob(createFlatTerrainData(65, 65, 2, 0));
    const terrainHash = 'test-terrain-hash';

    const project: AstrolabeProjectV4 = {
      schema: AUTHORING_SCHEMA_VERSION_V4,
      id: 'generic-exterior-test',
      title: 'Generic Exterior Parcel',
      author: 'Astrolabe',
      description: 'Reusable outdoor parcel test for native ARCH3D props and unlocked/locked doors.',
      authoringMode: 'dungeonAndScenario',
      entryStageId: 'stage-outpost',
      stageOrder: ['stage-outpost'],
      assets: {
        [terrainHash]: {
          hash: terrainHash,
          kind: 'land',
          byteLength: terrainBytes.byteLength,
          mime: 'application/octet-stream',
          label: 'outpost.alnd',
        },
      },
      stages: {
        'stage-outpost': {
          id: 'stage-outpost',
          name: 'Outpost',
          kind: 'outdoor_parcel',
          metadata: {
            name: 'Outpost',
            regionIndex: 17,
            locationType: 3,
            dungeonType: 0,
            worldClimate: 231,
            pixelX: 200,
            pixelY: 200,
            discovered: true,
            entranceBlock: 'OUTP0000.RMB',
            idRange: 0,
            dungeonNumber: 1,
          },
          environment: {
            atmosphere: {
              skybox: 'temperate',
              timeOfDayHours: 12,
              freezeTime: false,
              weather: 'sunny',
              ambientColor: [0.35, 0.35, 0.38],
              fog: { mode: 'linear', color: [0.6, 0.7, 0.8], start: 100, end: 400, density: 0.001, excludeSky: true },
              ambientZones: [
                {
                  key: 'crypt-dark',
                  shape: 'box',
                  center: [24, 1.5, 18],
                  halfExtents: [6, 3, 6],
                  falloffMeters: 1,
                  lightOverride: { ambientScale: 0.08, sunScale: 0, ambientColor: [0.05, 0.055, 0.07] },
                },
              ],
            },
            ground: {
              mode: 'land',
              terrainBlobHash: terrainHash,
              config: {
                terrainFile: 'outpost.alnd',
                gridX: 65,
                gridZ: 65,
                origin: [0, 0],
                cellSize: 2,
                baseY: 0,
                splatPalette: [{ name: 'Grass', dfTexture: [302, 2], tileMeters: 4 }],
              },
            },
            roads: [],
            liquids: [],
          },
          nodes: {
            'spawn-1': {
              id: 'spawn-1',
              parentId: null,
              name: 'Start',
              kind: 'spawn',
              t: [10, 0, 10],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{ kind: 'spawn', tag: 'start', isStarting: true }],
            },
            'prop-table': {
              id: 'prop-table',
              parentId: null,
              name: 'Wooden Table',
              kind: 'mesh',
              t: [16, 0.25, 18],
              r: [0, 90, 0],
              s: [1, 1, 1],
              components: [{ kind: 'archRef', modelId: 41108, description: 'ARC' }],
            },
            'door-unlocked-arch': {
              id: 'door-unlocked-arch',
              parentId: null,
              name: 'Unlocked Arch Door',
              kind: 'mesh',
              t: [20, 0, 18],
              r: [0, 0, 0],
              s: [1, 1, 1],
              meta: { door: true },
              components: [
                { kind: 'archRef', modelId: 55005, description: 'DOR' },
                { kind: 'actionLink', triggerFlag: 6, actionFlag: 0x01, axis: 4, duration: 12, magnitude: 140, label: 'Open Door' },
              ],
            },
            'door-locked-prim': {
              id: 'door-locked-prim',
              parentId: null,
              name: 'Locked Vault Door',
              kind: 'prim',
              t: [24, 0, 18],
              r: [0, 0, 0],
              s: [1, 1, 1],
              meta: { keyId: 'test-key' },
              components: [
                { kind: 'prim', shape: 'box', size: [1.6, 2.4, 0.2], textureArchive: 120, textureRecord: 0 },
                { kind: 'actionLink', triggerFlag: 6, actionFlag: 0x01, axis: 4, duration: 12, magnitude: 140, label: 'Unlock Door' },
              ],
            },
            'light-brazier': {
              id: 'light-brazier',
              parentId: null,
              name: 'Wall Torch',
              kind: 'light',
              t: [24, 2, 18],
              r: [0, 0, 0],
              s: [1, 1, 1],
              components: [{ kind: 'light', radius: 9, color: '#ff9944' }],
            },
          },
          rootOrder: ['spawn-1', 'prop-table', 'door-unlocked-arch', 'door-locked-prim', 'light-brazier'],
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

    const rmbFiles = res.files.filter((f) => /^WorldData\/OUTP\d+\.RMB\.json$/.test(f.path));
    expect(rmbFiles.length).toBeGreaterThan(0);
    const allRmbModels = rmbFiles.flatMap((f) => {
      const rmb = JSON.parse(decoder.decode(f.bytes));
      return rmb.RmbBlock.SubRecords[0].Exterior.Block3dObjectRecords;
    });
    expect(allRmbModels.some((m: any) => m.ModelIdNum === 41108)).toBe(true);
    expect(allRmbModels.some((m: any) => m.ModelIdNum === 55005)).toBe(true);

    const customModelFiles = res.files.filter((f) => /^Models\/\d+\.json$/.test(f.path));
    expect(customModelFiles).toHaveLength(1);

    const runtime = readJson(res.files, 'Astrolabe/dungeon-runtime.json');
    expect(runtime.doors).toHaveLength(2);
    expect(runtime.doors.find((d: any) => d.nodeId === 'door-unlocked-arch')).toMatchObject({
      modelId: 55005,
      keyId: null,
    });
    expect(runtime.doors.find((d: any) => d.nodeId === 'door-locked-prim')).toMatchObject({
      keyId: 'test-key',
    });
    expect(runtime.lights).toHaveLength(1);
    expect(runtime.lights[0]).toMatchObject({ nodeId: 'light-brazier', radius: 9, color: '#ff9944' });
    expect(runtime.ambientZones[0].lightOverride).toMatchObject({ ambientScale: 0.08, sunScale: 0 });
  });
});
