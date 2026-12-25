import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AUTHORING_SCHEMA_VERSION_V4,
  canonicalJsonSha256,
  ClassicBsa,
  createDocumentFromClassicDungeon,
  createTwoRoomCryptFixture,
  packAstrolabeProjectV4,
  ProjectStore,
  sha256Hex,
  unpackAstrolabeProjectV4,
} from '@astrolabe/core';
import {
  addModelSlotToSnapshot,
  bunnyfallTarget,
  dfoTarget,
  dfuTarget,
  flattenDocumentInputs,
  summarizeLedger,
} from '@astrolabe/targets';
import {
  BLOCKS_BSA_PATH,
  HAS_BLOCKS_BSA,
  HAS_BUNNYFALL,
  HAS_WOODCROFT,
  importBunnyfall,
  WOODCROFT_ARCHIVE,
} from './localFixtures.ts';

const decoder = new TextDecoder();

describe('Wave 1 integrity: v4 archive integrity, per-occurrence forking, ledger checks, and exit/action parity', () => {
  it.skipIf(!HAS_WOODCROFT)('reads the v4 Woodcroft .astrolabe archive and preserves referenced blobs across repack', async () => {
    const archiveBytes = new Uint8Array(fs.readFileSync(WOODCROFT_ARCHIVE));
    const { project } = await unpackAstrolabeProjectV4(archiveBytes);
    expect(project.schema).toBe(AUTHORING_SCHEMA_VERSION_V4);
    expect(project.stages[project.entryStageId]!.blockSnapshots).toBeDefined();

    // A referenced blob survives repack; an unreferenced one is dropped.
    const notes = new Uint8Array([1, 2, 3, 4]);
    const notesHash = await sha256Hex(notes);
    project.assets[notesHash] = { hash: notesHash, kind: 'binary', byteLength: notes.byteLength, label: 'notes.bin' };
    const packedWithBlob = await packAstrolabeProjectV4(project, { [notesHash]: notes, stray: new Uint8Array([9]) });
    const reopened = await unpackAstrolabeProjectV4(packedWithBlob);
    expect([...(reopened.blobs.get(notesHash) ?? [])]).toEqual([1, 2, 3, 4]);
    expect(reopened.blobs.keys()).toEqual([notesHash]);
  });

  it.skipIf(!HAS_BLOCKS_BSA)('forks only the edited B0000006.RDB cell when the block occurs twice', async () => {
    // Build a 2x occurrence of B0000006.RDB alongside N0000004.RDB and edit ONLY cell-1.
    const bsaBytes = new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH));
    const bsa = ClassicBsa.fromBytes(bsaBytes);

    const doc = createDocumentFromClassicDungeon(
      bsa,
      { name: 'Duplicate Cell Proof', regionIndex: 17, locationIndex: 18776 },
      [
        { x: 0, z: 0, blockName: 'N0000004.RDB', isStartingBlock: true },
        { x: 0, z: -1, blockName: 'B0000006.RDB', isStartingBlock: false },
        { x: 1, z: -1, blockName: 'B0000006.RDB', isStartingBlock: false },
      ],
    );

    const editedCellId = 'cell-1-b0000006';
    doc.nodes['dup-cell-prop'] = {
      id: 'dup-cell-prop',
      parentId: editedCellId,
      name: 'Unique Edited Prop',
      kind: 'pin',
      t: [25.6, 0, -25.6],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 41118, description: 'ANV' }],
    };
    doc.children[editedCellId]!.push('dup-cell-prop');

    const bf = await bunnyfallTarget.compile(doc, { blocksBsa: bsa });
    expect(bf.summary.zeroSilentDrops).toBe(true);
    // Neither vanilla block name may be overwritten in WorldDataPatches/.
    expect(bf.files.some((f) => f.path === 'WorldDataPatches/B0000006.RDB.patch.json')).toBe(false);
    const patchFile = bf.files.find((f) => /^WorldDataPatches\/AST[0-9A-F]{6}00001\.RDB\.patch\.json$/.test(f.path));
    expect(patchFile).toBeDefined();

    if (HAS_BUNNYFALL) {
      const { BlocksFile } = await importBunnyfall('src/formats/blocksFile.js');
      const { rebuildWorldDataPatch: bfRebuildWorldDataPatch } = await importBunnyfall('src/formats/worldDataPatch.js');
      const bfBlocksFile = new BlocksFile();
      expect(bfBlocksFile.load(bsaBytes)).toBe(true);
      const patchJson = JSON.parse(decoder.decode(patchFile!.bytes));
      const rebuilt = bfRebuildWorldDataPatch(patchJson, bfBlocksFile);
      expect(await canonicalJsonSha256(rebuilt)).toBe(patchJson.sha256);
    }

    const locFile = bf.files.find((f) => f.path.includes('locationnew-bunnyfall-'))!;
    const loc = JSON.parse(decoder.decode(locFile.bytes));
    expect(loc.Dungeon.Blocks.map((b: { BlockName: string }) => b.BlockName)).toEqual([
      'N0000004.RDB',
      expect.stringMatching(/^AST[0-9A-F]{6}00001\.RDB$/),
      'B0000006.RDB',
    ]);

    const dfu = await dfuTarget.compile(doc, { blocksBsa: bsa });
    expect(dfu.files.some((f) => f.path === 'WorldData/B0000006.RDB.json')).toBe(false);
    expect(dfu.files.some((f) => /^WorldData\/AST[0-9A-F]{6}00001\.RDB\.json$/.test(f.path))).toBe(true);
  });

  it('rejects duplicate ledger entries and flags cross-block links, non-unit scale, and full modelRefs', async () => {
    const fixture = createTwoRoomCryptFixture();
    const inputs = flattenDocumentInputs(fixture);
    const res = await bunnyfallTarget.compile(fixture);
    expect(res.summary.zeroSilentDrops).toBe(true);
    expect(res.summary.runtimeRequiredCount).toBeGreaterThan(0);

    // Duplicate an entry while dropping the last entry so length matches but identity fails.
    const tamperedLedger = [...res.ledger];
    tamperedLedger[tamperedLedger.length - 1] = tamperedLedger[0]!;
    expect(summarizeLedger(inputs, tamperedLedger).zeroSilentDrops).toBe(false);

    // Cross-block actionLink + non-unit archRef scale must warn and mark runtimeRequired.
    fixture.nodes['room-b-scaled-prop'] = {
      id: 'room-b-scaled-prop',
      parentId: 'room-b-shrine',
      name: 'Scaled Organ',
      kind: 'pin',
      t: [33, 0, 12],
      r: [0, 0, 0],
      s: [1.5, 1.5, 1.5],
      components: [
        { kind: 'archRef', modelId: 41120, description: 'ORG' },
        {
          kind: 'actionLink',
          triggerFlag: 1,
          actionFlag: 0x08,
          axis: 2,
          duration: 15,
          magnitude: 45,
          targetNodeId: 'room-a-exit',
        },
      ],
    };
    fixture.children['room-b-shrine']!.push('room-b-scaled-prop');

    const crossRes = await bunnyfallTarget.compile(fixture);
    expect(crossRes.diagnostics.some((d) => d.code === 'NON_NATIVE_CLASSIC_SCALE')).toBe(true);
    expect(crossRes.diagnostics.some((d) => d.code === 'CROSS_BLOCK_ACTION_LINK')).toBe(true);
    expect(
      crossRes.ledger.some((e) => e.nodeId === 'room-b-scaled-prop' && e.runtimeRequired === true),
    ).toBe(true);

    // Full 750-slot modelRefs must return -1 without overwriting slot 0.
    const fullRefs = Array.from({ length: 750 }, (_, i) => ({
      modelId: String(41000 + i),
      modelIdNum: 41000 + i,
      description: 'ARC',
    }));
    const slot0Before = { ...fullRefs[0]! };
    expect(addModelSlotToSnapshot({ modelRefs: fullRefs }, 99999, 'TST')).toBe(-1);
    expect(fullRefs[0]).toEqual(slot0Before);

    // ProjectStore structural sharing preserves untouched nodes and blockSnapshots by reference.
    const store = new ProjectStore(fixture);
    const beforeDoc = store.activeDoc;
    const untouchedBefore = beforeDoc.nodes['room-b-pedestal'];
    store.updateNode('room-b-shrine-light', { t: [32, 3, 12] }, 'Move light', { origin: 'agent' });
    expect(store.activeDoc.blockSnapshots).toBe(beforeDoc.blockSnapshots);
    expect(store.activeDoc.nodes['room-b-pedestal']).toBe(untouchedBefore);
    expect(store.getHistoryEntries().at(-1)?.origin).toBe('agent');
  });

  it.skipIf(!HAS_BUNNYFALL)('emits the exit DOR model and same-block lever action that the Bunnyfall rebuild resolves', async () => {
    const { rebuildWorldDataPatch: bfRebuildWorldDataPatch } = await importBunnyfall('src/formats/worldDataPatch.js');
    // Exit component must emit ARCH3D #70300 (DOR) and same-block lever->door sets target Flags/ActionOffset.
    const doc = createTwoRoomCryptFixture();
    doc.nodes['room-a-door-target'] = {
      id: 'room-a-door-target',
      parentId: 'room-a-entry',
      name: 'Room A Action Door',
      kind: 'pin',
      t: [18, 0, 14],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'archRef', modelId: 55003, description: 'DOR' }],
    };
    doc.nodes['room-a-switch'] = {
      id: 'room-a-switch',
      parentId: 'room-a-entry',
      name: 'Room A Switch',
      kind: 'pin',
      t: [16, 0, 14],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        { kind: 'archRef', modelId: 41118, description: 'ANV' },
        { kind: 'actionLink', triggerFlag: 1, actionFlag: 0x08, axis: 2, duration: 20, magnitude: 90, targetNodeId: 'room-a-door-target' },
      ],
    };
    doc.children['room-a-entry']!.push('room-a-door-target', 'room-a-switch');

    const bfDoor = await bunnyfallTarget.compile(doc);
    const astPatch = JSON.parse(
      decoder.decode(bfDoor.files.find((f) => /^WorldDataPatches\/AST[0-9A-F]{6}00001\.RDB\.patch\.json$/.test(f.path))!.bytes),
    );
    const s1Snapshot = doc.blockSnapshots!['S0000001.RDB'];
    expect(s1Snapshot).toBeDefined();
    const { rdbBlockToJson } = await import('@astrolabe/targets');
    const astJson = bfRebuildWorldDataPatch(astPatch, {
      getBlockName: () => 'S0000001.RDB',
      readClassicBlock: () => {
        const j = rdbBlockToJson(s1Snapshot as never, 'S0000001.RDB', 1054, 0);
        return {
          position: 0,
          index: 1054,
          name: 'S0000001.RDB',
          type: 2,
          rdbBlock: {
            modelReferenceList: j.RdbBlock.ModelReferenceList.map((m) => ({
              modelId: m.ModelId,
              modelIdNum: m.ModelIdNum,
              description: m.Description,
            })),
            objectRootList: j.RdbBlock.ObjectRootList.map((g) => ({
              rdbObjects: g.RdbObjects
                ? g.RdbObjects.map((o) => ({
                    position: o.Position,
                    index: o.Index,
                    xPos: o.XPos,
                    yPos: o.YPos,
                    zPos: o.ZPos,
                    type: o.Type === 'Model' ? 1 : o.Type === 'Light' ? 2 : 3,
                    resources: {
                      modelResource: o.Resources.ModelResource
                        ? {
                            xRotation: o.Resources.ModelResource.XRotation,
                            yRotation: o.Resources.ModelResource.YRotation,
                            zRotation: o.Resources.ModelResource.ZRotation,
                            modelIndex: o.Resources.ModelResource.ModelIndex,
                            triggerFlagStartingLock: o.Resources.ModelResource.TriggerFlag_StartingLock,
                            soundIndex: o.Resources.ModelResource.SoundIndex,
                            actionOffset: o.Resources.ModelResource.ActionResource.Position,
                            actionResource: {
                              position: o.Resources.ModelResource.ActionResource.Position,
                              axis: o.Resources.ModelResource.ActionResource.Axis,
                              duration: o.Resources.ModelResource.ActionResource.Duration,
                              magnitude: o.Resources.ModelResource.ActionResource.Magnitude,
                              nextObjectOffset: o.Resources.ModelResource.ActionResource.NextObjectOffset,
                              previousObjectOffset: o.Resources.ModelResource.ActionResource.PreviousObjectOffset,
                              nextObjectIndex: o.Resources.ModelResource.ActionResource.NextObjectIndex,
                              flags: o.Resources.ModelResource.ActionResource.Flags,
                            },
                          }
                        : undefined,
                      lightResource: o.Resources.LightResource
                        ? {
                            unknown1: o.Resources.LightResource.Unknown1,
                            unknown2: o.Resources.LightResource.Unknown2,
                            radius: o.Resources.LightResource.Radius,
                          }
                        : undefined,
                      flatResource: o.Resources.FlatResource
                        ? {
                            position: o.Resources.FlatResource.Position,
                            textureArchive: o.Resources.FlatResource.TextureArchive,
                            textureRecord: o.Resources.FlatResource.TextureRecord,
                            flags: o.Resources.FlatResource.Flags,
                            magnitude: o.Resources.FlatResource.Magnitude,
                            soundIndex: o.Resources.FlatResource.SoundIndex,
                            factionOrMobileId: o.Resources.FlatResource.FactionOrMobileId,
                            nextObjectOffset: o.Resources.FlatResource.NextObjectOffset,
                            action: o.Resources.FlatResource.Action,
                          }
                        : undefined,
                    },
                  }))
                : null,
            })),
          },
        };
      },
    });
    const modelRefs = astJson.RdbBlock.ModelReferenceList as Array<{ ModelIdNum: number }>;
    expect(modelRefs.some((m) => m.ModelIdNum === 70300)).toBe(true);
    const doorSlot = modelRefs.findIndex((m) => m.ModelIdNum === 55003);
    const objs = astJson.RdbBlock.ObjectRootList[0].RdbObjects as Array<{
      Type: string;
      Resources?: { ModelResource?: { ModelIndex: number; ActionResource: { Flags: number; PreviousObjectOffset: number } } };
    }>;
    const doorObj = objs.find((o) => o.Type === 'Model' && o.Resources?.ModelResource?.ModelIndex === doorSlot);
    expect(doorObj?.Resources?.ModelResource?.ActionResource.Flags).not.toBe(0);
    expect(doorObj?.Resources?.ModelResource?.ActionResource.PreviousObjectOffset).toBeGreaterThan(0);
  });
});

describe('slim saves without block snapshots', () => {
  it('compiles on every target and reports the missing snapshot instead of throwing', async () => {
    const doc = createTwoRoomCryptFixture();
    delete doc.blockSnapshots;
    const dfu = await dfuTarget.compile(doc);
    expect(dfu.diagnostics.some((d) => d.code === 'DFU_MISSING_BLOCK_SNAPSHOT')).toBe(true);
    const bf = await bunnyfallTarget.compile(doc, { versionGate: 'main' });
    expect(bf.diagnostics.some((d) => d.code === 'BUNNYFALL_MISSING_BLOCK_SNAPSHOT')).toBe(true);
    const dfo = await dfoTarget.compile(doc);
    expect(dfo.summary.zeroSilentDrops).toBe(true);
  });
});
