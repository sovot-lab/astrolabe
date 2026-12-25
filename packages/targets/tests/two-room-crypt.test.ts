import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AUTHORING_SCHEMA_VERSION,
  canonicalJsonSha256,
  ClassicBsa,
  createTwoRoomCryptFixture,
  degToFileRot,
  parseClassicRdbBytes,
  type AstrolabeDocument,
} from '@astrolabe/core';
import {
  bunnyfallTarget,
  dfoTarget,
  dfuTarget,
  makeBlockPatch,
  rdbBlockToJson,
  snapshotToRdbBlockData,
  rebuildBlockPatch,
  runTargetsCli,
  TARGET_PROFILES,
  type TargetId,
} from '@astrolabe/targets';
import { dfuBlockToClassic } from './dfuClassicHelper.ts';
import { BLOCKS_BSA_PATH, HAS_BLOCKS_BSA, HAS_BUNNYFALL, importBunnyfall } from './localFixtures.ts';

const decoder = new TextDecoder();

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeFuzzedDocument(seed: number): AstrolabeDocument {
  const rnd = mulberry32(seed);
  const doc = createTwoRoomCryptFixture();
  doc.id = `fuzz-${seed}`;
  const shapes = ['box', 'cylinder', 'wedge', 'prism', 'cone', 'archway'] as const;
  const count = 2 + Math.floor(rnd() * 6);
  for (let i = 0; i < count; i++) {
    const id = `fuzz-node-${seed}-${i}`;
    const roll = rnd();
    const t: [number, number, number] = [
      Number((10 + rnd() * 35).toFixed(2)),
      Number((rnd() * 4).toFixed(2)),
      Number((6 + rnd() * 20).toFixed(2)),
    ];
    const r = degToFileRot([
      Math.round((rnd() - 0.5) * 60),
      Math.round((rnd() - 0.5) * 360),
      Math.round((rnd() - 0.5) * 40),
    ]);
    let node;
    if (roll < 0.25) {
      node = {
        id,
        parentId: 'room-b-shrine',
        name: `Fuzz Prim ${i}`,
        kind: 'prim' as const,
        t,
        r,
        s: [1, 1, 1] as [number, number, number],
        components: [
          {
            kind: 'prim' as const,
            shape: shapes[Math.floor(rnd() * shapes.length)]!,
            size: [1.5, 2.0, 1.5] as [number, number, number],
            hollow: Number((rnd() * 0.6).toFixed(2)),
            twist: Math.round((rnd() - 0.5) * 60),
            textureArchive: 74,
            textureRecord: 1,
          },
        ],
      };
    } else if (roll < 0.45) {
      node = {
        id,
        parentId: 'room-b-shrine',
        name: `Fuzz Trigger ${i}`,
        kind: 'trigger' as const,
        t,
        r: [0, 0, 0] as [number, number, number],
        s: [1, 1, 1] as [number, number, number],
        components: [
          {
            kind: 'trigger' as const,
            shape: rnd() > 0.5 ? ('box' as const) : ('sphere' as const),
            halfExtents: [1.2 + rnd() * 2, 1.2, 1.0 + rnd() * 2] as [number, number, number],
            radius: 1.5 + rnd() * 2,
            action: { kind: 'message' as const, message: 'fuzz trigger' },
          },
        ],
      };
    } else if (roll < 0.65) {
      node = {
        id,
        parentId: 'room-b-shrine',
        name: `Fuzz Arch ${i}`,
        kind: 'pin' as const,
        t,
        r,
        s: [1, 1, 1] as [number, number, number],
        components: [{ kind: 'archRef' as const, modelId: 41100, description: 'WAL' }],
      };
    } else if (roll < 0.85) {
      node = {
        id,
        parentId: 'room-b-shrine',
        name: `Fuzz Light ${i}`,
        kind: 'light' as const,
        t,
        r: [0, 0, 0] as [number, number, number],
        s: [1, 1, 1] as [number, number, number],
        components: [{ kind: 'light' as const, radius: 180 + Math.round(rnd() * 200) }],
      };
    } else if (roll < 0.94) {
      const sub = i % 3;
      node = sub === 0
        ? {
            id, parentId: 'room-b-shrine', name: `Fuzz Enemy ${i}`, kind: 'encounter' as const,
            t, r: [0, 0, 0] as [number, number, number], s: [1, 1, 1] as [number, number, number],
            components: [{ kind: 'encounter' as const, enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 2 }],
          }
        : sub === 1
          ? {
              id, parentId: 'room-b-shrine', name: `Fuzz Chest ${i}`, kind: 'loot' as const,
              t, r: [0, 0, 0] as [number, number, number], s: [1, 1, 1] as [number, number, number],
              components: [{ kind: 'loot' as const, containerName: 'Fuzz Coffer', lootTable: 'gold' as const, lockLevel: 2 }],
            }
          : {
              id, parentId: 'room-b-shrine', name: `Fuzz Beat ${i}`, kind: 'scenario' as const,
              t, r: [0, 0, 0] as [number, number, number], s: [1, 1, 1] as [number, number, number],
              components: [{ kind: 'scenarioBeat' as const, beatKind: 'objective' as const, order: i + 1, title: `Beat ${i}`, text: 'Test beat.' }],
            };
    } else {
      node = {
        id,
        parentId: null,
        name: `Fuzz Empty Group ${i}`,
        kind: 'room' as const,
        t,
        r: [0, 0, 0] as [number, number, number],
        s: [1, 1, 1] as [number, number, number],
        components: [],
      };
      doc.rootOrder.push(id);
      doc.children[id] = [];
      doc.nodes[id] = node;
      continue;
    }
    doc.nodes[id] = node;
    doc.children['room-b-shrine']!.push(id);
  }
  return doc;
}

