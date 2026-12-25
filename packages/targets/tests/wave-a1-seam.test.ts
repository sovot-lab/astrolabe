import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, migrateDocumentToV4 } from '@astrolabe/core';
import { dfoTarget, dfuTarget, locationJson, stageToProjectDungeon } from '@astrolabe/targets';

const decoder = new TextDecoder();

describe('Wave A1: multi-target seam lock', () => {
  it('ensures stageToProjectDungeon and DFU emit valid .RMB entrances instead of .RDB filenames', () => {
    const doc = createTwoRoomCryptFixture();
    const pd = stageToProjectDungeon(doc);
    expect(pd.entrance.endsWith('.RMB')).toBe(true);

    const loc = locationJson(pd, doc.stage.worldClimate, 0);
    expect(loc.Exterior.ExteriorData.BlockNames[0]!.endsWith('.RMB')).toBe(true);
  });

  it('emits DFU location with .RMB entrance and populates dfo/location.json with gridCell entries', async () => {
    const doc = createTwoRoomCryptFixture();
    const dfuRes = await dfuTarget.compile(doc);
    const dfuLocFile = dfuRes.files.find((f) => f.path.includes('locationnew-dfu-'))!;
    const dfuLoc = JSON.parse(decoder.decode(dfuLocFile.bytes));
    expect(dfuLoc.Exterior.ExteriorData.BlockNames[0].endsWith('.RMB')).toBe(true);

    const dfoRes = await dfoTarget.compile(doc);
    const dfoLoc = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/location.json')!.bytes));
    expect(Array.isArray(dfoLoc.cells)).toBe(true);
    expect(dfoLoc.cells.length).toBeGreaterThanOrEqual(1);
    expect(dfoLoc.entrance.endsWith('.RMB')).toBe(true);
  });

  it('migrates the default fixture into a single-stage v4 project', () => {
    expect(migrateDocumentToV4(createTwoRoomCryptFixture()).stageOrder.length).toBe(1);
  });
});
