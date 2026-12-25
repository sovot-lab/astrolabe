import { describe, expect, it } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore, type DocNode } from '@astrolabe/core';
import { wireFlowConnection, type WireConnectionKind } from '../src/index.ts';

describe('wiring a node to itself', () => {
  it('is refused for every wire kind and changes nothing', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.addNode({ id: 'lever', parentId: null, name: 'Lever', kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] } as DocNode);
    const version = store.version;
    const kinds: WireConnectionKind[] = ['actionLink', 'trigger', 'scriptSource', 'scriptAction', 'patrol', 'npcRoute', 'beatTarget'];
    for (const wireKind of kinds) {
      const res = wireFlowConnection(store, { sourceNodeId: 'lever', targetNodeId: 'lever', wireKind });
      expect(res.ok, wireKind).toBe(false);
      expect(res.error, wireKind).toMatch(/itself/);
    }
    expect(store.version).toBe(version);
  });
});
