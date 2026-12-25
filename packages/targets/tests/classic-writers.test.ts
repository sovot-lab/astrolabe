import { describe, expect, it } from 'vitest';
import {
  canonicalJson,
  canonicalJsonSha256,
  RDB_MODEL_REF_SLOTS,
  sha256Hex,
  UNUSED_MODEL_DESCRIPTION,
  UNUSED_MODEL_ID,
  type RdbBlockData,
  type RdbModelRef,
} from '@astrolabe/core';
import {
  applyPatchOps,
  BUNNYFALL_MODEL_FORMAT,
  BUNNYFALL_PATCH_FORMAT,
  bunnyfallModelJson,
  diffJson,
  locationFileName,
  locationJson,
  makeBlockPatch,
  rdbBlockFromJson,
  rdbBlockToJson,
  rebuildBlockPatch,
  type CustomMeshData,
  type ProjectCustomModel,
  type ProjectDungeon,
} from '../src/index.ts';

function makeUnusedModelRefs(usedRefs: RdbModelRef[]): RdbModelRef[] {
  const refs = [...usedRefs];
  while (refs.length < RDB_MODEL_REF_SLOTS) {
    refs.push({
      modelId: UNUSED_MODEL_ID,
      modelIdNum: 0,
      description: UNUSED_MODEL_DESCRIPTION,
    });
  }
  return refs;
}

function makeSampleBlock(withStartMarker = true): RdbBlockData {
  const usedRefs: RdbModelRef[] = [
    { modelId: '67000', modelIdNum: 67000, description: 'C00' },
    { modelId: '55000', modelIdNum: 55000, description: 'DOR' },
  ];
  const roots = Array.from({ length: 16 }, (_, i) => ({
    offset: i === 0 ? 0 : -1,
    objects:
      i === 0
        ? [
            {
              position: 100,
              index: 0,
              x: 512,
              y: 0,
              z: 512,
              type: 'Model' as const,
              model: {
                xRotation: 0,
                yRotation: 512,
                zRotation: 0,
                modelIndex: 0,
                triggerFlagStartingLock: 0,
                soundIndex: 0,
                actionOffset: 0,
                action: {
                  position: 0,
                  axis: 0,
                  duration: 0,
                  magnitude: 0,
                  nextObjectOffset: -1,
                  flags: 0,
                  previousObjectOffset: -1,
                  nextObjectIndex: -1,
                },
              },
            },
            ...(withStartMarker
              ? [
                  {
                    position: 101,
                    index: 1,
                    x: 512,
                    y: -64,
                    z: 512,
                    type: 'Flat' as const,
                    flat: {
                      position: 101,
                      textureArchive: 199,
                      textureRecord: 10, // Start Marker
                      flags: 0,
                      magnitude: 0,
                      soundIndex: 0,
                      factionOrMobileId: 0,
                      nextObjectOffset: -1,
                      action: 0,
                    },
                  },
                ]
              : []),
            {
              position: 102,
              index: 2,
              x: 640,
              y: -64,
              z: 640,
              type: 'Flat' as const,
              flat: {
                position: 102,
                textureArchive: 182,
                textureRecord: 3,
                flags: 0,
                magnitude: 15,
                soundIndex: 2,
                factionOrMobileId: 15 | (2 << 8),
                nextObjectOffset: -1,
                action: 0,
                npcPerson: {
                  Name: 'Old Marta',
                  Lines: ['Watch your step in the deep.', '   ', ''],
                },
              },
            },
            {
              position: 103,
              index: 3,
              x: 512,
              y: -120,
              z: 512,
              type: 'Light' as const,
              light: {
                unknown1: 0,
                unknown2: 0,
                radius: 120,
              },
            },
          ]
        : [],
  }));

  return {
    width: 4,
    height: 4,
    modelRefs: makeUnusedModelRefs(usedRefs),
    roots,
  };
}

function makeRoomMesh(): CustomMeshData {
  // Room box [-64..64, 0..128, -128..128] seen from inside (matching mesh_test.cpp::room())
  return {
    points: [
      [-64, 0, -128],
      [64, 0, -128],
      [64, 0, 128],
      [-64, 0, 128],
      [-64, 128, -128],
      [64, 128, -128],
      [64, 128, 128],
      [-64, 128, 128],
    ],
    faces: [
      // Floor (+Y normal): [0, 3, 2, 1]
      {
        points: [0, 3, 2, 1],
        texture: [120, 2],
        uv: { scaleU: 2, scaleV: 2, offsetU: 0, offsetV: 0, angle: 0 },
      },
      // Ceiling (-Y normal): [4, 5, 6, 7]
      {
        points: [4, 5, 6, 7],
        texture: [120, 3],
        uv: { scaleU: 2, scaleV: 2, offsetU: 0, offsetV: 0, angle: 0 },
      },
      // East wall (-X normal): [1, 2, 6, 5]
      {
        points: [1, 2, 6, 5],
        texture: [120, 0],
        uv: { scaleU: 2, scaleV: 2, offsetU: 0, offsetV: 0, angle: 0 },
      },
      // West wall (+X normal): [3, 0, 4, 7]
      {
        points: [3, 0, 4, 7],
        texture: [120, 0],
        uv: { scaleU: 2, scaleV: 2, offsetU: 0, offsetV: 0, angle: 0 },
      },
      // North wall (-Z normal): [2, 3, 7, 6]
      {
        points: [2, 3, 7, 6],
        texture: [120, 0],
        uv: { scaleU: 2, scaleV: 2, offsetU: 0, offsetV: 0, angle: 0 },
      },
      // South wall (+Z normal): [0, 1, 5, 4]
      {
        points: [0, 1, 5, 4],
        texture: [120, 0],
        uv: { scaleU: 2, scaleV: 2, offsetU: 0, offsetV: 0, angle: 0 },
      },
    ],
  };
}

