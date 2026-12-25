import { describe, expect, it } from 'vitest';
import {
  cloneClipboardIntoStage,
  createBlankDungeonDocument,
  ProjectStore,
  serializeClipboardSubtrees,
  type DocNode,
} from '@astrolabe/core';
import { alignNodesToPlane, estimateNodeHorizontalOffsets, estimateNodeVerticalBounds, mirrorNodesAcrossAxis, sampleRoadSpline } from '@astrolabe/spatial';
import { bunnyfallTarget, dfoTarget, dfuTarget, generateDfuQrcQuest, rdbBlockFromJson, validateDfuQrcSource } from '@astrolabe/targets';

const decoder = new TextDecoder();

describe('P2.5 pre-release sweep regression checks', () => {
  it('clamps negative ActionResource magnitudes and float trigger durations so rdbBlockFromJson accepts output', async () => {
    const doc = createBlankDungeonDocument({ title: 'Clamp Test' });
    doc.nodes['cell-1'] = {
      id: 'cell-1', parentId: null, name: 'Room', kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' }],
    };
    doc.rootOrder.push('cell-1');
    doc.children['cell-1'] = ['trig-1', 'pad-1'];
    doc.nodes['trig-1'] = {
      id: 'trig-1', parentId: 'cell-1', name: 'Float Trigger', kind: 'trigger', t: [4, 0, 4], r: [0, 0, 0], s: [1, 1, 1],
      components: [
        { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'trap', duration: 2.5, magnitude: -96 } },
        { kind: 'actionLink', triggerFlag: 1, actionFlag: 0x0e, axis: 1, duration: 2.5, magnitude: -96, targetNodeId: 'pad-1' },
      ],
    };
    doc.nodes['pad-1'] = {
      id: 'pad-1', parentId: 'cell-1', name: 'Landing Pad', kind: 'flat', t: [12, 0, 12], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'flat', textureArchive: 199, textureRecord: 20 }],
    };

    const dfuRes = await dfuTarget.compile(doc);
    const dfuBlockFile = dfuRes.files.find((f) => /^WorldData\/NDFU[0-9A-F]{6}0001\.RDB\.json$/.test(f.path))!;
    const dfuParsed = rdbBlockFromJson(JSON.parse(decoder.decode(dfuBlockFile.bytes)));
    const objs = dfuParsed.roots[0]!.objects;
    const teleportAction = objs.find((o) => o.type === 'Model' && o.model?.action.flags === 0x0e);
    expect(teleportAction).toBeDefined();
    expect(teleportAction!.model!.action.nextObjectIndex).toBeGreaterThanOrEqual(0);

    const bfRes = await bunnyfallTarget.compile(doc);
    const bfBlockFile = bfRes.files.find((f) => f.path === 'WorldData/NBF00001.RDB.json')!;
    const bfParsed = rdbBlockFromJson(JSON.parse(decoder.decode(bfBlockFile.bytes)));
    expect(bfParsed.roots[0]!.objects.length).toBeGreaterThanOrEqual(2);
  });

  it('emits valid QRC when a scriptRule has both conditionKeyId and NPC exact itemRequirement', () => {
    const doc = createBlankDungeonDocument({ title: 'QRC Delivery' });
    doc.nodes['npc-1'] = {
      id: 'npc-1', parentId: null, name: 'Guard', kind: 'flat', t: [2, 0, 2], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'flat', textureArchive: 184, textureRecord: 0, npcProfile: { name: 'Guard', lines: ['Halt.'] } }],
    };
    doc.nodes['rule-1'] = {
      id: 'rule-1', parentId: null, name: 'Deliver', kind: 'script', t: [2, 0, 2], r: [0, 0, 0], s: [1, 1, 1],
      components: [{
        kind: 'scriptRule',
        triggerEvent: 'onInteract',
        sourceNodeId: 'npc-1',
        conditionKeyId: 'pre-key',
        itemRequirement: { matchMode: 'exact', itemId: 'relic-blade', consume: true, count: 1 },
        actions: [{ type: 'grantKey', value: 'gate-key' }],
      }],
    };
    doc.nodes['beat-1'] = {
      id: 'beat-1', parentId: null, name: 'Unlock', kind: 'scenario', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'scenarioBeat', beatKind: 'exitUnlock', order: 1, title: 'Open', text: 'Done.', requiredKeyId: 'gate-key' }],
    };
    doc.rootOrder.push('npc-1', 'rule-1', 'beat-1');
    const qrc = generateDfuQrcQuest(doc);
    const check = validateDfuQrcSource(qrc.source);
    expect(check.errors).toEqual([]);
    expect(qrc.source).toContain('when _rule1_');
  });

  it('emits multiple custom NBF*.RDB.json blocks in Bunnyfall and defaults dry DFO waterLevel to 10000', async () => {
    const doc = createBlankDungeonDocument({ title: 'Multi NBF' });
    doc.nodes['c1'] = {
      id: 'c1', parentId: null, name: 'C1', kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' }],
    };
    doc.nodes['c2'] = {
      id: 'c2', parentId: null, name: 'C2', kind: 'room', t: [51.2, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'gridCell', x: 1, z: 0, isStartingBlock: false, blockName: 'NBF00002.RDB' }],
    };
    doc.nodes['l2'] = {
      id: 'l2', parentId: 'c2', name: 'Torch', kind: 'light', t: [55, 1, 5], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'light', radius: 6 }],
    };
    doc.rootOrder.push('c1', 'c2');
    doc.children['c1'] = [];
    doc.children['c2'] = ['l2'];

    const bf = await bunnyfallTarget.compile(doc);
    expect(bf.files.some((f) => f.path === 'WorldData/NBF00001.RDB.json')).toBe(true);
    expect(bf.files.some((f) => f.path === 'WorldData/NBF00002.RDB.json')).toBe(true);

    const dfo = await dfoTarget.compile(doc);
    const dfoLoc = JSON.parse(decoder.decode(dfo.files.find((f) => f.path === 'dfo/location.json')!.bytes));
    expect(dfoLoc.cells[0].waterLevel).toBe(10000);
  });

  it('remaps internal refs and offsets waypoints on duplicate and paste, and preserves roads and qrcOverride', () => {
    const store = new ProjectStore(createBlankDungeonDocument({ title: 'Graph Test' }));
    store.createStage({
      id: 'overworld',
      name: 'Overworld',
      kind: 'outdoor_parcel',
      environment: {
        roads: [{ id: 'r1', name: 'Main Road', surface: 'road', widthM: 4, blendWidthM: 2, points: [[0, 0, 0], [10, 0, 0]] }],
      },
    });
    expect(store.currentStage.environment.roads?.length).toBe(1);

    store.transact('Add override and patrol', (draft) => {
      draft.qrcOverride = 'Quest: TEST\nQRC:\nQBN:\n';
      draft.nodes['grp'] = { id: 'grp', parentId: null, name: 'Grp', kind: 'room', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components: [] };
      draft.nodes['wp'] = {
        id: 'wp', parentId: 'grp', name: 'WP', kind: 'waypoint', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'waypointPath', points: [[1, 0, 2], [5, 0, 6]], loop: true, waitSec: 0, speed: 2 }],
      };
      draft.nodes['boss'] = {
        id: 'boss', parentId: 'grp', name: 'Boss', kind: 'encounter', t: [1, 0, 2], r: [0, 0, 0], s: [1, 1, 1],
        components: [{ kind: 'encounter', enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 1, patrolPathId: 'wp' }],
      };
      draft.rootOrder.push('grp');
      draft.children['grp'] = ['wp', 'boss'];
    });
    expect(store.currentStage.qrcOverride).toContain('Quest: TEST');

    const dupId = store.duplicateNode('grp')!;
    const dupKids = store.activeDoc.children[dupId]!;
    const dupWp = store.activeDoc.nodes[dupKids[0]!]!;
    const dupBoss = store.activeDoc.nodes[dupKids[1]!]!;
    const wpComp = dupWp.components[0]!;
    expect(wpComp.kind === 'waypointPath' && wpComp.points[0]![0]).toBe(2.5);
    const bossComp = dupBoss.components[0]!;
    expect(bossComp.kind === 'encounter' && bossComp.patrolPathId).toBe(dupWp.id);

    const payload = serializeClipboardSubtrees(store.activeDoc, ['grp'], store.currentStageId);
    const [pastedId] = cloneClipboardIntoStage(store, payload, { offset: [10, 0, 0] });
    const pastedKids = store.activeDoc.children[pastedId!]!;
    expect(store.activeDoc.nodes[pastedKids[0]!]!.t[0]).toBe(10);
    const pastedWpComp = store.activeDoc.nodes[pastedKids[0]!]!.components[0]!;
    expect(pastedWpComp.kind === 'waypointPath' && pastedWpComp.points[0]![0]).toBe(11);

    store.transact('Focus boss', (d) => { d.focusNodeId = 'boss'; });
    store.deleteNodes(['boss']);
    expect(store.currentStage.focusNodeId).toBeUndefined();
  });

  it('scales mesh bounds, mirrors pitch/roll, and guards degenerate roads', () => {
    const meshNode: DocNode = {
      id: 'm1', parentId: null, name: 'Mesh', kind: 'mesh', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'mesh', points: [[-40, 0, -20], [40, 80, 20]], faces: [], textureArchive: 120, textureRecord: 0 }],
    };
    expect(estimateNodeVerticalBounds(meshNode)).toEqual({ minY: 0, maxY: 2 });
    expect(estimateNodeHorizontalOffsets(meshNode)).toEqual([-1, 1, -0.5, 0.5]);
    expect(alignNodesToPlane([meshNode], 'minX').m1![0]).toBe(0);

    const tilted: DocNode = {
      id: 't1', parentId: null, name: 'T', kind: 'prim', t: [0, 0, 0], r: [100, 256, 50], s: [1, 1, 1],
      components: [{ kind: 'prim', shape: 'box', size: [1, 1, 1], textureArchive: 120, textureRecord: 0 }],
    };
    expect(mirrorNodesAcrossAxis([tilted], 'x').t1!.r).toEqual([100, -256, -50]);
    expect(mirrorNodesAcrossAxis([tilted], 'z').t1!.r).toEqual([-100, 768, 50]);

    expect(sampleRoadSpline([[1, 0, 1], [1, 0, 1]])).toEqual([]);
    const hairpin = sampleRoadSpline([[0, 0, 0], [10, 0, 0], [0, 0, 0]]);
    expect(hairpin.every((s) => Number.isFinite(s.tx) && Number.isFinite(s.tz) && Math.hypot(s.tx, s.tz) > 0.99)).toBe(true);
  });
});
