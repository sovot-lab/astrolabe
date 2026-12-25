import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  viewStage,
  type AstrolabeDocument,
  type AstrolabeProjectV4,
  type DocComponent,
  type DocNode,
  type StageScene,
} from '@astrolabe/core';
import { bunnyfallTarget, dfoTarget, dfuTarget, type TargetProfile } from '@astrolabe/targets';

/** One sample per DocComponent kind; adding a kind without a sample fails typecheck here. */
const SAMPLES: { [K in DocComponent['kind']]: Extract<DocComponent, { kind: K }> } = {
  prim: { kind: 'prim', shape: 'box', size: [2, 2, 2], textureArchive: 19, textureRecord: 0 },
  mesh: { kind: 'mesh', points: [[0, 0, 0], [1, 0, 0], [0, 0, 1]], faces: [{ points: [0, 1, 2], texture: [19, 0] }], textureArchive: 19, textureRecord: 0 },
  archRef: { kind: 'archRef', modelId: 41100, description: 'ARC' },
  light: { kind: 'light', radius: 8.5 },
  flat: { kind: 'flat', textureArchive: 210, textureRecord: 4 },
  trigger: { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'door' } },
  spawn: { kind: 'spawn', tag: 'entry', isStarting: true },
  exit: { kind: 'exit', tag: 'out' },
  doorSocket: { kind: 'doorSocket', edge: 'N', slot: 0 },
  classicPin: { kind: 'classicPin', bsaIndex: 0, blockName: 'SYN00001.RDB', rootIndex: -1, objectIndex: -1, mode: 'set' },
  gridCell: { kind: 'gridCell', x: 5, z: 5, isStartingBlock: false, blockName: 'N0000001.RDB' },
  actionLink: { kind: 'actionLink', triggerFlag: 1, actionFlag: 1, axis: 1, duration: 10, magnitude: 40 },
  encounter: { kind: 'encounter', enemyId: 3, enemyName: 'Skeleton', count: 1, levelTier: 1 },
  loot: { kind: 'loot', containerName: 'Chest', lootTable: 'gold' },
  scenarioBeat: { kind: 'scenarioBeat', beatKind: 'objective', order: 1, title: 'Find it', text: 'Look around.' },
  waypointPath: { kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: true, waitSec: 1, speed: 2 },
  scriptRule: { kind: 'scriptRule', triggerEvent: 'onEnter', actions: [{ type: 'message', value: 'Hello' }] },
  ambientSound: { kind: 'ambientSound', soundIndex: 3, soundName: 'Door Creak', radius: 12, volume: 0.75, loop: true },
  rmbBlockRef: { kind: 'rmbBlockRef', blockName: 'PALAAA01.RMB', bsaIndex: 7, gridX: 0, gridZ: 0, buildingCount: 1 },
  portalLink: { kind: 'portalLink', targetStageId: 'crypt', portalKind: 'dungeon_door', bidirectional: true },
  poimMesh: { kind: 'poimMesh', assetHash: 'a'.repeat(64), physicsShape: 'box' },
};

const TARGETS: TargetProfile[] = [dfuTarget, dfoTarget, bunnyfallTarget];

function node(id: string, components: DocComponent[], parentId: string | null = null, t: DocNode['t'] = [2, 0, 2]): DocNode {
  return { id, parentId, name: id, kind: 'block', t, r: [0, 0, 0], s: [1, 1, 1], components };
}

function everyKindDoc(): AstrolabeDocument {
  const doc = createTwoRoomCryptFixture();
  const room = doc.rootOrder[0]!;
  for (const [kind, component] of Object.entries(SAMPLES)) {
    const id = `every-${kind}`;
    doc.nodes[id] = node(id, [structuredClone(component)], room);
    doc.children[id] = [];
    doc.children[room]!.push(id);
  }
  return doc;
}

describe('exhaustive target compilers', () => {
  it.each(TARGETS.map((t) => [t.shortLabel, t] as const))('%s accounts for every DocComponent kind', async (_label, target) => {
    const doc = everyKindDoc();
    const res = await target.compile(doc, { versionGate: 'main' });
    expect(res.summary.zeroSilentDrops).toBe(true);
    for (const kind of Object.keys(SAMPLES)) {
      const entry = res.ledger.find((e) => e.nodeId === `every-${kind}`);
      expect(entry, `${target.id} ${kind}`).toBeDefined();
      expect(['native', 'adapted', 'unsupported']).toContain(entry!.disposition);
    }
    const linksPath = target.id === 'dfo' ? 'dfo/stage-links.json' : target.id === 'dfu' ? 'AstrolabeScripts/stage-links.json' : 'Astrolabe/stage-links.json';
    const links = JSON.parse(new TextDecoder().decode(res.files.find((f) => f.path === linksPath)!.bytes));
    expect(links.format).toBe('astrolabe-stage-links/1');
    expect(links.exteriorBlocks).toHaveLength(1);
    expect(links.portals[0].targetStageId).toBe('crypt');
    const poim = res.ledger.find((e) => e.nodeId === 'every-poimMesh')!;
    expect(poim.disposition).toBe(target.id === 'dfo' ? 'adapted' : 'unsupported');
  });

  it('compiles a synthetic classic RMB exterior stage on every target with honest ledger entries', async () => {
    const stage: StageScene = {
      id: 'rmb-palaaa01',
      name: 'PALAAA01 exterior',
      kind: 'classic_exterior',
      metadata: { ...createTwoRoomCryptFixture().stage, name: 'PALAAA01 exterior' },
      environment: defaultStageEnvironment('classic_exterior'),
      nodes: {
        block: node('block', [SAMPLES.rmbBlockRef], null, [0, 0, 0]),
        bld: { ...node('bld', [], 'block', [20, 0, 30]), kind: 'room', meta: { rmbBlockName: 'PALAAA01.RMB', buildingIndex: 0 } },
        model: node('model', [{ kind: 'archRef', modelId: 445 }], 'bld', [21, 0, 31]),
        tree: node('tree', [{ kind: 'flat', textureArchive: 504, textureRecord: 2 }], 'block', [5, 0, 5]),
        door: node('door', [{ kind: 'portalLink', targetStageId: 'int-0', portalKind: 'building_door', buildingIndex: 0 }], 'bld', [20, 0, 28]),
      },
      rootOrder: ['block'],
      children: { block: ['bld', 'tree'], bld: ['model', 'door'], model: [], tree: [], door: [] },
    };
    const project: AstrolabeProjectV4 = {
      schema: 'astrolabe-doc/4', id: 'rmb', title: 'RMB', author: 'Test', description: '',
      entryStageId: stage.id, stageOrder: [stage.id], stages: { [stage.id]: stage }, assets: {},
    };
    const doc = viewStage(project, stage.id, 'arena2');
    for (const target of TARGETS) {
      const res = await target.compile(doc, { versionGate: 'main', project, stageId: stage.id });
      expect(res.summary.zeroSilentDrops, target.id).toBe(true);
      expect(res.ledger.find((e) => e.nodeId === 'block')).toMatchObject({ componentKind: 'rmbBlockRef', disposition: 'adapted', runtimeRequired: true });
      expect(res.ledger.find((e) => e.nodeId === 'door')).toMatchObject({ componentKind: 'portalLink', disposition: 'adapted' });
      expect(res.ledger.find((e) => e.nodeId === 'model')?.outputPaths.length).toBeGreaterThan(0);
      for (const f of res.files.filter((x) => x.mime === 'application/json')) {
        expect(() => JSON.parse(new TextDecoder().decode(f.bytes)), `${target.id} ${f.path}`).not.toThrow();
      }
    }
  });
});
