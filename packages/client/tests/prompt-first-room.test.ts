import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore } from '@astrolabe/core';
import { TARGET_PROFILES } from '@astrolabe/targets';
import { buildDungeonFromPrompt } from '../src/studio/promptBuilder.ts';

describe('targets-12 prompt builder without BLOCKS.BSA', () => {
  it('exports every room, the first one included', async () => {
    const store = new ProjectStore(createBlankDungeonDocument());
    buildDungeonFromPrompt(store, 'Build a 3-room crypt dungeon');
    for (const target of ['dfu', 'bunnyfall'] as const) {
      const res = await TARGET_PROFILES[target].compile(store.snapshot, { stageId: store.currentStageId, assetMode: store.assetMode });
      expect(res.diagnostics.filter((d) => d.code === 'OBJECT_OUTSIDE_CELLS').map((d) => d.message), target).toEqual([]);
    }
  });
});
