import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, ProjectStore, type WaypointPathComponent } from '@astrolabe/core';
import {
  buildKitFromSelection,
  BUNDLED_SUBGRAPH_KITS,
  parseAstrolabeKitJson,
  stampKitIntoStore,
} from '../src/index.ts';

describe('P2.2 reusable sub-graph kits (.astrolabe-kit.json)', () => {
  it('validates all 4 bundled starter kits through parseAstrolabeKitJson', () => {
    expect(BUNDLED_SUBGRAPH_KITS.length).toBe(4);
    const ids = BUNDLED_SUBGRAPH_KITS.map((k) => k.id);
    expect(ids).toEqual([
      'lever-gated-door',
      'keyed-chest-encounter',
      'delayed-trap-trigger',
      'arcane-teleporter-pair',
    ]);
    for (const kit of BUNDLED_SUBGRAPH_KITS) {
      const parsed = parseAstrolabeKitJson(JSON.parse(JSON.stringify(kit)));
      expect(parsed.format).toBe('astrolabe-kit/1');
      expect(parsed.nodeCount).toBeGreaterThanOrEqual(2);
    }
  });

  it('rejects empty selection and malformed kit JSON', () => {
    const doc = createBlankDungeonDocument({ title: 'Empty' });
    expect(() => buildKitFromSelection(doc, [], { name: 'Bad' })).toThrow();
    expect(() => parseAstrolabeKitJson({ format: 'wrong/1' })).toThrow();
    expect(() => parseAstrolabeKitJson(null)).toThrow();
    expect(() =>
      parseAstrolabeKitJson({
        format: 'astrolabe-kit/1',
        id: 'bad',
        name: 'Bad',
        category: 'Custom',
        description: '',
        nodeCount: 1,
        payload: { format: 'astrolabe-clipboard/1', sourceStageId: 'x', rootIds: ['missing'], nodes: {}, children: {} },
      }),
    ).toThrow();
  });

  it('centers captured kits and stamps twice with remapped internal links in one undo step each', () => {
    const store = new ProjectStore(createBlankDungeonDocument({ title: 'Kit Lab' }));
    const encounterKit = BUNDLED_SUBGRAPH_KITS.find((k) => k.id === 'keyed-chest-encounter')!;
    const first = stampKitIntoStore(store, encounterKit, [10, 0, 20]);
    const second = stampKitIntoStore(store, encounterKit, [40, 2, -10]);

    expect(first.rootIds.length).toBe(4);
    expect(second.rootIds.length).toBe(4);
    const overlap = first.allNodeIds.filter((id) => second.allNodeIds.includes(id));
    expect(overlap).toEqual([]);

    const doc = store.activeDoc;
    const findStampedEnc = (ids: string[]) => ids.map((id) => doc.nodes[id]!).find((n) => n.kind === 'encounter')!;
    const enc1 = findStampedEnc(first.allNodeIds);
    const enc2 = findStampedEnc(second.allNodeIds);
    const p1 = enc1.components.find((c) => c.kind === 'encounter')!.patrolPathId!;
    const p2 = enc2.components.find((c) => c.kind === 'encounter')!.patrolPathId!;
    expect(first.allNodeIds).toContain(p1);
    expect(second.allNodeIds).toContain(p2);
    expect(p1).not.toBe(p2);

    const wp2 = doc.nodes[p2]!.components.find((c): c is WaypointPathComponent => c.kind === 'waypointPath')!;
    expect(wp2.points[0]).toEqual([38, 2, -12]);

    const captured = buildKitFromSelection(doc, second.allNodeIds, { name: 'My Guard Kit', category: 'Encounter' });
    const capturedWp = Object.values(captured.payload.nodes)
      .flatMap((n) => n.components)
      .find((c): c is WaypointPathComponent => c.kind === 'waypointPath')!;
    expect(capturedWp.points[0]![1]).toBeCloseTo(0, 3);

    expect(store.undo()).toBe(true);
    for (const id of second.allNodeIds) {
      expect(store.activeDoc.nodes[id]).toBeUndefined();
    }
    for (const id of first.allNodeIds) {
      expect(store.activeDoc.nodes[id]).toBeDefined();
    }
  });
});
