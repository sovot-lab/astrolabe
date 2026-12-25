import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, type DocComponent } from '@astrolabe/core';
import { bunnyfallTarget } from '@astrolabe/targets';
import { addNode, json, text } from './p1ExportHelper.ts';

const prim = { kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 75, textureRecord: 3 } as DocComponent;
const trigger = { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: {} } as DocComponent;

function manyShapes() {
  const doc = createTwoRoomCryptFixture();
  for (let i = 0; i < 100; i++) addNode(doc, `p${i}`, [prim]);
  addNode(doc, 'plate', [trigger]);
  addNode(doc, 'relay', [{ kind: 'actionLink', triggerFlag: 2, actionFlag: 0x12, axis: 3, duration: 20, magnitude: 90 } as DocComponent]);
  return doc;
}

const modelIds = (paths: string[]) => paths.flatMap((p) => /^Models\/(\d+)\.json$/.exec(p)?.[1] ?? []).map(Number);
const refs = (files: { path: string; bytes: Uint8Array }[], tag: string) =>
  files.filter((f) => /RDB/.test(f.path)).flatMap((f) => [...text(f.bytes).matchAll(new RegExp(`"ModelIdNum":\\s*(\\d+),\\s*"Description":\\s*"${tag}"`, 'g'))].map((m) => Number(m[1])));

describe('Bunnyfall custom model ids', () => {
  it('never gives a custom shape the trigger or action placeholder id', async () => {
    const res = await bunnyfallTarget.compile(manyShapes());
    const ids = modelIds(res.files.map((f) => f.path));
    const placeholders = [...refs(res.files, 'TRG'), ...refs(res.files, 'ACT')];
    expect(placeholders.length).toBeGreaterThan(0);
    for (const id of placeholders) expect(ids).not.toContain(id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('offsets custom and placeholder ids by the mod id range', async () => {
    const res = await bunnyfallTarget.compile(manyShapes(), { idRange: 3 });
    const ids = [...modelIds(res.files.map((f) => f.path)), ...refs(res.files, 'TRG'), ...refs(res.files, 'ACT')];
    expect(Math.min(...ids)).toBeGreaterThan(7_030_001);
    expect(Math.max(...ids)).toBeLessThan(7_040_000);
    expect(json(res, 'Models/7030002.json').id).toBe(7030002);
  });
});