describe('G2-G4: Two-Room Crypt multi-target compilation, Bunnyfall mainline proof, and fuzz conservation', () => {
  it.skipIf(!HAS_BUNNYFALL || !HAS_BLOCKS_BSA)('G3a: Bunnyfall mainline readers validate emitted Models/7xxxxxx.json, WorldDataPatches, and layoutDungeon', async () => {
    const { BlocksFile } = await importBunnyfall('src/formats/blocksFile.js');
    const { PATCH_FORMAT: BUNNYFALL_PATCH_FORMAT, rebuildWorldDataPatch: bfRebuildWorldDataPatch } = await importBunnyfall('src/formats/worldDataPatch.js');
    const { editorModelProblem: bfEditorModelProblem, editorModelToModel: bfEditorModelToModel } = await importBunnyfall('src/world/editorModels.js');
    const { layoutDungeon: bfLayoutDungeon } = await importBunnyfall('src/world/dungeonLayout.js');
    const fixture = createTwoRoomCryptFixture();
    const res = await bunnyfallTarget.compile(fixture, { versionGate: 'main' });

    expect(res.summary.zeroSilentDrops).toBe(true);
    expect(res.files.some((f) => f.path.startsWith('Models/7000'))).toBe(true);
    expect(res.files.some((f) => f.path.startsWith('WorldDataPatches/'))).toBe(true);
    expect(res.files.some((f) => f.path.startsWith('WorldData/locationnew-bunnyfall-'))).toBe(true);
    // Legacy gated packs must not be emitted on main profile:
    expect(res.files.some((f) => f.path.endsWith('.bfdungeon') || f.path.endsWith('.bfscenario'))).toBe(false);

    // 1. Validate every custom model using Bunnyfall mainline's own editorModelProblem & editorModelToModel:
    const modelFiles = res.files.filter((f) => f.path.startsWith('Models/7'));
    expect(modelFiles.length).toBeGreaterThanOrEqual(4);
    for (const mf of modelFiles) {
      const json = JSON.parse(decoder.decode(mf.bytes));
      expect(bfEditorModelProblem(json)).toBeNull();
      const mesh = bfEditorModelToModel(json);
      expect(mesh.positions.length).toBeGreaterThan(0);
      expect(mesh.indices.length).toBeGreaterThan(0);
    }

    // 2. Validate WorldDataPatch against real BLOCKS.BSA S0000001.RDB with Bunnyfall's rebuildWorldDataPatch and the classic writer rebuildBlockPatch:
    const bsaBytes = new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH));
    const bsa = ClassicBsa.fromBytes(bsaBytes);
    const bfBlocksFile = new BlocksFile();
    expect(bfBlocksFile.load(bsaBytes)).toBe(true);
    const s1Idx = bsa.findByName('S0000001.RDB');
    expect(s1Idx).toBeDefined();
    const s1Offset = bsa.entries[s1Idx!]!.offset;
    const realS1Snapshot = parseClassicRdbBytes(bsa.record(s1Idx!), s1Idx);
    const realEdited = structuredClone(realS1Snapshot);
    if (realEdited.roots[0]?.objects[0]) {
      realEdited.roots[0].objects[0].x += 32;
    }
    const baseJson = rdbBlockToJson(realS1Snapshot as never, 'S0000001.RDB', s1Idx!, s1Offset);
    const editedJson = rdbBlockToJson(realEdited as never, 'S0000001.RDB', s1Idx!, s1Offset);
    const patch = await makeBlockPatch(baseJson, editedJson, 'S0000001.RDB.json', s1Idx!);
    expect(patch.format).toBe(BUNNYFALL_PATCH_FORMAT);

    // Classic writer rebuild check
    const rebuiltByWriter = rebuildBlockPatch(patch, baseJson);
    expect(await canonicalJsonSha256(rebuiltByWriter)).toBe(patch.sha256);

    // Real Bunnyfall mainline rebuildWorldDataPatch check with real BlocksFile
    const bfRebuilt = bfRebuildWorldDataPatch(patch, bfBlocksFile);
    expect(await canonicalJsonSha256(bfRebuilt)).toBe(patch.sha256);

    // 3. Validate WorldData location + custom RDB block with Bunnyfall mainline layoutDungeon:
    const locFile = res.files.find((f) => f.path.includes('locationnew-bunnyfall-'))!;
    const locRaw = JSON.parse(decoder.decode(locFile.bytes));
    const nbfFile = res.files.find((f) => f.path === 'WorldData/NBF00001.RDB.json')!;
    const nbfRaw = JSON.parse(decoder.decode(nbfFile.bytes));
    const astPatchFile = res.files.find((f) => /^WorldDataPatches\/AST[0-9A-F]{6}00001\.RDB\.patch\.json$/.test(f.path))!;
    const astPatchJson = JSON.parse(decoder.decode(astPatchFile.bytes));
    const astRebuilt = bfRebuildWorldDataPatch(astPatchJson, {
      getBlockName: (i: number) => (i === 1054 ? 'S0000001.RDB' : bsa.entries[i]?.name ?? null),
      readClassicBlock: () => dfuBlockToClassic(rdbBlockToJson(fixture.blockSnapshots!['S0000001.RDB'] as never, 'S0000001.RDB', 1054, 0)),
    });
    expect(await canonicalJsonSha256(astRebuilt)).toBe(astPatchJson.sha256);

    const dfLocation = {
      name: locRaw.Name,
      hasDungeon: locRaw.HasDungeon,
      mapTableData: { mapId: locRaw.MapTableData.MapId },
      climate: { worldClimate: locRaw.Climate.WorldClimate },
      dungeon: {
        recordElement: { header: { locationId: locRaw.Dungeon.RecordElement.Header.LocationId } },
        blocks: locRaw.Dungeon.Blocks.map((b: { X: number; Z: number; IsStartingBlock: boolean; BlockName: string }) => ({
          x: b.X,
          z: b.Z,
          isStartingBlock: b.IsStartingBlock,
          blockName: b.BlockName,
        })),
      },
    };
    const blocksFile = {
      getBlockIndex: (name: string) => (name === 'NBF00001.RDB' ? 9999 : /^AST[0-9A-F]{6}00001\.RDB$/.test(name) ? 9998 : bsa.findByName(name) ?? -1),
      getBlock: (idx: number) =>
        idx === 9999
          ? dfuBlockToClassic(nbfRaw)
          : idx === 9998
            ? dfuBlockToClassic(astRebuilt)
            : dfuBlockToClassic(rdbBlockToJson(parseClassicRdbBytes(bsa.record(idx), idx) as never, bsa.entries[idx]!.name)),
    };
    const laidOut = bfLayoutDungeon(dfLocation, blocksFile, () => ({
      positions: new Float32Array([0, 0, 0]),
      normals: new Float32Array([0, 1, 0]),
      uvs: new Float32Array([0, 0]),
      indices: new Uint32Array([0, 0, 0]),
      subMeshes: [],
      doors: [],
    }));
    expect(laidOut.blocks.length).toBe(2);
    expect(laidOut.startMarker).not.toBeNull();
  }, 15_000);

  it('G3b: DFU vanilla profile emits clean WorldData allowlist, rejects custom prims without dfmod stubs, and preserves 3-axis archRef rotation', async () => {
    const fixture = createTwoRoomCryptFixture();
    const res = await dfuTarget.compile(fixture);

    expect(res.summary.zeroSilentDrops).toBe(true);
    expect(res.manifest.dfmodPackagerGenerated).toBe(false);
    const worldFiles = res.files.filter((f) => f.path.startsWith('WorldData/'));
    expect(worldFiles.length).toBeGreaterThanOrEqual(2);

    // Assert zero Bunnyfall-specific fields leak into DFU WorldData JSON
    for (const wf of worldFiles) {
      const raw = decoder.decode(wf.bytes);
      expect(raw).not.toContain('EditorDungeon');
      expect(raw).not.toContain('BunnyfallPerson');
      expect(raw).not.toContain('bunnyfall-dungeon-model');
      expect(raw).not.toContain('dfe-worlddata-patch');
    }

    const locFile = res.files.find((f) => f.path.startsWith('WorldData/locationnew-dfu-'))!;
    const locJson = JSON.parse(decoder.decode(locFile.bytes));
    expect(locJson.Dungeon.Blocks[0].WaterLevel).toBe(10000);

    const primDiag = res.diagnostics.find((d) => d.code === 'DFU_CUSTOM_MESH_UNSUPPORTED');
    expect(primDiag).toBeDefined();
    expect(primDiag?.remediation).toBeDefined();

    // Assert local-space OBJ handoff exists without phantom dfmod packager scripts
    const objFile = res.files.find((f) => f.path.startsWith('Handoff/meshes/') && f.path.endsWith('.obj'));
    expect(objFile).toBeDefined();
    const objText = decoder.decode(objFile!.bytes);
    expect(objText).toContain('vn ');
    expect(objText).toContain('vt ');
    expect(objText).toContain('usemtl ');
    expect(res.files.some((f) => f.path === 'Handoff/dfmod-packager.json')).toBe(false);
    expect(res.files.some((f) => f.path === 'Handoff/build-dfmod.ps1')).toBe(false);

    // Assert 3-axis rotation [18, 35, 12] preserved on an archRef node in the NDFU block
    const archFixture = structuredClone(fixture);
    archFixture.nodes['dfu-rot-arch'] = {
      id: 'dfu-rot-arch',
      parentId: 'room-b-shrine',
      name: 'Rotated Arch Prop',
      kind: 'block',
      t: [56, 0, 12.8],
      r: degToFileRot([18, 35, 12]),
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 41100, description: 'WAL' }],
    };
    archFixture.children['room-b-shrine']!.push('dfu-rot-arch');
    const archRes = await dfuTarget.compile(archFixture);
    const blockJson = JSON.parse(
      decoder.decode(archRes.files.find((f) => /^WorldData\/NDFU[0-9A-F]{6}0001\.RDB\.json$/.test(f.path))!.bytes),
    );
    const objs = blockJson.RdbBlock.ObjectRootList[0].RdbObjects;
    const rotatedObj = objs.find(
      (o: { Type: string; Resources?: { ModelResource?: { XRotation: number; ZRotation: number } } }) =>
        o.Type === 'Model' &&
        (o.Resources?.ModelResource?.XRotation !== 0 && o.Resources?.ModelResource?.ZRotation !== 0),
    );
    expect(rotatedObj).toBeDefined();
  });

  it('G3c: DFO v1 flags 3-axis rotation as unsupported, emits clean manifest, and 1-click fix resolves it', async () => {
    const fixture = createTwoRoomCryptFixture();
    const res = await dfoTarget.compile(fixture);

    expect(res.summary.zeroSilentDrops).toBe(true);
    const manifest = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/manifest.json')!.bytes));
    expect(manifest.format).toBe('dfo-world/1');
    expect(manifest.yawOnlyRotation).toBe(true);

    const rotDiag = res.diagnostics.find((d) => d.code === 'DFO_SINGLE_AXIS_YAW_ONLY');
    expect(rotDiag).toBeDefined();
    expect(rotDiag?.remediation).toBeDefined();

    // Apply 1-click remediation and confirm DFO unsupported pitch/roll warning clears
    const fixedDoc = rotDiag!.remediation!.apply(fixture);
    const fixedRes = await dfoTarget.compile(fixedDoc);
    expect(fixedRes.diagnostics.some((d) => d.code === 'DFO_SINGLE_AXIS_YAW_ONLY')).toBe(false);
  });

  it('G2: preserves exact trigger delta (4.00 -> 12.50 m2), remediation clears delta, and 1,000-doc x 3-target fuzz has 0 silent drops', async () => {
    const fixture = createTwoRoomCryptFixture();
    const res = await bunnyfallTarget.compile(fixture);
    const trigEntry = res.ledger.find((e) => e.componentKind === 'trigger');
    expect(trigEntry).toBeDefined();
    expect(trigEntry?.areaToM2).toBe(4.0);
    expect(trigEntry?.areaFromM2).toBe(12.5);

    const trigDiag = res.diagnostics.find((d) => d.code === 'TRIGGER_FOOTPRINT_QUANTIZED');
    expect(trigDiag?.remediation).toBeDefined();
    const quantizedDoc = trigDiag!.remediation!.apply(fixture);
    const afterQuant = await bunnyfallTarget.compile(quantizedDoc);
    expect(afterQuant.diagnostics.some((d) => d.code === 'TRIGGER_FOOTPRINT_QUANTIZED')).toBe(false);

    const targets: TargetId[] = ['bunnyfall', 'dfu', 'dfo'];
    for (let i = 0; i < 1000; i++) {
      const fuzzed = makeFuzzedDocument(i + 1);
      expect(fuzzed.schema).toBe(AUTHORING_SCHEMA_VERSION);
      for (const t of targets) {
        const out = await TARGET_PROFILES[t].compile(fuzzed);
        expect(out.summary.zeroSilentDrops, `drop on seed ${i + 1} target ${t}`).toBe(true);
        expect(out.summary.accountedInputs).toBe(out.summary.totalInputs);
      }
    }
  }, 120000);

  it('G4: headless CLI supports compile, lint, and roundtrip across all targets and meets LOC budget', async () => {
    for (const target of ['bunnyfall', 'dfu', 'dfo'] as TargetId[]) {
      const comp = await runTargetsCli(['compile', '--target', target]);
      expect(comp.exitCode).toBe(0);
      const parsed = JSON.parse(comp.stdout);
      expect(parsed.target).toBe(target);
      expect(parsed.summary.zeroSilentDrops).toBe(true);

      const lint = await runTargetsCli(['lint', '--target', target]);
      expect(lint.exitCode).toBe(0);
    }

    const rt = await runTargetsCli(['roundtrip']);
    expect(rt.exitCode).toBe(0);
    expect(JSON.parse(rt.stdout).ok).toBe(true);

    // Authoring and compile logic budget: top-level core plus top-level targets. Classic codecs are budgeted
    // separately: core/src/classic in core.test.ts G1a, and the classic writers in targets/src/classic here.
    const countDir = (dir: string): number =>
      fs.readdirSync(dir, { withFileTypes: true }).reduce(
        (acc, ent) => (ent.isFile() && ent.name.endsWith('.ts') ? acc + fs.readFileSync(path.join(dir, ent.name), 'utf8').split('\n').length : acc),
        0,
      );
    const coreLoc = countDir(path.resolve(__dirname, '../../core/src'));
    const targetsLoc = countDir(path.resolve(__dirname, '../src'));
    const classicWritersLoc = countDir(path.resolve(__dirname, '../src/classic'));
    expect(coreLoc).toBeLessThanOrEqual(3800);
    expect(coreLoc + targetsLoc).toBeLessThanOrEqual(6800);
    expect(classicWritersLoc).toBeLessThanOrEqual(2400);
  });

  it('Phase 3A: lowers actionLink components into RDB ActionResource chains (Bunnyfall & DFU) and dfo/actions.json', async () => {
    const fixture = createTwoRoomCryptFixture();

    const bfRes = await bunnyfallTarget.compile(fixture);
    expect(bfRes.ledger.some((e) => e.componentKind === 'actionLink' && e.disposition === 'native')).toBe(true);
    const bfPatch = JSON.parse(decoder.decode(bfRes.files.find((f) => /^WorldDataPatches\/AST[0-9A-F]{6}00001\.RDB\.patch\.json$/.test(f.path))!.bytes));
    const entrySnap = fixture.blockSnapshots!['S0000001.RDB']!;
    const bfBlock = rebuildBlockPatch(bfPatch, rdbBlockToJson(snapshotToRdbBlockData(entrySnap), 'S0000001.RDB', 1054, entrySnap.bsaPosition ?? 0));
    const bfObjs = bfBlock.RdbBlock.ObjectRootList[0].RdbObjects as Array<{
      Position: number;
      Resources?: {
        ModelResource?: {
          TriggerFlag_StartingLock: number;
          ActionResource: { NextObjectIndex: number; NextObjectOffset: number; PreviousObjectOffset: number; Flags: number };
        };
      };
    }>;
    const bfSrc = bfObjs.find((o) => (o.Resources?.ModelResource?.ActionResource?.NextObjectIndex ?? -1) >= 0);
    expect(bfSrc).toBeDefined();
    const bfTgtIdx = bfSrc!.Resources!.ModelResource!.ActionResource.NextObjectIndex;
    expect(bfObjs[bfTgtIdx]?.Resources?.ModelResource?.ActionResource?.PreviousObjectOffset).toBe(bfSrc!.Position);

    const dfuFixture = structuredClone(fixture);
    dfuFixture.nodes['dfu-door'] = {
      id: 'dfu-door',
      parentId: 'room-b-shrine',
      name: 'DFU Door',
      kind: 'block',
      t: [58, 0, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 45001, description: 'DOR' }],
    };
    dfuFixture.nodes['dfu-lever'] = {
      id: 'dfu-lever',
      parentId: 'room-b-shrine',
      name: 'DFU Lever',
      kind: 'block',
      t: [56, 0, 12.8],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'archRef', modelId: 41100, description: 'LEV' },
        { kind: 'actionLink', triggerFlag: 0x02, actionFlag: 0x12, axis: 3, duration: 20, magnitude: 90, lockLevel: 0, targetNodeId: 'dfu-door', label: 'Open DFU Door' },
      ],
    };
    dfuFixture.children['room-b-shrine']!.push('dfu-door', 'dfu-lever');
    const dfuRes = await dfuTarget.compile(dfuFixture);
    expect(dfuRes.ledger.some((e) => e.nodeId === 'dfu-lever' && e.componentKind === 'actionLink' && e.disposition === 'native')).toBe(true);
    const dfuBlock = JSON.parse(decoder.decode(dfuRes.files.find((f) => /^WorldData\/NDFU[0-9A-F]{6}0001\.RDB\.json$/.test(f.path))!.bytes));
    const dfuObjs = dfuBlock.RdbBlock.ObjectRootList[0].RdbObjects as typeof bfObjs;
    const dfuSrc = dfuObjs.find((o) => (o.Resources?.ModelResource?.ActionResource?.NextObjectIndex ?? -1) >= 0);
    expect(dfuSrc).toBeDefined();
    const dfuTgtIdx = dfuSrc!.Resources!.ModelResource!.ActionResource.NextObjectIndex;
    expect(dfuObjs[dfuTgtIdx]?.Resources?.ModelResource?.ActionResource?.PreviousObjectOffset).toBe(dfuSrc!.Position);

    const dfoRes = await dfoTarget.compile(fixture);
    const dfoManifest = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/manifest.json')!.bytes));
    expect(dfoManifest.actionCount).toBeGreaterThanOrEqual(1);
    const dfoActions = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/actions.json')!.bytes));
    expect(Array.isArray(dfoActions)).toBe(true);
    expect(dfoActions.length).toBeGreaterThanOrEqual(1);
  });

  it('Phase 4A+4B: lowers encounter/loot/scenarioBeat and per-face faceTextures with zero DFU WorldData contamination', async () => {
    const fixture = createTwoRoomCryptFixture();
    const ped = fixture.nodes['room-b-pedestal']!;
    const prim = ped.components.find((c) => c.kind === 'prim')!;
    if (prim.kind === 'prim') {
      prim.faceTextures = { 0: [75, 3], 1: [119, 2] };
    }

    const bfRes = await bunnyfallTarget.compile(fixture);
    const bfScenFile = bfRes.files.find((f) => f.path === 'WorldData/scenario.json');
    expect(bfScenFile).toBeDefined();
    const bfScen = JSON.parse(decoder.decode(bfScenFile!.bytes));
    expect(bfScen.encounters.length).toBeGreaterThanOrEqual(1);
    expect(bfScen.loot.length).toBeGreaterThanOrEqual(1);
    expect(bfScen.beats.length).toBeGreaterThanOrEqual(2);

    const bfMeshes = bfRes.files.filter((f) => f.path.startsWith('Models/')).map((f) => JSON.parse(decoder.decode(f.bytes)));
    expect(
      bfMeshes.some(
        (m) =>
          Array.isArray(m.subMeshes) &&
          m.subMeshes.some((s: { textureArchive: number; textureRecord: number }) => s.textureArchive === 75 && s.textureRecord === 3) &&
          m.subMeshes.some((s: { textureArchive: number; textureRecord: number }) => s.textureArchive === 119 && s.textureRecord === 2),
      ),
    ).toBe(true);

    const dfuRes = await dfuTarget.compile(fixture);
    const dfuQuest = dfuRes.files.find((f) => f.path === 'Handoff/dfu-scenario-quest.txt');
    expect(dfuQuest).toBeDefined();
    expect(decoder.decode(dfuQuest!.bytes)).toContain('BEAT #1');
    for (const wf of dfuRes.files.filter((f) => f.path.startsWith('WorldData/'))) {
      const txt = decoder.decode(wf.bytes);
      expect(txt).not.toContain('bunnyfall');
      expect(txt).not.toContain('bfscenario');
    }

    const dfoRes = await dfoTarget.compile(fixture);
    const dfoManifest = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/manifest.json')!.bytes));
    expect(dfoManifest.encounterCount).toBeGreaterThanOrEqual(1);
    expect(dfoManifest.lootCount).toBeGreaterThanOrEqual(1);
    expect(dfoManifest.beatCount).toBeGreaterThanOrEqual(2);
    const dfoScen = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/scenario.json')!.bytes));
    expect(dfoScen.beats[0].order).toBe(1);
  });

  it('Wave B: compiles dungeonOnly mode, custom monsters, waypoint patrols, and hybrid ScriptRule across all 3 targets cleanly', async () => {
    const fixture = createTwoRoomCryptFixture();
    const ruleNode = fixture.nodes['room-b-shrine-rule'];
    if (ruleNode?.components[0]?.kind === 'scriptRule') {
      ruleNode.components[0].targetScripts = {
        dfu: 'public class ShrineCustomHook { public void OnInteract() {} }',
        dfo: 'script.onInteract("room-a-lever")',
      };
    }

    // Full Scenario mode compiles runtime patrols, scripts, and beats
    const bfFull = await bunnyfallTarget.compile(fixture);
    const bfRuntimeFile = bfFull.files.find((f) => f.path === 'Astrolabe/dungeon-runtime.json');
    expect(bfRuntimeFile).toBeDefined();
    const bfRuntime = JSON.parse(decoder.decode(bfRuntimeFile!.bytes));
    expect(bfRuntime.waypointPaths.length).toBeGreaterThanOrEqual(1);
    expect(bfRuntime.scriptRules.length).toBeGreaterThanOrEqual(1);
    expect(bfRuntime.customMonsters.length).toBeGreaterThanOrEqual(1);

    const dfuFull = await dfuTarget.compile(fixture);
    expect(dfuFull.files.some((f) => f.path === 'AstrolabeScripts/patrol-paths.json')).toBe(true);
    expect(dfuFull.files.some((f) => f.path === 'AstrolabeScripts/custom-encounters.json')).toBe(true);
    expect(dfuFull.files.some((f) => f.path === 'AstrolabeScripts/script-rules.json')).toBe(true);
    expect(dfuFull.files.some((f) => f.path === 'AstrolabeScripts/target-overrides.cs')).toBe(false);
    const scriptRulesJson = JSON.parse(decoder.decode(dfuFull.files.find((f) => f.path === 'AstrolabeScripts/script-rules.json')!.bytes));
    expect(scriptRulesJson.rules[0].inertTargetScript).toContain('ShrineCustomHook');

    // Dungeon Only mode omits scenario quest files while keeping dungeon geometry, patrols, and 0 drops
    fixture.authoringMode = 'dungeonOnly';
    for (const t of ['bunnyfall', 'dfu', 'dfo'] as TargetId[]) {
      const res = await TARGET_PROFILES[t].compile(fixture);
      expect(res.summary.zeroSilentDrops).toBe(true);
      expect(res.summary.accountedInputs).toBe(res.summary.totalInputs);
    }
    const bfDungeonOnly = await bunnyfallTarget.compile(fixture);
    expect(bfDungeonOnly.files.some((f) => f.path === 'WorldData/scenario.json')).toBe(false);
    expect(bfDungeonOnly.files.some((f) => f.path === 'Astrolabe/dungeon-runtime.json')).toBe(true);

    const dfuDungeonOnly = await dfuTarget.compile(fixture);
    expect(dfuDungeonOnly.files.some((f) => f.path === 'Handoff/dfu-scenario-quest.txt')).toBe(false);
    expect(dfuDungeonOnly.files.some((f) => f.path === 'AstrolabeScripts/patrol-paths.json')).toBe(true);

    const dfoDungeonOnly = await dfoTarget.compile(fixture);
    const dfoScen = JSON.parse(decoder.decode(dfoDungeonOnly.files.find((f) => f.path === 'dfo/scenario.json')!.bytes));
    expect(dfoScen.beats.length).toBe(0);
    expect(dfoDungeonOnly.files.some((f) => f.path === 'dfo/scripts.json')).toBe(true);
  });
});
