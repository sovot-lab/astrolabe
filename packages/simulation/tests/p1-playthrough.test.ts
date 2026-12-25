import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  ProjectStore,
  type AstrolabeDocument,
  type DocComponent,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import {
  simulateMultiStagePlaythrough,
} from '../src/index.ts';

function emptyDoc(): AstrolabeDocument {
  const d = createBlankDungeonDocument({ title: 'T' });
  d.nodes = {};
  d.rootOrder = [];
  d.children = {};
  return d;
}

function add(doc: AstrolabeDocument, id: string, t: Vec3, components: DocComponent[], kind: DocNode['kind'] = 'prim'): void {
  doc.nodes[id] = { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
  doc.rootOrder.push(id);
  doc.children[id] = [];
}

describe('default multi-stage playthrough', () => {
  function project(fill: (d: AstrolabeDocument) => void, lockKeyId: string) {
    const d = emptyDoc();
    add(d, 'spawn', [0, 0, 0], [{ kind: 'spawn', tag: 'e', isStarting: true }], 'spawn');
    fill(d);
    const store = new ProjectStore(d);
    const b = store.createStage({ name: 'B', kind: 'dungeon', switchTo: false });
    store.transactStage('b', (draft) => {
      draft.nodes = {};
      draft.rootOrder = [];
      draft.children = {};
      add(draft as unknown as AstrolabeDocument, 'out', [5, 0, 0], [{ kind: 'exit', tag: 'x' }], 'exit');
    }, { stageId: b.id });
    store.transactStage('a', (draft) => {
      add(draft as unknown as AstrolabeDocument, 'portal', [90, 0, 90], [{ kind: 'portalLink', targetStageId: b.id, portalKind: 'gate', lockKeyId }], 'portal');
    });
    return store.snapshot;
  }

  const solved = (p: ReturnType<typeof project>) => {
    const r = simulateMultiStagePlaythrough(p);
    return [r.ok, r.blockedPortals];
  };

  it('returns to a chest after killing the boss that drops its key', () => {
    expect(solved(project((d) => {
      add(d, 'chest', [60, 0, 0], [{ kind: 'loot', containerName: 'Vault', lootTable: 'gold', keyId: 'boss-key', grantsKeyId: 'exit-key' }]);
      add(d, 'boss', [40, 0, 0], [{ kind: 'encounter', enemyId: 1, enemyName: 'Boss', count: 1, levelTier: 1, dropsKeyId: 'boss-key' }], 'encounter');
    }, 'exit-key'))).toEqual([true, []]);
  });

  it('takes dialogue choices that grant a key', () => {
    expect(solved(project((d) => {
      add(d, 'npc', [10, 0, 0], [{ kind: 'flat', textureArchive: 184, textureRecord: 0, npcProfile: { name: 'Sage', lines: [], dialogueNodes: [
        { id: 'n', text: 'Hi', choices: [{ label: 'More', nextNodeId: 'm' }] },
        { id: 'm', text: 'Well', choices: [{ label: 'Back', nextNodeId: 'n' }, { label: 'Take', grantKeyId: 'sage' }] },
      ] } }], 'flat');
    }, 'sage'))).toEqual([true, []]);
  });

  it('waits for a late timer', () => {
    expect(solved(project((d) => {
      add(d, 'tr', [10, 0, 0], [{ kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 10, actions: [{ type: 'grantKey', value: 'late' }] }], 'script');
    }, 'late'))).toEqual([true, []]);
  });
});
