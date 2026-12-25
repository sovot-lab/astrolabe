import { describe, expect, it } from 'vitest';
import {
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  migrateDocumentToV4,
  type AstrolabeProjectV4,
  type DocNode,
  type StageScene,
} from '@astrolabe/core';
import {
  assignStageSlugs,
  bunnyfallTarget,
  buildTamrielUnboundManifest,
  dfoTarget,
  dfuTarget,
  STAGE_INDEX_FORMAT,
  TAMRIEL_UNBOUND_ENV_KEY,
  TAMRIEL_UNBOUND_PROFILE,
  TAMRIEL_UNBOUND_WORLD_MAP,
  tamrielUnboundRegistration,
  validateForkWorldMap,
  type CompileResult,
} from '@astrolabe/targets';

const LAND_HASH = 'a'.repeat(64);

function node(id: string, kind: DocNode['kind'], t: [number, number, number], components: DocNode['components']): DocNode {
  return { id, parentId: null, name: id, kind, t, r: [0, 0, 0], s: [1, 1, 1], components };
}

const BASE_METADATA = (() => {
  const p = migrateDocumentToV4(createTwoRoomCryptFixture());
  return p.stages[p.entryStageId]!.metadata;
})();

function stage(id: string, name: string, nodes: DocNode[], patch: Partial<StageScene> = {}): StageScene {
  return {
    id,
    name,
    kind: 'dungeon',
    metadata: { ...BASE_METADATA, name },
    environment: defaultStageEnvironment('dungeon'),
    nodes: Object.fromEntries(nodes.map((n) => [n.id, n])),
    rootOrder: nodes.map((n) => n.id),
    children: {},
    ...patch,
  };
}

/** Entry crypt plus two non-entry stages whose ids slugify to the same folder name. */
function buildProject(): AstrolabeProjectV4 {
  const project = migrateDocumentToV4(createTwoRoomCryptFixture());
  const entry = project.stages[project.entryStageId]!;
  const spawn = (id: string) => node(id, 'spawn', [0, 0, 0], [{ kind: 'spawn', tag: `${id}-in`, isStarting: true }]);

  const env = defaultStageEnvironment('dungeon');
  env.ground = {
    mode: 'land',
    terrainBlobHash: LAND_HASH,
    config: { terrainFile: 'terrain.alnd', gridX: 4, gridZ: 4, origin: [0, 0], cellSize: 2, baseY: 0, splatPalette: [] },
  };
  env.liquids = [{ key: 'pool', kind: 'water', t: [4, 0, 4], size: [6, 6], depth: 1.5, color: [0.1, 0.3, 0.6, 0.7], swimmable: true }];
  env.atmosphere = { ...env.atmosphere, ambientZones: [{ key: 'hush', shape: 'sphere', center: [2, 1, 2], radius: 5 }] };

  project.stages['crypt-b'] = stage(
    'crypt-b',
    'Lower Crypt',
    [
      spawn('lower-spawn'),
      node('lower-portal', 'portal', [1, 0, 1], [{ kind: 'portalLink', targetStageId: project.entryStageId, portalKind: 'dungeon_door' }]),
    ],
    { environment: env, interior: { parentStageId: project.entryStageId, rmbBlockName: 'TEMPAA00.RMB', buildingIndex: 2 } },
  );
  project.stages['crypt_b'] = stage('crypt_b', 'Side Vault', [
    spawn('vault-spawn'),
    node('vault-portal', 'portal', [1, 0, 1], [{ kind: 'portalLink', targetStageId: 'ghost-stage', portalKind: 'teleporter' }]),
  ]);
  project.stageOrder = [project.entryStageId, 'crypt_b', 'crypt-b'];

  const firstNode = Object.values(entry.nodes)[0]!;
  firstNode.components.push({ kind: 'portalLink', targetStageId: 'crypt-b', portalKind: 'dungeon_door' } as never);
  return project;
}

function readJson(result: CompileResult, filePath: string): any {
  const file = result.files.find((f) => f.path === filePath);
  expect(file, `missing ${filePath}`).toBeDefined();
  return JSON.parse(new TextDecoder().decode(file!.bytes));
}

function stageRows(result: CompileResult, stageId: string) {
  return result.ledger.filter((e) => e.subject?.kind === 'stageFeature' && e.subject.stageId === stageId);
}

