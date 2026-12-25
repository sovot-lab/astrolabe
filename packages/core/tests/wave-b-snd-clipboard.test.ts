import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CLASSIC_SOUND_NAMES,
  cloneClipboardIntoStage,
  createTwoRoomCryptFixture,
  DaggerSndArchive,
  decodeSndToFloat32,
  DirectoryType,
  listNamedSounds,
  lookupSoundName,
  ProjectStore,
  serializeClipboardSubtrees,
  type DocNode,
  type SoundCategory,
} from '@astrolabe/core';

const ARENA2_DIR = process.env.ASTROLABE_ARENA2 ?? '';
const DAGGER_SND_PATH = ARENA2_DIR ? path.join(ARENA2_DIR, 'DAGGER.SND') : '';

function makeNode(partial: Partial<DocNode> & Pick<DocNode, 'id' | 'kind'>): DocNode {
  return {
    parentId: null,
    name: partial.id,
    t: [0, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components: [],
    ...partial,
  };
}

function buildNameRecordBsa(): Uint8Array {
  // Minimal valid NameRecord (0x0100) BSA with 0 records.
  const buf = new Uint8Array(4);
  const view = new DataView(buf.buffer);
  view.setInt16(0, 0, true);
  view.setUint16(2, DirectoryType.NameRecord, true);
  return buf;
}

describe('DAGGER.SND catalog and decoding', () => {
  it('provides at least 32 unique catalog entries spanning all categories', () => {
    expect(CLASSIC_SOUND_NAMES.length).toBeGreaterThanOrEqual(32);
    const ids = new Set(CLASSIC_SOUND_NAMES.map((entry) => entry.id));
    expect(ids.size).toBe(CLASSIC_SOUND_NAMES.length);

    const expectedCategories: SoundCategory[] = [
      'door',
      'switch',
      'ambient',
      'water',
      'fire',
      'creature',
      'magic',
      'ui',
      'other',
    ];
    const presentCategories = new Set(CLASSIC_SOUND_NAMES.map((entry) => entry.category));
    for (const cat of expectedCategories) {
      expect(presentCategories.has(cat)).toBe(true);
    }
  });

  it('looks up names and filters case-insensitively by name, category, and numeric ID', () => {
    expect(lookupSoundName(50)).toBe('Torch Crackle');
    expect(lookupSoundName(999999)).toBe('Sound #999999');

    expect(listNamedSounds()).toHaveLength(CLASSIC_SOUND_NAMES.length);
    expect(listNamedSounds('   ')).toHaveLength(CLASSIC_SOUND_NAMES.length);

    const doorMatches = listNamedSounds('DOOR');
    expect(doorMatches.length).toBeGreaterThanOrEqual(4);
    expect(doorMatches.every((e) => e.category === 'door' || e.name.toLowerCase().includes('door'))).toBe(true);

    const byName = listNamedSounds('torch crackle');
    expect(byName.map((e) => e.id)).toEqual([50]);

    const byId = listNamedSounds('315');
    expect(byId.map((e) => e.id)).toContain(315);
  });

  it('decodes unsigned 8-bit PCM into normalized [-1, 1] floats', () => {
    const pcm = new Uint8Array([0, 64, 128, 192, 255]);
    const out = decodeSndToFloat32(pcm);
    expect(out).toBeInstanceOf(Float32Array);
    expect(out.length).toBe(5);
    expect(out[0]).toBe(-1);
    expect(out[1]).toBe(-0.5);
    expect(out[2]).toBe(0);
    expect(out[3]).toBe(0.5);
    expect(out[4]).toBeCloseTo(127 / 128, 6);
  });

  it('rejects NameRecord BSA files when parsing as DAGGER.SND', () => {
    expect(() => DaggerSndArchive.fromBytes(buildNameRecordBsa())).toThrow(/NumberRecord/);
  });

  it.skipIf(!DAGGER_SND_PATH || !existsSync(DAGGER_SND_PATH))('reads real ARENA2 DAGGER.SND with 459 records and valid PCM', () => {
    const bytes = new Uint8Array(readFileSync(DAGGER_SND_PATH));
    const archive = DaggerSndArchive.fromBytes(bytes);

    expect(archive.recordCount).toBe(459);
    const ids = archive.listRecordIds();
    expect(ids).toHaveLength(459);
    expect(archive.getRecordPcm(999999)).toBeNull();

    for (const entry of CLASSIC_SOUND_NAMES) {
      const pcm = archive.getRecordPcm(entry.id);
      expect(pcm, `missing sound id ${entry.id} (${entry.name})`).not.toBeNull();
      expect(pcm!.byteLength).toBeGreaterThan(0);
    }

    const firstPcm = archive.getRecordPcm(50)!;
    const savedByte = firstPcm[0]!;
    firstPcm[0] = (savedByte + 1) & 0xff;
    expect(archive.getRecordPcm(50)![0]).toBe(savedByte);

    const decoded = decodeSndToFloat32(archive.getRecordPcm(50)!);
    expect(decoded.length).toBe(firstPcm.length);
    for (let i = 0; i < decoded.length; i++) {
      const s = decoded[i]!;
      expect(s).toBeGreaterThanOrEqual(-1);
      expect(s).toBeLessThanOrEqual(1);
    }
  });
});

describe('cross-stage clipboard copy and paste', () => {
  it('prunes descendants when ancestors are also selected and preserves root order', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.addNode(makeNode({ id: 'ext-a', kind: 'room', name: 'Ext A' }));
    store.addNode(makeNode({ id: 'ext-a-child', kind: 'prim', parentId: 'ext-a' }));
    store.addNode(makeNode({ id: 'ext-a-grandchild', kind: 'light', parentId: 'ext-a-child' }));
    store.addNode(makeNode({ id: 'ext-b', kind: 'spawn', name: 'Ext B' }));

    const payload = serializeClipboardSubtrees(store.activeDoc, [
      'ext-a-grandchild',
      'ext-b',
      'ext-a-child',
      'ext-a',
      'ext-b',
      'does-not-exist',
    ], store.currentStageId);

    expect(payload.format).toBe('astrolabe-clipboard/1');
    expect(payload.rootIds).toEqual(['ext-b', 'ext-a']);
    expect(Object.keys(payload.nodes).sort()).toEqual(['ext-a', 'ext-a-child', 'ext-a-grandchild', 'ext-b']);
    expect(payload.children['ext-a']).toEqual(['ext-a-child']);
    expect(payload.children['ext-a-child']).toEqual(['ext-a-grandchild']);
  });

  it('remaps internal refs and link groups across stages as one undo step', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const stageA = store.currentStageId;
    const stageB = store.createStage({ id: 'stage-b', name: 'Stage B', kind: 'dungeon', switchTo: false }).id;

    store.addNode(makeNode({ id: 'external-ref', kind: 'prim', name: 'External' }));
    store.addNode(makeNode({ id: 'group-root', kind: 'room', t: [10, 0, 20] }));
    store.addNode(makeNode({ id: 'target-door', kind: 'prim', parentId: 'group-root', t: [1, 0, 0], linkGroupId: 'orig-link' }));
    store.addNode(makeNode({ id: 'patrol-path', kind: 'waypoint', parentId: 'group-root', components: [{ kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: true, waitSec: 0, speed: 2 }] }));
    store.addNode(
      makeNode({
        id: 'switch-lever',
        kind: 'prim',
        parentId: 'group-root',
        linkGroupId: 'orig-link',
        components: [
          { kind: 'actionLink', triggerFlag: 1, actionFlag: 2, axis: 1, duration: 10, magnitude: 90, targetNodeId: 'target-door' },
        ],
      }),
    );
    store.addNode(
      makeNode({
        id: 'door-trigger',
        kind: 'trigger',
        parentId: 'group-root',
        components: [
          {
            kind: 'trigger',
            shape: 'box',
            halfExtents: [1, 1, 1],
            radius: 1,
            action: { kind: 'door', targetNodeId: 'target-door' },
          },
        ],
      }),
    );
    store.addNode(
      makeNode({
        id: 'beat-open',
        kind: 'scenario',
        parentId: 'group-root',
        components: [
          { kind: 'scenarioBeat', beatKind: 'unlockGate', order: 1, title: 'Open Gate', text: 'Open it.', targetNodeId: 'target-door' },
        ],
      }),
    );
    store.addNode(
      makeNode({
        id: 'rule-open',
        kind: 'script',
        parentId: 'group-root',
        components: [
          {
            kind: 'scriptRule',
            triggerEvent: 'onInteract',
            sourceNodeId: 'switch-lever',
            actions: [
              { type: 'unlock', targetNodeId: 'target-door' },
              { type: 'activate', targetNodeId: 'external-ref' },
            ],
          },
        ],
      }),
    );
    store.addNode(
      makeNode({
        id: 'guard-enc',
        kind: 'encounter',
        parentId: 'group-root',
        components: [
          { kind: 'encounter', enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 1, patrolPathId: 'patrol-path' },
        ],
      }),
    );
    store.addNode(
      makeNode({
        id: 'npc-flat',
        kind: 'flat',
        parentId: 'group-root',
        components: [
          {
            kind: 'flat',
            textureArchive: 184,
            textureRecord: 0,
            npcProfile: { name: 'Guide', lines: ['Stay sharp.'], routeNodeId: 'patrol-path' },
          },
        ],
      }),
    );

    const payload = serializeClipboardSubtrees(store.activeDoc, ['group-root'], store.currentStageId);
    expect(store.switchStage(stageB)).toBe(true);
    store.addNode(makeNode({ id: 'b-container', kind: 'room', t: [0, 0, 0] }));
    const historyBeforePaste = store.getHistoryEntries(stageB).length;

    const pastedRoots1 = cloneClipboardIntoStage(store, payload, {
      targetStageId: stageB,
      parentId: 'b-container',
      offset: [5, 2, -3],
    });
    expect(pastedRoots1).toHaveLength(1);
    const root1 = pastedRoots1[0]!;
    expect(root1).not.toBe('group-root');
    expect(store.getHistoryEntries(stageB)).toHaveLength(historyBeforePaste + 1);

    const stageBNodes = store.snapshot.stages[stageB]!.nodes;
    const pastedRoot = stageBNodes[root1]!;
    expect(pastedRoot.parentId).toBe('b-container');
    expect(pastedRoot.t).toEqual([15, 2, 17]);

    const childIds = store.snapshot.stages[stageB]!.children[root1]!;
    const byName = (origName: string): DocNode =>
      childIds.map((id) => stageBNodes[id]!).find((n) => n.name === origName)!;

    const pDoor = byName('target-door');
    const pPath = byName('patrol-path');
    const pLever = byName('switch-lever');
    const pTrigger = byName('door-trigger');
    const pBeat = byName('beat-open');
    const pRule = byName('rule-open');
    const pEnc = byName('guard-enc');
    const pNpc = byName('npc-flat');

    expect(pDoor.t).toEqual([6, 2, -3]);
    const pWp = pPath.components[0]!;
    expect(pWp.kind === 'waypointPath' && pWp.points).toEqual([[5, 2, -3], [9, 2, -3]]);
    expect(pDoor.linkGroupId).toBeDefined();
    expect(pDoor.linkGroupId).not.toBe('orig-link');
    expect(pLever.linkGroupId).toBe(pDoor.linkGroupId);

    const actionLink = pLever.components[0]!;
    expect(actionLink.kind === 'actionLink' && actionLink.targetNodeId).toBe(pDoor.id);

    const trigger = pTrigger.components[0]!;
    expect(trigger.kind === 'trigger' && trigger.action.targetNodeId).toBe(pDoor.id);

    const beat = pBeat.components[0]!;
    expect(beat.kind === 'scenarioBeat' && beat.targetNodeId).toBe(pDoor.id);

    const rule = pRule.components[0]!;
    expect(rule.kind === 'scriptRule' && rule.sourceNodeId).toBe(pLever.id);
    expect(rule.kind === 'scriptRule' && rule.actions[0]!.targetNodeId).toBe(pDoor.id);
    expect(rule.kind === 'scriptRule' && rule.actions[1]!.targetNodeId).toBe('external-ref');

    const enc = pEnc.components[0]!;
    expect(enc.kind === 'encounter' && enc.patrolPathId).toBe(pPath.id);

    const flat = pNpc.components[0]!;
    expect(flat.kind === 'flat' && flat.npcProfile?.routeNodeId).toBe(pPath.id);

    // Second paste gets a distinct linkGroupId so pasted linksets do not collide.
    const pastedRoots2 = cloneClipboardIntoStage(store, payload, { targetStageId: stageB });
    const stageBNodesAfter = store.snapshot.stages[stageB]!.nodes;
    const pDoor2 = store.snapshot.stages[stageB]!.children[pastedRoots2[0]!]!
      .map((id) => stageBNodesAfter[id]!)
      .find((n) => n.name === 'target-door')!;
    expect(pDoor2.linkGroupId).toBeDefined();
    expect(pDoor2.linkGroupId).not.toBe(pDoor.linkGroupId);

    // Single-step undo removes the entire second paste, then the first paste.
    expect(store.undo(stageB)).toBe(true);
    expect(store.snapshot.stages[stageB]!.nodes[pastedRoots2[0]!]).toBeUndefined();
    expect(store.snapshot.stages[stageB]!.nodes[root1]).toBeDefined();

    expect(store.undo(stageB)).toBe(true);
    expect(store.snapshot.stages[stageB]!.nodes[root1]).toBeUndefined();
    expect(store.snapshot.stages[stageA]!.nodes['group-root']).toBeDefined();

    // Empty payload is a safe no-op.
    const empty = serializeClipboardSubtrees(store.activeDoc, ['missing'], store.currentStageId);
    expect(cloneClipboardIntoStage(store, empty)).toEqual([]);
  });
});

