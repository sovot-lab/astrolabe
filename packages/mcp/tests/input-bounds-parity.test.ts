import { describe, expect, it } from 'vitest';
import { CLASSIC_SOUND_ID_MAX, type DocNode } from '@astrolabe/core';
import { AstrolabeAgentEngine } from '../src/agentEngine.ts';

function engineWithNodes() {
  const engine = new AstrolabeAgentEngine();
  const store = engine.projectStore;
  store.addNode({
    id: 'test-prim',
    parentId: null,
    name: 'Test Prim',
    kind: 'prim',
    t: [0, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size: [2, 2, 2], hollow: 0, textureArchive: 119, textureRecord: 0 }],
  } as DocNode);
  store.addNode({
    id: 'test-lever',
    parentId: null,
    name: 'Test Lever',
    kind: 'mesh',
    t: [2, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'actionLink', triggerFlag: 2, actionFlag: 1, axis: 1, duration: 10, magnitude: 40 }],
  } as DocNode);
  store.addNode({
    id: 'test-flat',
    parentId: null,
    name: 'Test Flat',
    kind: 'flat',
    t: [4, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'flat', textureArchive: 210, textureRecord: 1 }],
  } as DocNode);
  store.addNode({
    id: 'test-trigger',
    parentId: null,
    name: 'Test Trigger',
    kind: 'trigger',
    t: [6, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], action: { kind: 'door' } }],
  } as DocNode);
  store.addNode({
    id: 'test-sound',
    parentId: null,
    name: 'Test Sound',
    kind: 'sound',
    t: [8, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [{ kind: 'ambientSound', soundIndex: 10, radius: 10, volume: 0.5, loop: true }],
  } as DocNode);
  return engine;
}

describe('MCP input bounds match Studio limits', () => {
  it('rejects out-of-range prim hollow and taper values and accepts boundaries', async () => {
    const engine = engineWithNodes();
    await expect(engine.callTool('edit_prim_shape', { nodeId: 'test-prim', hollow: 0.9 })).rejects.toThrow(/hollow/);
    await expect(engine.callTool('edit_prim_shape', { nodeId: 'test-prim', taper: [0.9, 0] })).rejects.toThrow(/taper/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-prim', componentKind: 'prim', patch: { hollow: 0.9 } })).rejects.toThrow(/hollow/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-prim', componentKind: 'prim', patch: { taper: [-0.9, 0] } })).rejects.toThrow(/taper/);

    await expect(engine.callTool('edit_prim_shape', { nodeId: 'test-prim', hollow: 0.85, taper: [-0.8, 0.8] })).resolves.toBeTruthy();
  });

  it('rejects out-of-range sound, duration, magnitude, and axis values and accepts boundaries', async () => {
    const engine = engineWithNodes();
    await expect(engine.callTool('add_ambient_sound', { soundIndex: CLASSIC_SOUND_ID_MAX + 1 })).rejects.toThrow(/soundIndex/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-sound', componentKind: 'ambientSound', patch: { soundIndex: CLASSIC_SOUND_ID_MAX + 1 } })).rejects.toThrow(/soundIndex/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-lever', componentKind: 'actionLink', patch: { soundIndex: 256 } })).rejects.toThrow(/soundIndex/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-flat', componentKind: 'flat', patch: { soundIndex: 256 } })).rejects.toThrow(/soundIndex/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-flat', componentKind: 'flat', patch: { magnitude: 70000 } })).rejects.toThrow(/magnitude/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-lever', componentKind: 'actionLink', patch: { duration: 40000 } })).rejects.toThrow(/duration/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-lever', componentKind: 'actionLink', patch: { magnitude: 100000 } })).rejects.toThrow(/magnitude/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-trigger', componentKind: 'trigger', patch: { action: { duration: 40000 } } })).rejects.toThrow(/duration/);
    await expect(engine.callTool('update_node_component', { nodeId: 'test-trigger', componentKind: 'trigger', patch: { action: { magnitude: -70000 } } })).rejects.toThrow(/magnitude/);
    await expect(engine.callTool('wire_action_chain', { sourceNodeId: 'test-lever', axis: 300 })).rejects.toThrow(/axis/);
    await expect(engine.callTool('wire_action_chain', { sourceNodeId: 'test-lever', duration: 40000 })).rejects.toThrow(/duration/);
    await expect(engine.callTool('wire_action_chain', { sourceNodeId: 'test-lever', magnitude: 100000 })).rejects.toThrow(/magnitude/);

    await expect(engine.callTool('add_ambient_sound', { soundIndex: CLASSIC_SOUND_ID_MAX })).resolves.toBeTruthy();
    await expect(engine.callTool('update_node_component', { nodeId: 'test-lever', componentKind: 'actionLink', patch: { soundIndex: 255, duration: 32767, magnitude: 65535 } })).resolves.toBeTruthy();
    await expect(engine.callTool('wire_action_chain', { sourceNodeId: 'test-lever', axis: 255, duration: 32767, magnitude: -90 })).resolves.toBeTruthy();
  });
});
