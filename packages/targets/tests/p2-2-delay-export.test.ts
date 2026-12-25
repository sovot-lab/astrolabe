import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore } from '@astrolabe/core';
import { TARGET_PROFILES } from '../src/index.ts';

function docWithDelayedRule() {
  const store = new ProjectStore(createBlankDungeonDocument({ title: 'Delay Export Test' }));
  store.transact('add delayed rule', (draft) => {
    draft.nodes['delay-node'] = {
      id: 'delay-node',
      parentId: null,
      name: 'Delayed Rule',
      kind: 'script',
      t: [4, 0, 4],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [
        {
          kind: 'scriptRule',
          triggerEvent: 'onEnter',
          delaySec: 2.5,
          actions: [{ type: 'message', value: 'Boom!' }],
        },
      ],
    };
    draft.rootOrder.push('delay-node');
    draft.children['delay-node'] = [];
  });
  return store.snapshot;
}

describe('P2.2 ScriptRule.delaySec export parity', () => {
  it('exports delaySec across bunnyfall, dfo, and dfu targets', async () => {
    const project = docWithDelayedRule();

    const dec = new TextDecoder('utf-8');
    const bf = await TARGET_PROFILES.bunnyfall.compile(project);
    const bfFile = bf.files.find((f) => f.path.endsWith('dungeon-runtime.json'))!;
    const bfRuntime = JSON.parse(dec.decode(bfFile.bytes));
    const bfRule = bfRuntime.scriptRules.find((r: { nodeId: string }) => r.nodeId === 'delay-node');
    expect(bfRule?.delaySec).toBe(2.5);

    const dfo = await TARGET_PROFILES.dfo.compile(project);
    const dfoFile = dfo.files.find((f) => f.path.endsWith('scripts.json'))!;
    const dfoScripts = JSON.parse(dec.decode(dfoFile.bytes));
    const dfoRule = dfoScripts.scriptRules.find((r: { nodeId: string }) => r.nodeId === 'delay-node');
    expect(dfoRule?.delaySec).toBe(2.5);

    const dfu = await TARGET_PROFILES.dfu.compile(project);
    const dfuFile = dfu.files.find((f) => f.path.endsWith('script-rules.json'))!;
    const dfuRules = JSON.parse(dec.decode(dfuFile.bytes));
    const dfuRule = dfuRules.rules.find((r: { nodeId: string }) => r.nodeId === 'delay-node');
    expect(dfuRule?.delaySec).toBe(2.5);
  });
});
