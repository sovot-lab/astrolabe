import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type DocComponent } from '@astrolabe/core';
import { dfuTarget } from '@astrolabe/targets';
import { addNode, json, objects, text } from './p1ExportHelper.ts';

const foes = (count: number) => ({ kind: 'encounter', enemyId: 1, enemyName: 'Crypt Imp', count, levelTier: 2 }) as DocComponent;
const markers = (res: Awaited<ReturnType<typeof dfuTarget.compile>>) =>
  objects(res).filter((o) => o.Resources?.FlatResource?.TextureArchive === 199 && o.Resources.FlatResource.TextureRecord === 16 && o.Resources.FlatResource.FactionOrMobileId === 1);

describe('DFU encounter counts', () => {
  it('writes one monster marker for each foe, at distinct positions', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'imps', [foes(3)]);
    const found = markers(await dfuTarget.compile(doc));
    expect(found).toHaveLength(3);
    expect(new Set(found.map((o) => `${o.XPos},${o.ZPos}`)).size).toBe(3);
  });

  it('caps a very large count and says so', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'imps', [foes(1000)]);
    const res = await dfuTarget.compile(doc);
    expect(markers(res)).toHaveLength(25);
    expect(res.diagnostics.filter((d) => d.nodeId === 'imps').map((d) => d.code)).toContain('ENCOUNTER_COUNT_CAPPED');
  });
});

const models = (res: Awaited<ReturnType<typeof dfuTarget.compile>>) =>
  res.files.filter((f) => /\.RDB\.json$/.test(f.path)).flatMap((f) => JSON.parse(text(f.bytes)).RdbBlock.ModelReferenceList.map((m: any) => m.ModelIdNum));
const relay = (triggerFlag: number) => ({ kind: 'actionLink', triggerFlag, actionFlag: 0x12, axis: 3, duration: 20, magnitude: 90 }) as DocComponent;

describe('DFU triggers and standalone action links place no visible door', () => {
  it('records a trigger volume in the sidecar only and says it needs the companion mod', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'plate', [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: {} } as DocComponent]);
    const res = await dfuTarget.compile(doc);
    expect(models(res)).not.toContain(72100);
    expect(json(res, 'AstrolabeScripts/triggers.json').triggers.map((t: any) => t.nodeId)).toContain('plate');
    const row = res.ledger.find((e) => e.nodeId === 'plate')!;
    expect(row).toMatchObject({ disposition: 'adapted', runtimeRequired: true });
    expect(row.outputPaths).toEqual(['AstrolabeScripts/triggers.json']);
    expect(res.diagnostics.filter((d) => d.nodeId === 'plate').map((d) => d.code)).toContain('TRIGGER_NOT_PLACED');
  });

  it('places a clickable action link as a hidden editor flat that keeps its chain', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'door', [{ kind: 'archRef', modelId: 55000, description: 'DOR' } as DocComponent], [8, 0, 4]);
    addNode(doc, 'relay', [{ ...relay(2), targetNodeId: 'door' } as DocComponent]);
    const res = await dfuTarget.compile(doc);
    expect(models(res)).not.toContain(72100);
    const flat = objects(res).find((o) => o.Resources?.FlatResource?.TextureArchive === 199 && o.Resources.FlatResource.Action === 0x12 && o.Resources.FlatResource.SoundIndex === 0);
    expect(flat.Resources.FlatResource.Flags).toBe(2);
    expect(flat.Resources.FlatResource.NextObjectOffset).toBeGreaterThan(0);
    expect(res.diagnostics.map((d) => d.code)).not.toContain('ACTION_TRIGGER_NEEDS_MODEL');
  });

  it('keeps the brick door for a walk trigger and says it is visible', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'relay', [relay(1)]);
    const res = await dfuTarget.compile(doc);
    expect(models(res)).toContain(72100);
    expect(res.diagnostics.filter((d) => d.nodeId === 'relay').map((d) => d.code)).toContain('ACTION_VISIBLE_DOOR');
    expect(res.ledger.find((e) => e.nodeId === 'relay')!.reason).toContain('brick door');
  });

  it('warns when the trigger type cannot fire at all', async () => {
    const doc = createTwoRoomCryptFixture();
    addNode(doc, 'relay', [relay(10)]);
    const res = await dfuTarget.compile(doc);
    expect(res.diagnostics.filter((d) => d.nodeId === 'relay').map((d) => d.code)).toContain('ACTION_TRIGGER_NEEDS_MODEL');
  });
});