describe('P1.3 multi-stage compilation', () => {
  it('assigns deterministic, collision-free stage slugs', () => {
    const slugs = assignStageSlugs(['stage-main', 'crypt-b', 'crypt_b', 'Crypt B']);
    expect([...slugs.values()]).toEqual(['stage-main', 'crypt-b', 'crypt-b-2', 'crypt-b-3']);
  });

  it('compiles every stage for DFU with entry outputs at primary paths and others under Stages/<slug>/', async () => {
    const project = buildProject();
    const result = await dfuTarget.compile(project);
    const paths = result.files.map((f) => f.path);

    expect(paths).toContain('AstrolabeScripts/manifest.json');
    expect(paths).toContain('Stages/crypt-b/AstrolabeScripts/manifest.json');
    expect(paths).toContain('Stages/crypt-b-2/AstrolabeScripts/manifest.json');
    expect(paths).toContain('Stages/crypt-b/AstrolabeScripts/liquids.json');
    expect(paths).toContain('Stages/crypt-b/AstrolabeScripts/ambient-zones.json');
    expect(new Set(paths).size).toBe(paths.length);

    const index = readJson(result, 'AstrolabeScripts/stages.json');
    expect(index.format).toBe(STAGE_INDEX_FORMAT);
    expect(index.entryStageId).toBe(project.entryStageId);
    expect(index.stages.map((s: any) => s.stageId)).toEqual([project.entryStageId, 'crypt-b', 'crypt_b']);
    const [entry, lower, vault] = index.stages;
    expect(entry).toMatchObject({ isEntry: true, rootPrefix: '', manifestPath: 'AstrolabeScripts/manifest.json', portalTargetIds: ['crypt-b'] });
    expect(lower).toMatchObject({
      slug: 'crypt-b',
      isEntry: false,
      rootPrefix: 'Stages/crypt-b/',
      manifestPath: 'Stages/crypt-b/AstrolabeScripts/manifest.json',
      portalTargetIds: [project.entryStageId],
      anchor: { parentStageId: project.entryStageId, rmbBlockName: 'TEMPAA00.RMB', buildingIndex: 2 },
    });
    expect(vault).toMatchObject({ slug: 'crypt-b-2', rootPrefix: 'Stages/crypt-b-2/', portalTargetIds: ['ghost-stage'] });

    expect(result.manifest.stageIndex).toBe('AstrolabeScripts/stages.json');
    expect(result.manifest.stageCount).toBe(3);
    expect(result.summary.zeroSilentDrops).toBe(true);
    for (const e of result.ledger.filter((row) => row.subject?.kind !== 'stageFeature')) {
      for (const p of e.outputPaths) expect(paths, `ledger path ${p}`).toContain(p);
    }
  });

  it('records honest stageFeature rows for all six facets, with custom ALND ground unsupported on vanilla DFU', async () => {
    const project = buildProject();
    const result = await dfuTarget.compile(project);
    const rows = stageRows(result, 'crypt-b');
    const byFacet = Object.fromEntries(rows.map((r) => [r.componentKind, r]));

    expect(Object.keys(byFacet).sort()).toEqual(['anchor', 'assets', 'atmosphere', 'ground', 'liquids', 'portals']);
    expect(byFacet.ground!.disposition).toBe('unsupported');
    expect(byFacet.ground!.reason).toContain('ALND');
    expect(byFacet.assets!.disposition).toBe('unsupported');
    expect(byFacet.liquids).toMatchObject({ disposition: 'adapted', outputPaths: ['Stages/crypt-b/AstrolabeScripts/liquids.json'] });
    expect(byFacet.atmosphere).toMatchObject({ disposition: 'adapted', outputPaths: ['Stages/crypt-b/AstrolabeScripts/ambient-zones.json'] });
    expect(byFacet.anchor!.disposition).toBe('adapted');
    expect(byFacet.portals!.disposition).toBe('adapted');

    const vaultPortals = stageRows(result, 'crypt_b').find((r) => r.componentKind === 'portals')!;
    expect(vaultPortals.disposition).toBe('unsupported');
    expect(vaultPortals.reason).toContain('ghost-stage');
    expect(result.summary.zeroSilentDrops).toBe(true);
    expect(result.summary.accountedInputs).toBe(result.summary.totalInputs);
  });

  it('compiles every stage for Bunnyfall and DFO into their per-stage roots', async () => {
    const project = buildProject();

    const bf = await bunnyfallTarget.compile(project);
    const bfIndex = readJson(bf, 'AstrolabeScripts/stages.json');
    expect(bfIndex.stages[1]).toMatchObject({ rootPrefix: 'Stages/crypt-b/', manifestPath: 'Stages/crypt-b/Handoff/astrolabe-live.json' });
    expect(bf.files.some((f) => f.path === 'Stages/crypt-b/Handoff/astrolabe-live.json')).toBe(true);
    expect(stageRows(bf, 'crypt-b').find((r) => r.componentKind === 'ground')!.disposition).toBe('unsupported');
    expect(bf.summary.zeroSilentDrops).toBe(true);

    const dfo = await dfoTarget.compile(project);
    const dfoIndex = readJson(dfo, 'dfo/stages.json');
    expect(dfoIndex.stages[0]).toMatchObject({ rootPrefix: 'dfo/', manifestPath: 'dfo/manifest.json' });
    expect(dfoIndex.stages[2]).toMatchObject({ rootPrefix: 'dfo/stages/crypt-b-2/', manifestPath: 'dfo/stages/crypt-b-2/manifest.json' });
    expect(dfo.files.some((f) => f.path === 'dfo/stages/crypt-b/manifest.json')).toBe(true);
    expect(dfo.files.filter((f) => !f.path.startsWith('dfo/')).map((f) => f.path)).toEqual(['Handoff/astrolabe-live.json']);
    const ground = stageRows(dfo, 'crypt-b').find((r) => r.componentKind === 'ground')!;
    expect(ground).toMatchObject({ disposition: 'adapted', runtimeRequired: true });
    expect(dfo.summary.zeroSilentDrops).toBe(true);
  });

  it('keeps single-stage output when an explicit stageId is given', async () => {
    const project = buildProject();
    const result = await dfuTarget.compile(project, { stageId: 'crypt-b' });
    const paths = result.files.map((f) => f.path);
    expect(paths).toContain('AstrolabeScripts/manifest.json');
    expect(paths).toContain('AstrolabeScripts/stages.json');
    expect(paths.some((p) => p.startsWith('Stages/'))).toBe(false);
    expect(readJson(result, 'AstrolabeScripts/stages.json').stages.map((s: any) => s.stageId)).toEqual(['crypt-b']);
    expect(result.ledger.some((e) => e.subject?.kind === 'stageFeature')).toBe(true);
  });

  it('forwards delaySec and binding fields into DFU sidecars', async () => {
    const project = buildProject();
    const entry = project.stages[project.entryStageId]!;
    const ruleNode = node('timer-rule', 'script', [3, 0.5, 7], [
      { kind: 'scriptRule', triggerEvent: 'onTimer', delaySec: 12.5, actions: [{ type: 'message', value: 'The bell tolls.' }] },
    ]);
    entry.nodes[ruleNode.id] = ruleNode;
    entry.rootOrder.push(ruleNode.id);

    const result = await dfuTarget.compile(project, { stageId: project.entryStageId });
    const rules = readJson(result, 'AstrolabeScripts/script-rules.json').rules as any[];
    const rule = rules.find((r) => r.nodeId === 'timer-rule');
    expect(rule.delaySec).toBe(12.5);
    expect(rule.position).toEqual([3, 0.5, 7]);
  });

  it('fills an empty DFU spawn value with the enemy id of the target encounter', async () => {
    const project = buildProject();
    const entry = project.stages[project.entryStageId]!;
    for (const n of [
      node('ambusher', 'encounter', [4, 0, 4], [{ kind: 'encounter', enemyId: 15, enemyName: 'Skeletal Warrior', count: 1, levelTier: 1 }]),
      node('spawn-rule', 'script', [3, 0.5, 7], [{ kind: 'scriptRule', triggerEvent: 'onTimer', actions: [{ type: 'spawn', targetNodeId: 'ambusher' }] }]),
    ]) {
      entry.nodes[n.id] = n;
      entry.rootOrder.push(n.id);
    }

    const result = await dfuTarget.compile(project, { stageId: project.entryStageId });
    const rules = readJson(result, 'AstrolabeScripts/script-rules.json').rules as any[];
    expect(rules.find((r) => r.nodeId === 'spawn-rule').actions[0].value).toBe('15');
  });
});