describe('Live classic writers: canonical JSON, RDB JSON, WorldDataPatch, models, and locations', () => {
  it('1. canonicalJson and canonicalJsonSha256 match known SHA-256 vectors and key sorting rules', async () => {
    const utf8 = (text: string) => new TextEncoder().encode(text);
    expect(await sha256Hex(utf8(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Hex(utf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    const input = { b: 1, a: { d: [3, { z: null, y: '\u00e9' }], c: true } };
    expect(canonicalJson(input)).toBe('{"a":{"c":true,"d":[3,{"y":"é","z":null}]},"b":1}');
    expect(canonicalJson('tab\there')).toBe('"tab\\there"');
    expect(canonicalJson('\x01')).toBe('"\\u0001"');
  });

  it('2. rdbBlockToJson and rdbBlockFromJson round-trip including BunnyfallPerson and UnusedModelDescription truncation', () => {
    const block = makeSampleBlock(true);
    const json = rdbBlockToJson(block, 'NBF00001.RDB', 0, 41048576);

    expect(json.Name).toBe('NBF00001.RDB');
    expect(json.Type).toBe('Rdb');
    expect(json.Position).toBe(41048576);
    // ModelReferenceList truncates at first UnusedModelDescription instead of emitting all 750 slots
    expect(json.RdbBlock.ModelReferenceList).toHaveLength(2);
    expect(json.RdbBlock.ModelReferenceList[0]).toEqual({
      ModelId: '67000',
      ModelIdNum: 67000,
      Description: 'C00',
    });

    // Empty root emits RdbObjects: null
    expect(json.RdbBlock.ObjectRootList[1]?.RdbObjects).toBeNull();

    // Flat without BunnyfallPerson omits BunnyfallPerson key
    const startFlat = json.RdbBlock.ObjectRootList[0]?.RdbObjects?.[1]?.Resources.FlatResource;
    expect(startFlat).toBeDefined();
    expect('BunnyfallPerson' in (startFlat ?? {})).toBe(false);

    // Flat with BunnyfallPerson keeps Name and filters out blank/whitespace-only lines
    const martaFlat = json.RdbBlock.ObjectRootList[0]?.RdbObjects?.[2]?.Resources.FlatResource;
    expect(martaFlat?.FactionOrMobileId).toBe(15 | (2 << 8));
    expect(martaFlat?.BunnyfallPerson).toEqual({
      Name: 'Old Marta',
      Lines: ['Watch your step in the deep.'],
    });

    // Round-trip back via rdbBlockFromJson
    const roundTripped = rdbBlockFromJson(json);
    expect(roundTripped.width).toBe(4);
    expect(roundTripped.height).toBe(4);
    expect(roundTripped.modelRefs).toHaveLength(RDB_MODEL_REF_SLOTS);
    expect(roundTripped.modelRefs[2]?.description).toBe(UNUSED_MODEL_DESCRIPTION);

    const rtMarta = roundTripped.roots[0]?.objects[2]?.flat;
    expect(rtMarta?.factionOrMobileId).toBe(15 | (2 << 8));
    expect(rtMarta?.npcPerson).toEqual({
      Name: 'Old Marta',
      Lines: ['Watch your step in the deep.'],
    });

    // Re-serializing produces identical canonical JSON
    const reserialized = rdbBlockToJson(roundTripped, 'NBF00001.RDB', 0, 41048576);
    expect(canonicalJson(reserialized)).toBe(canonicalJson(json));
  });

  it('3. makeBlockPatch and rebuildBlockPatch round-trip verifying canonicalJsonSha256(rebuilt) === patch.sha256', async () => {
    // Verify general diffJson + applyPatchOps cases first
    const cases: Array<[unknown, unknown]> = [
      [{ a: 1 }, { a: 2 }],
      [{ a: 1, b: 2 }, { b: 2, c: 3 }],
      [[1, 2, 3, 4, 5], [1, 3, 4, 9, 5, 6]],
      [[1, 2, 3], [3, 2, 1]],
      [
        { x: [{ k: 1 }, { k: 2 }, { k: 3 }] },
        { x: [{ k: 1 }, { k: 20, n: 1 }, { k: 3 }, { k: 4 }] },
      ],
    ];
    for (const [from, to] of cases) {
      const ops = diffJson(from, to);
      const out = applyPatchOps(from, ops);
      expect(out).toEqual(to);
    }

    // Classic base block N0000071.RDB at index 994
    const classicData = makeSampleBlock(true);
    const classicJson = rdbBlockToJson(classicData, 'N0000071.RDB', 994, 123456);

    // Edited block derived from N0000071.RDB
    const editedData = makeSampleBlock(true);
    editedData.roots[0]!.objects[0]!.x += 64;
    editedData.roots[0]!.objects.push({
      position: 900001,
      index: 4,
      x: 256,
      y: -64,
      z: 256,
      type: 'Flat',
      flat: {
        position: 900001,
        textureArchive: 210,
        textureRecord: 1,
        flags: 0,
        magnitude: 0,
        soundIndex: 0,
        factionOrMobileId: 0,
        nextObjectOffset: -1,
        action: 0,
        npcPerson: {
          Name: 'Torn Note',
          Lines: ['Turn back before the water rises.'],
        },
      },
    });
    const editedJson = rdbBlockToJson(editedData, 'NBF00001.RDB', 0, 41048576);

    const provider = {
      getByName: (name: string) =>
        name === 'N0000071.RDB'
          ? { name: 'N0000071.RDB', index: 994, position: 123456, json: classicJson }
          : undefined,
      getByIndex: (index: number) =>
        index === 994
          ? { name: 'N0000071.RDB', index: 994, position: 123456, json: classicJson }
          : undefined,
    };

    const patch = await makeBlockPatch(provider, 994, editedJson, 'NBF00001.RDB.json');
    expect(patch.format).toBe(BUNNYFALL_PATCH_FORMAT);
    expect(patch.rebuilds).toBe('NBF00001.RDB.json');
    expect(patch.base).toEqual({
      kind: 'block',
      block: 'N0000071.RDB',
      index: 994,
    });
    expect(patch.ops.length).toBeGreaterThan(0);
    expect(patch.ops.length).toBeLessThan(12);

    const rebuilt = rebuildBlockPatch(patch, provider);
    expect(await canonicalJsonSha256(rebuilt)).toBe(patch.sha256);
    expect(rebuilt).toEqual(editedJson);
  });

  it('4. bunnyfallModelJson (7000001) scales positions by 0.025 and normalizes UVs [u / width, -(v / height)]', () => {
    const customModel: ProjectCustomModel = {
      id: 7_000_001,
      label: 'Corridor',
      mesh: makeRoomMesh(),
    };

    const modelJson = bunnyfallModelJson(customModel, () => [64, 64]);
    expect(modelJson.format).toBe(BUNNYFALL_MODEL_FORMAT);
    expect(modelJson.id).toBe(7_000_001);
    expect(modelJson.name).toBe('Corridor');
    expect(modelJson.positions).toHaveLength(24 * 3);
    expect(modelJson.normals).toHaveLength(24 * 3);
    expect(modelJson.uvs).toHaveLength(24 * 2);
    expect(modelJson.indices).toHaveLength(36);
    expect(modelJson.subMeshes).toHaveLength(3);

    // Max Y in editor units is 128; 128 * 0.025 = 3.2 metres
    let maxY = -Infinity;
    let minX = Infinity;
    for (let i = 0; i < modelJson.positions.length; i += 3) {
      minX = Math.min(minX, modelJson.positions[i]!);
      maxY = Math.max(maxY, modelJson.positions[i + 1]!);
    }
    expect(maxY).toBeCloseTo(3.2, 4);
    expect(minX).toBeCloseTo(-1.6, 4); // -64 * 0.025 = -1.6

    // First vertex on floor is [-64, 0, -128] with floor axes u=[1,0,0], v=[0,0,-1], scale=2 -> texel u=-32, v=64
    // Divided by 64x64 texture with v negated: u = -32/64 = -0.5, v = -(64/64) = -1.0
    expect(modelJson.uvs[0]).toBeCloseTo(-0.5, 5);
    expect(modelJson.uvs[1]).toBeCloseTo(-1.0, 5);

    const totalTriangles = modelJson.subMeshes.reduce((acc, sm) => acc + sm.primitiveCount, 0);
    expect(totalTriangles).toBe(12);
  });

  it('5. locationFileName and locationJson describe a custom dungeon at its map pixel', () => {
    const dungeon: ProjectDungeon = {
      number: 0,
      name: 'The Burrow',
      regionIndex: 17,
      pixelX: 110,
      pixelY: 158,
      dungeonType: 2,
      locationType: 'Labyrinth',
      discovered: true,
      entrance: 'DUNGAA00.RMB',
      cells: [
        { x: 0, z: 0, blockName: 'NBF00001.RDB', isStartingBlock: true },
        { x: -1, z: 0, blockName: 'B0000001.RDB', isStartingBlock: false },
      ],
    };
    expect(locationFileName(dungeon, 0)).toBe('locationnew-bunnyfall-0-the-burrow-17.json');
    const loc = locationJson(dungeon, 231, 0);
    expect(loc.RegionIndex).toBe(17);
    expect(loc).toEqual(locationJson(dungeon, 231, 0));
  });
});