describe('ProjectStore metadata and batch updates', () => {
  it('updates stage metadata undoably while preserving unspecified fields and forwarding edit opts', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    const stageA = store.currentStageId;
    const stageB = store.createStage({ id: 'stage-b', name: 'Stage B', kind: 'dungeon', switchTo: false }).id;
    const origRegion = store.snapshot.stages[stageB]!.metadata.regionIndex;
    const origName = store.snapshot.stages[stageB]!.name;

    const events: Array<{ origin: string; tag?: string; stageId?: string }> = [];
    store.subscribe((_project, _active, _label, origin, tag, stageId) => {
      events.push({ origin, tag, stageId });
    });

    store.updateStageMetadata({ regionIndex: 42, discovered: true }, { stageId: stageB, origin: 'agent', tag: 'sync-1' });
    expect(store.snapshot.stages[stageB]!.metadata.regionIndex).toBe(42);
    expect(store.snapshot.stages[stageB]!.metadata.discovered).toBe(true);
    expect(store.snapshot.stages[stageB]!.name).toBe(origName);
    expect(events.at(-1)).toEqual({ origin: 'agent', tag: 'sync-1', stageId: stageB });

    // No-op patch pushes no extra history entry.
    const countBeforeNoop = store.getHistoryEntries(stageB).length;
    store.updateStageMetadata({ regionIndex: 42 }, { stageId: stageB });
    expect(store.getHistoryEntries(stageB)).toHaveLength(countBeforeNoop);

    // Non-empty name patch syncs stage.name too; whitespace-only preserves existing name.
    store.updateStageMetadata({ name: '   ' }, { stageId: stageB });
    expect(store.snapshot.stages[stageB]!.metadata.name).toBe(origName);
    store.updateStageMetadata({ name: '  Vault Sanctum  ' }, { stageId: stageB });
    expect(store.snapshot.stages[stageB]!.metadata.name).toBe('Vault Sanctum');
    expect(store.snapshot.stages[stageB]!.name).toBe('Vault Sanctum');

    expect(store.undo(stageB)).toBe(true);
    expect(store.snapshot.stages[stageB]!.name).toBe(origName);
    expect(store.undo(stageB)).toBe(true);
    expect(store.snapshot.stages[stageB]!.metadata.regionIndex).toBe(origRegion);
    expect(store.redo(stageB)).toBe(true);
    expect(store.snapshot.stages[stageB]!.metadata.regionIndex).toBe(42);
    expect(store.currentStageId).toBe(stageA);
  });

  it('batches node updates into one undo step, skips unchanged and missing nodes, and protects history', () => {
    const store = new ProjectStore(createTwoRoomCryptFixture());
    store.addNode(makeNode({ id: 'n1', kind: 'prim', t: [1, 0, 0] }));
    store.addNode(makeNode({ id: 'n2', kind: 'prim', t: [2, 0, 0] }));
    store.addNode(makeNode({ id: 'n3', kind: 'prim', t: [3, 0, 0] }));
    const historyBefore = store.getHistoryEntries().length;

    const modified = store.batchUpdateNodes(
      ['n1', 'n1', 'n2', 'n3', 'missing-id'],
      (node) => {
        if (node.id === 'n3') return node;
        // Mutate in place to verify store clones before passing to updater.
        node.t = [node.t[0] + 10, node.t[1], node.t[2]];
        return node;
      },
      'Shift selected prims',
      { origin: 'agent', tag: 'batch-shift' },
    );

    expect(modified).toBe(2);
    expect(store.getHistoryEntries()).toHaveLength(historyBefore + 1);
    expect(store.undoLabel).toBe('Shift selected prims');
    expect(store.activeDoc.nodes['n1']!.t).toEqual([11, 0, 0]);
    expect(store.activeDoc.nodes['n2']!.t).toEqual([12, 0, 0]);
    expect(store.activeDoc.nodes['n3']!.t).toEqual([3, 0, 0]);

    // Zero-change batch does not push history.
    expect(store.batchUpdateNodes(['n1', 'missing-id'], (node) => node, 'No-op')).toBe(0);
    expect(store.getHistoryEntries()).toHaveLength(historyBefore + 1);

    expect(store.undo()).toBe(true);
    expect(store.activeDoc.nodes['n1']!.t).toEqual([1, 0, 0]);
    expect(store.activeDoc.nodes['n2']!.t).toEqual([2, 0, 0]);
    expect(store.redo()).toBe(true);
    expect(store.activeDoc.nodes['n1']!.t).toEqual([11, 0, 0]);
    expect(store.activeDoc.nodes['n2']!.t).toEqual([12, 0, 0]);
  });
});