describe('P1.3 Tamriel Unbound fork preset', () => {
  it('builds a valid astrolabe-fork/1 manifest and registration', () => {
    expect(TAMRIEL_UNBOUND_PROFILE).toMatchObject({ id: 'tamriel-unbound', name: 'Tamriel Unbound', shortLabel: 'TU', baseRuntime: 'dfu' });
    expect(TAMRIEL_UNBOUND_ENV_KEY).toBe('ASTROLABE_TAMRIEL_UNBOUND_DIR');
    const manifest = buildTamrielUnboundManifest();
    expect(manifest.schema).toBe('astrolabe-fork/1');
    expect(manifest.worldMap.regionNames!.length).toBe(manifest.worldMap.regionCount);
    expect(validateForkWorldMap(manifest.worldMap).ok).toBe(true);
    const reg = tamrielUnboundRegistration({ width: 2000, height: 1000 });
    expect(reg).toMatchObject({ id: 'tamriel-unbound', baseRuntime: 'dfu', source: 'manifest' });
    expect(reg.worldMap).toMatchObject({ width: 2000, height: 1000 });
    expect(() => buildTamrielUnboundManifest({ width: 0 })).toThrow(/worldMap/);
  });

  it('rejects invalid world maps cleanly', () => {
    const bad = [
      { width: -1, height: 10 },
      { width: 10.5 },
      { regionCount: 1, regionNames: ['A', 'B'] },
      { regionNames: ['A', ''] },
      { width: 99999 },
      'not-an-object',
      [1, 2],
    ];
    for (const raw of bad) {
      expect(validateForkWorldMap(raw).ok, JSON.stringify(raw)).toBe(false);
    }
    expect(validateForkWorldMap(TAMRIEL_UNBOUND_WORLD_MAP).ok).toBe(true);
  });
});
