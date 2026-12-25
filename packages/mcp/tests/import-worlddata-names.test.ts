import { expect, it } from 'vitest';
import { rdbBlockToJson } from '@astrolabe/targets';
import { AstrolabeAgentEngine } from '../src/index.ts';

const block = (x: number) => rdbBlockToJson({
  width: 1, height: 1, modelRefs: [],
  roots: [{ offset: 0, objects: [{ position: 0, index: 0, x, y: 0, z: 400, type: 'Light', light: { unknown1: 0, unknown2: 0, radius: 200 } }] }],
}, 'N0000004.RDB', 4, 0);

it('inserting two files with the same block name keeps a separate source block for each', async () => {
  const engine = new AstrolabeAgentEngine();
  for (const x of [400, 800]) await engine.callTool('import_worlddata_json', { json: JSON.stringify(block(x)), filename: 'N0000004.RDB.json', mode: 'insert' });
  const doc = engine.projectStore.activeDoc;
  const pins = Object.values(doc.nodes).flatMap((n) => n.components.filter((c) => c.kind === 'classicPin' && c.rootIndex >= 0));
  const xs = pins.map((p) => (p.kind === 'classicPin' ? doc.blockSnapshots?.[p.snapshotKey ?? '']?.roots[0]?.objects[0]?.x : undefined));
  expect(xs).toEqual([400, 800]);
});
