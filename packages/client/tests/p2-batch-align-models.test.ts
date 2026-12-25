// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { buildBatchInspectorSection } from '../src/studio/panels/batchInspector.ts';
import { createPanelHost } from './support/panelHost.ts';

const model = (id: string, x: number): DocNode => ({
  id, parentId: null, name: id, kind: 'mesh', t: [x, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
  components: [{ kind: 'archRef', modelId: 67000 }],
});

describe('batch align in the inspector', () => {
  it('aligns the faces of models, using their built bounds', () => {
    const { host, store, session } = createPanelHost();
    store.addNode(model('a', 0));
    store.addNode(model('b', 10));
    const half: Record<string, number> = { a: 1.6, b: 3.8 };
    Object.assign(host.renderer, {
      spatialWorld: {
        nodeBounds: (id: string) => {
          const x = store.activeDoc.nodes[id]!.t[0];
          return { min: [x - half[id]!, 0, -1], max: [x + half[id]!, 1, 1] };
        },
      },
    });
    session.setSelection(['a', 'b']);
    const section = buildBatchInspectorSection(host)!;
    (section.querySelector('#batch-align-minx-btn') as HTMLButtonElement).click();
    expect(store.activeDoc.nodes.b!.t[0]).toBeCloseTo(2.2, 2);
  });
});
