import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore } from '@astrolabe/core';
import { generateDfuQrcQuest, TARGET_PROFILES, validateDfuQrcSource } from '../src/index.ts';

function buildQuestNpcProject() {
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'Bell Tower' }));
  store.transact('seed dialogue NPC and beats', (draft) => {
    draft.nodes['npc-1'] = {
      id: 'npc-1',
      parentId: null,
      name: 'Keeper Soren',
      kind: 'flat',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'flat',
          textureArchive: 184,
          textureRecord: 2,
          npcProfile: {
            name: 'Keeper Soren',
            lines: ['Mind the cracked stairs.'],
            dialogueNodes: [
              {
                id: 'root',
                text: 'Do you bear the seal?',
                choices: [
                  { label: 'Show seal', whenKeyId: 'tower-seal', grantKeyId: 'belfry-key' },
                  { label: 'Not yet' },
                ],
              },
            ],
          },
        },
      ],
    };
    draft.nodes['beat-a'] = {
      id: 'beat-a',
      parentId: null,
      name: 'Beat A',
      kind: 'scenario',
      t: [1, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Enter Tower', text: 'Climb to the belfry.' }],
    };
    draft.rootOrder.push('npc-1', 'beat-a');
    draft.children['npc-1'] = [];
    draft.children['beat-a'] = [];
  });
  return store.snapshot;
}

describe('P2.3 dialogueNodes export and DFU QBN log step parity', () => {
  it('exports dialogueNodes across bunnyfall, dfo, and dfu while preserving lines[]', async () => {
    const project = buildQuestNpcProject();
    const dec = new TextDecoder('utf-8');

    const bf = await TARGET_PROFILES.bunnyfall.compile(project);
    const bfJson = JSON.parse(dec.decode(bf.files.find((f) => f.path.endsWith('dungeon-runtime.json'))?.bytes ?? bf.files.find((f) => f.path.endsWith('.json'))!.bytes));
    const bfHasTree = JSON.stringify(bfJson).includes('Do you bear the seal?') || bf.files.some((f) => dec.decode(f.bytes).includes('Do you bear the seal?'));
    expect(bfHasTree).toBe(true);

    const dfo = await TARGET_PROFILES.dfo.compile(project);
    const dfoScripts = JSON.parse(dec.decode(dfo.files.find((f) => f.path.endsWith('scripts.json'))!.bytes));
    expect(dfoScripts.npcs[0].lines).toEqual(['Mind the cracked stairs.']);
    expect(dfoScripts.npcs[0].dialogueNodes[0].id).toBe('root');

    const dfu = await TARGET_PROFILES.dfu.compile(project);
    const dfuNpcs = JSON.parse(dec.decode(dfu.files.find((f) => f.path.endsWith('npcs.json'))!.bytes));
    expect(dfuNpcs.npcs[0].lines).toEqual(['Mind the cracked stairs.']);
    expect(dfuNpcs.npcs[0].dialogueNodes[0].text).toBe('Do you bear the seal?');
  });

  it('emits valid DFU QBN log <id> step <n> lines and rejects bare log statements', () => {
    const project = buildQuestNpcProject();
    const stage = project.stages[project.entryStageId]!;
    const doc = {
      schema: 'astrolabe-doc/3' as const,
      id: project.id,
      title: project.title,
      author: project.author,
      description: project.description,
      assetMode: 'fallback' as const,
      focusNodeId: stage.focusNodeId,
      stage: stage.metadata,
      nodes: stage.nodes,
      rootOrder: stage.rootOrder,
      children: stage.children,
      assets: {},
    };
    const gen = generateDfuQrcQuest(doc);
    expect(gen.source).toMatch(/log \d+ step 0/);
    const check = validateDfuQrcSource(gen.source);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);

    const bad = validateDfuQrcSource([
      'Quest: BADLOG',
      'QRC:',
      'Message: 1010',
      'Hello.',
      'QBN:',
      'Place _dungeon_ permanent dungeon',
      '_a_ task:',
      '    log 1010',
    ].join('\n'));
    expect(bad.ok).toBe(false);
    expect(bad.errors.some((e) => e.code === 'INVALID_QBN_ACTION')).toBe(true);
  });
});
