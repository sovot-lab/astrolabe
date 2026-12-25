import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ClassicBsa,
  parseRmbBlock,
  RMB_AUTOMAP_BYTES,
  rmbHasInterior,
} from '@astrolabe/core';
import { summarizeRmbBlock, writeRmbBlock } from './support/rmbWriter.ts';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const BLOCKS_BSA_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'BLOCKS.BSA') : '';

describe('Wave A1: classic .RMB binary corpus parse and byte-exact round-trip', () => {
  it('bounds-checks truncated or corrupted .RMB buffers safely', () => {
    expect(() => parseRmbBlock(new Uint8Array(100), 'TRUNC.RMB')).toThrow(/bounds/i);
    const bad = new Uint8Array(6776);
    bad[0] = 1;
    // Block data size points beyond end of buffer
    new DataView(bad.buffer).setInt32(3 + 32 * 20 + 32 * 26 + 32 * 4, 200, true);
    expect(() => parseRmbBlock(bad, 'OVERFLOW.RMB')).toThrow(/bounds/i);
  });

  it('decodes all 920 .RMB blocks from BLOCKS.BSA, preserves PALAAA01 door 5, and round-trips byte-for-byte', () => {
    if (!BLOCKS_BSA_PATH || !fs.existsSync(BLOCKS_BSA_PATH)) return;
    const bsa = ClassicBsa.fromBytes(new Uint8Array(fs.readFileSync(BLOCKS_BSA_PATH)));

    let rmbCount = 0;
    let subRecords = 0;
    let paddedSubRecords = 0;
    let nonEmptyInteriors = 0;
    let emptyInteriors = 0;
    let exteriorModels = 0;
    let interiorModels = 0;
    let miscModels = 0;
    let miscFlats = 0;
    let exteriorDoors = 0;
    let interiorDoors = 0;
    let interiorPeople = 0;
    let section3Records = 0;
    let sceneryTilesPresent = 0;
    let randomGroundTiles = 0;
    let palaDoor5Index = -1;

    for (let i = 0; i < bsa.count; i++) {
      const entry = bsa.entries[i]!;
      if (!entry.name.toUpperCase().endsWith('.RMB')) continue;
      rmbCount++;
      const raw = bsa.record(i);
      const parsed = parseRmbBlock(raw, entry.name);
      expect(parsed.fldHeader.autoMapData.length).toBe(RMB_AUTOMAP_BYTES);

      const sum = summarizeRmbBlock(parsed);
      subRecords += sum.buildingCount;
      nonEmptyInteriors += sum.nonEmptyInteriors;
      emptyInteriors += sum.emptyInteriors;
      exteriorModels += sum.exteriorModelCount;
      interiorModels += sum.interiorModelCount;
      miscModels += sum.miscModelCount;
      miscFlats += sum.miscFlatCount;
      interiorDoors += sum.interiorDoorCount;
      interiorPeople += sum.interiorPeopleCount;
      section3Records += sum.section3Count;

      for (const sub of parsed.subRecords) {
        if (sub.trailingPad.length > 0) paddedSubRecords++;
        exteriorDoors += sub.exterior.blockDoorRecords.length;
        expect(rmbHasInterior(sub)).toBe(sub.interior.header.num3dObjectRecords > 0);
      }
      for (let x = 0; x < 16; x++) {
        for (let y = 0; y < 16; y++) {
          if (parsed.fldHeader.groundData.groundScenery[x]![y]!.tileBitfield < 255) sceneryTilesPresent++;
          if (parsed.fldHeader.groundData.groundTiles[x]![y]!.textureRecord >= 56) randomGroundTiles++;
        }
      }

      if (entry.name.toUpperCase() === 'PALAAA01.RMB') {
        palaDoor5Index = parsed.subRecords[0]?.interior.blockDoorRecords[5]?.doorModelIndex ?? -1;
      }

      const rewritten = writeRmbBlock(parsed);
      expect(rewritten.length, `length mismatch on ${entry.name}`).toBe(raw.length);
      expect(Buffer.compare(rewritten, raw), `byte mismatch on ${entry.name}`).toBe(0);
    }

    expect(rmbCount).toBe(920);
    expect(subRecords).toBe(9005);
    expect(paddedSubRecords).toBe(5549);
    expect(nonEmptyInteriors).toBe(6832);
    expect(emptyInteriors).toBe(2173);
    expect(exteriorModels + interiorModels).toBe(236250);
    expect(exteriorModels).toBe(9982);
    expect(interiorModels).toBe(226268);
    expect(miscModels).toBe(9153);
    expect(miscFlats).toBe(11732);
    expect(exteriorDoors).toBe(0);
    expect(interiorDoors).toBe(25922);
    expect(interiorPeople).toBe(14174);
    expect(section3Records).toBe(173147);
    expect(sceneryTilesPresent).toBe(15054);
    expect(randomGroundTiles).toBe(5383);
    expect(palaDoor5Index).toBe(2);
  });
});
