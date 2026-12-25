import { describe, expect, it } from 'vitest';
import { type ClassicBsa, type ProjectStore } from '@astrolabe/core';
import { TARGET_PROFILES } from '@astrolabe/targets';
import { AstrolabeAgentEngine } from '../src/index.ts';
import { syntheticBsa, syntheticRdb } from './support/syntheticBsa.ts';

const blocks = (): ClassicBsa => syntheticBsa({ 'N0000001.RDB': syntheticRdb() });

describe('mcp-9 replacing a stage with another dungeon', () => {
  it.each([
    ['open_classic_dungeon', { blockNames: ['N0000001.RDB'] }],
    ['build_multipart_dungeon', { rooms: 2 }],
    ['open_classic_block', { blockName: 'N0000001.RDB' }],
  ])('%s drops the old quest override and takes the dungeon kind', async (tool, args) => {
    const engine = new AstrolabeAgentEngine({ blocksBsa: blocks() });
    const store = engine.projectStore;
    const stage = store.createStage({ id: 'field', name: 'Field', kind: 'outdoor_parcel' });
    await engine.callTool('set_dfu_qrc_override', { source: 'Quest: OLDQUEST\n' });
    await engine.callTool(tool, args);
    const after = store.snapshot.stages[stage.id]!;
    expect(after.qrcOverride).toBeUndefined();
    expect(after.kind).toBe('dungeon');
    expect(after.name).toBe(after.metadata.name);
    expect(after.name).not.toBe('Field');

    store.undo();
    expect(store.snapshot.stages[stage.id]).toMatchObject({ kind: 'outdoor_parcel', name: 'Field', qrcOverride: 'Quest: OLDQUEST\n' });
  });
});

describe('targets-12 generated rooms export as custom cells', () => {
  const unexported = async (store: ProjectStore): Promise<string[]> => {
    const out: string[] = [];
    for (const target of ['dfu', 'bunnyfall'] as const) {
      const res = await TARGET_PROFILES[target].compile(store.snapshot, { stageId: store.currentStageId, assetMode: store.assetMode });
      out.push(...res.diagnostics.filter((d) => d.code === 'OBJECT_OUTSIDE_CELLS').map((d) => `${target}:${d.message}`));
    }
    return out;
  };

  it('build_multipart_dungeon keeps the first room', async () => {
    const engine = new AstrolabeAgentEngine();
    await engine.callTool('build_multipart_dungeon', { rooms: 3 });
    expect(await unexported(engine.projectStore)).toEqual([]);
  });
});
