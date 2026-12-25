import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore } from '@astrolabe/core';
import { buildDungeonFromPrompt } from '../src/studio/promptBuilder.ts';

describe('a prompt for a knight', () => {
  it('spawns the Knight enemy, not the Warrior', () => {
    const store = new ProjectStore(createBlankDungeonDocument());
    buildDungeonFromPrompt(store, 'a knight crypt');
    expect(JSON.stringify(store.snapshot)).toContain('"enemyId":145');
  });
});
