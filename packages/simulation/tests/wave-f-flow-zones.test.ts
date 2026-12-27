import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  createBlankProjectV4,
  ProjectStore,
  type AstrolabeProjectV4,
  type DocNode,
  type StageAmbientZone,
} from '@astrolabe/core';
import {
  buildFlowGraph,
  evaluateAmbientZones,
  SimulationEngine,
  wireFlowConnection,
} from '../src/index.ts';

interface TargetResult {
  files: Array<{ path: string; bytes: Uint8Array }>;
}

const loadTarget = async <T extends 'dfuTarget' | 'dfoTarget'>(relPath: string, key: T) => {
  const mod = (await import(/* @vite-ignore */ relPath)) as Record<T, { compile: (input: AstrolabeProjectV4) => Promise<TargetResult> }>;
  return mod[key];
};

const decoder = new TextDecoder();

function makeNode(id: string, kind: DocNode['kind'], name: string, components: DocNode['components']): DocNode {
  return {
    id,
    parentId: null,
    name,
    kind,
    t: [0, 0, 0],
    r: [0, 0, 0],
    s: [1, 1, 1],
    components,
  };
}

function addNodesToDoc(doc: ReturnType<typeof createBlankDungeonDocument>, nodes: DocNode[]) {
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
    doc.children[n.id] = [];
  }
  return doc;
}

describe('Wave F: flow graph, ambient zones, engine zone state, and target lowering', () => {
  it('extracts all interactive node kinds, emits typed edges and keyFlow chains, and assigns layered coordinates', () => {
    const doc = addNodesToDoc(createBlankDungeonDocument({ title: 'Flow Test' }), [
      makeNode('gate', 'pin', 'Iron Gate', [{ kind: 'archRef', modelId: 41100 }]),
      makeNode('lever', 'pin', 'Entry Lever', [
        { kind: 'actionLink', triggerFlag: 1, actionFlag: 1, axis: 1, duration: 10, magnitude: 40, targetNodeId: 'gate', label: 'Open' },
      ]),
      makeNode('trig', 'trigger', 'Floor Plate', [
        { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1.5, action: { kind: 'door', targetNodeId: 'gate' } },
      ]),
      makeNode('rule', 'script', 'Grant Key Rule', [
        {
          kind: 'scriptRule',
          triggerEvent: 'onEnter',
          sourceNodeId: 'trig',
          conditionKeyId: 'drop-key',
          actions: [
            { type: 'activate', targetNodeId: 'gate' },
            { type: 'grantKey', value: 'script-key' },
          ],
        },
      ]),
      makeNode('patrol', 'waypoint', 'Guard Route', [
        { kind: 'waypointPath', points: [[0, 0, 0], [4, 0, 0]], loop: true, waitSec: 0, speed: 2 },
      ]),
      makeNode('npc-route', 'waypoint', 'NPC Route', [
        { kind: 'waypointPath', points: [[1, 0, 0], [5, 0, 0]], loop: true, waitSec: 0, speed: 1 },
      ]),
      makeNode('boss', 'encounter', 'Warden', [
        { kind: 'encounter', enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 2, dropsKeyId: 'drop-key', patrolPathId: 'patrol' },
      ]),
      makeNode('chest', 'loot', 'Vault Chest', [
        { kind: 'loot', containerName: 'Chest', lootTable: 'key', keyId: 'script-key', grantsKeyId: 'chest-key' },
      ]),
      makeNode('npc', 'flat', 'Archivist', [
        { kind: 'flat', textureArchive: 180, textureRecord: 1, npcProfile: { name: 'Archivist', lines: ['Hello.'], routeNodeId: 'npc-route' } },
      ]),
      makeNode('sfx', 'sound', 'Wind Loop', [
        { kind: 'ambientSound', soundIndex: 12, soundName: 'wind', radius: 10, volume: 0.6, loop: true },
      ]),
      makeNode('beat', 'scenario', 'Unlock Vault', [
        { kind: 'scenarioBeat', beatKind: 'unlockGate', order: 1, title: 'Unlock', text: 'Open the door.', requiredKeyId: 'chest-key', targetNodeId: 'gate' },
      ]),
      makeNode('portal', 'portal', 'Crypt Exit', [
        { kind: 'portalLink', targetStageId: 'stage-overworld', targetSpawnTag: 'from-crypt', portalKind: 'dungeon_door', lockKeyId: 'chest-key' },
      ]),
    ]);

    const graph = buildFlowGraph(doc);
    expect(graph.diagnostics).toHaveLength(0);
    expect(graph.summary.errorCount).toBe(0);
    expect(graph.summary.warningCount).toBe(0);
    expect(graph.summary.nodeCount).toBe(graph.nodes.length);
    expect(graph.summary.edgeCount).toBe(graph.edges.length);

    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    // Causal layering: sources start at layer 0 and every edge flows strictly left-to-right.
    expect(byId.get('lever')?.layer).toBe(0);
    expect(byId.get('trig')?.layer).toBe(0);
    expect(byId.get('boss')?.layer).toBe(0);
    expect(byId.get('rule')?.layer).toBe(1);
    expect(byId.get('chest')?.layer).toBe(2);
    expect(byId.get('beat')?.layer).toBe(3);
    expect(byId.get('portal')?.layer).toBe(3);
    expect(byId.get('gate')?.kind).toBe('target');
    expect(byId.get('gate')?.layer).toBe(4);
    // Unconnected nodes keep their kind column.
    expect(byId.get('sfx')?.layer).toBe(2);
    for (const e of graph.edges) {
      expect(byId.get(e.sourceId)!.x, `${e.sourceId} -> ${e.targetId}`).toBeLessThan(byId.get(e.targetId)!.x);
    }

    // Coordinates are strictly layered left-to-right and deterministic.
    expect(byId.get('lever')!.x).toBeLessThan(byId.get('rule')!.x);
    expect(byId.get('rule')!.x).toBeLessThan(byId.get('chest')!.x);
    expect(byId.get('chest')!.x).toBeLessThan(byId.get('beat')!.x);
    expect(buildFlowGraph(doc)).toEqual(graph);

    // Verify every edge kind is present and keyFlow links all 3 producers to all 4 consumers.
    const edgeSet = new Set(graph.edges.map((e) => e.kind));
    expect([...edgeSet].sort()).toEqual([
      'actionLink',
      'beatTarget',
      'keyFlow',
      'patrolRoute',
      'portalTarget',
      'scriptAction',
      'scriptSource',
      'triggerTarget',
    ]);
    const keyEdges = graph.edges.filter((e) => e.kind === 'keyFlow').map((e) => `${e.sourceId}->${e.targetId}:${e.label}`);
    expect(keyEdges).toContain('boss->rule:drop-key');
    expect(keyEdges).toContain('rule->chest:script-key');
    expect(keyEdges).toContain('chest->beat:chest-key');
    expect(keyEdges).toContain('chest->portal:chest-key');
    expect(graph.edges.some((e) => e.kind === 'scriptSource' && e.sourceId === 'trig' && e.targetId === 'rule')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'scriptAction' && e.sourceId === 'rule' && e.targetId === 'gate')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'patrolRoute' && e.sourceId === 'boss' && e.targetId === 'patrol')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'patrolRoute' && e.sourceId === 'npc' && e.targetId === 'npc-route')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'portalTarget' && e.sourceId === 'portal')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'beatTarget' && e.sourceId === 'beat' && e.targetId === 'gate')).toBe(true);
  });

  it('detects all 6 diagnostic codes, flags broken edges and warned nodes, and summarizes counts accurately', () => {
    const doc = addNodesToDoc(createBlankDungeonDocument({ title: 'Broken Flow' }), [
      makeNode('unwired-door', 'trigger', 'Unwired Door Trigger', [
        { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'door' } },
      ]),
      makeNode('unwired-msg', 'trigger', 'Blank Message Trigger', [
        { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'message', message: '   ' } },
      ]),
      makeNode('broken-link', 'pin', 'Broken Lever', [
        { kind: 'actionLink', triggerFlag: 1, actionFlag: 1, axis: 1, duration: 10, magnitude: 20, targetNodeId: 'ghost-node' },
      ]),
      makeNode('orphan-script', 'script', 'Orphan Rule', [
        { kind: 'scriptRule', triggerEvent: 'onInteract', conditionKeyId: 'missing-key', actions: [] },
      ]),
      makeNode('dead-portal', 'portal', 'Dead End Portal', [
        { kind: 'portalLink', targetStageId: '  ', portalKind: 'gate', lockKeyId: 'missing-key-2' },
      ]),
      makeNode('unused-wp', 'waypoint', 'Unused Patrol', [
        { kind: 'waypointPath', points: [[0, 0, 0], [2, 0, 0]], loop: false, waitSec: 0, speed: 1 },
      ]),
    ]);

    const graph = buildFlowGraph(doc);
    const codes = new Set(graph.diagnostics.map((d) => d.code));
    expect([...codes].sort()).toEqual([
      'BROKEN_TARGET_REF',
      'DEAD_END_PORTAL',
      'ORPHAN_SCRIPT',
      'UNREACHABLE_KEY',
      'UNUSED_WAYPOINT',
      'UNWIRED_TRIGGER',
    ]);

    expect(graph.edges.some((e) => e.sourceId === 'broken-link' && e.targetId === 'ghost-node' && e.broken)).toBe(true);
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    for (const id of ['unwired-door', 'unwired-msg', 'broken-link', 'orphan-script', 'dead-portal', 'unused-wp']) {
      expect(byId.get(id)?.hasWarning).toBe(true);
    }
    expect(graph.summary.warningCount).toBe(graph.diagnostics.filter((d) => d.severity === 'warn').length);
    expect(graph.summary.errorCount).toBe(graph.diagnostics.filter((d) => d.severity === 'error').length);
    expect(graph.summary.errorCount).toBe(3); // 1 BROKEN_TARGET_REF + 2 UNREACHABLE_KEY
    expect(graph.summary.warningCount).toBe(5); // 2 UNWIRED_TRIGGER + 1 ORPHAN_SCRIPT + 1 DEAD_END_PORTAL + 1 UNUSED_WAYPOINT
  });

  it('wires all 7 connection kinds undoably via wireFlowConnection and validates missing nodes/components', () => {
    const store = new ProjectStore(createBlankDungeonDocument({ title: 'Wire Test' }));
    store.addNode(makeNode('lever', 'pin', 'Lever', []));
    store.addNode(makeNode('trig', 'trigger', 'Plate', [
      { kind: 'trigger', shape: 'box', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'door' } },
    ]));
    store.addNode(makeNode('gate', 'pin', 'Gate', [{ kind: 'archRef', modelId: 41100 }]));
    store.addNode(makeNode('rule', 'script', 'Rule', [
      { kind: 'scriptRule', triggerEvent: 'onEnter', actions: [] },
    ]));
    store.addNode(makeNode('enc', 'encounter', 'Skeleton', [
      { kind: 'encounter', enemyId: 134, enemyName: 'Skeleton', count: 1, levelTier: 1 },
    ]));
    store.addNode(makeNode('npc', 'flat', 'Guide', [
      { kind: 'flat', textureArchive: 180, textureRecord: 1, npcProfile: { name: 'Guide', lines: ['Stay sharp.'] } },
    ]));
    store.addNode(makeNode('wp', 'waypoint', 'Loop Path', [
      { kind: 'waypointPath', points: [[0, 0, 0], [3, 0, 0]], loop: true, waitSec: 0, speed: 1 },
    ]));
    store.addNode(makeNode('beat', 'scenario', 'Open Gate', [
      { kind: 'scenarioBeat', beatKind: 'unlockGate', order: 1, title: 'Open', text: 'Pull lever.' },
    ]));

    expect(wireFlowConnection(store, { sourceNodeId: 'nope', targetNodeId: 'gate', wireKind: 'actionLink' }).ok).toBe(false);
    expect(wireFlowConnection(store, { sourceNodeId: 'lever', targetNodeId: 'nope', wireKind: 'actionLink' }).ok).toBe(false);
    expect(wireFlowConnection(store, { sourceNodeId: 'lever', targetNodeId: 'wp', wireKind: 'patrol' }).ok).toBe(false);
    expect(wireFlowConnection(store, { sourceNodeId: 'lever', targetNodeId: 'wp', wireKind: 'npcRoute' }).ok).toBe(false);

    expect(wireFlowConnection(store, { sourceNodeId: 'lever', targetNodeId: 'gate', wireKind: 'actionLink', origin: 'agent' }).ok).toBe(true);
    expect(wireFlowConnection(store, { sourceNodeId: 'trig', targetNodeId: 'gate', wireKind: 'trigger' }).ok).toBe(true);
    expect(wireFlowConnection(store, { sourceNodeId: 'trig', targetNodeId: 'rule', wireKind: 'scriptSource' }).ok).toBe(true);
    expect(wireFlowConnection(store, { sourceNodeId: 'rule', targetNodeId: 'gate', wireKind: 'scriptAction', actionType: 'unlock', value: 'done' }).ok).toBe(true);
    expect(wireFlowConnection(store, { sourceNodeId: 'enc', targetNodeId: 'wp', wireKind: 'patrol' }).ok).toBe(true);
    expect(wireFlowConnection(store, { sourceNodeId: 'npc', targetNodeId: 'wp', wireKind: 'npcRoute' }).ok).toBe(true);
    expect(wireFlowConnection(store, { sourceNodeId: 'beat', targetNodeId: 'gate', wireKind: 'beatTarget' }).ok).toBe(true);

    const wiredGraph = buildFlowGraph(store.activeDoc);
    expect(wiredGraph.diagnostics).toHaveLength(0);
    expect(wiredGraph.edges.some((e) => e.kind === 'actionLink' && e.sourceId === 'lever' && e.targetId === 'gate')).toBe(true);
    expect(wiredGraph.edges.some((e) => e.kind === 'triggerTarget' && e.sourceId === 'trig' && e.targetId === 'gate')).toBe(true);
    expect(wiredGraph.edges.some((e) => e.kind === 'scriptSource' && e.sourceId === 'trig' && e.targetId === 'rule')).toBe(true);
    expect(wiredGraph.edges.some((e) => e.kind === 'scriptAction' && e.sourceId === 'rule' && e.targetId === 'gate' && e.label === 'unlock:done')).toBe(true);
    expect(wiredGraph.edges.some((e) => e.kind === 'patrolRoute' && e.sourceId === 'enc' && e.targetId === 'wp')).toBe(true);
    expect(wiredGraph.edges.some((e) => e.kind === 'patrolRoute' && e.sourceId === 'npc' && e.targetId === 'wp')).toBe(true);
    expect(wiredGraph.edges.some((e) => e.kind === 'beatTarget' && e.sourceId === 'beat' && e.targetId === 'gate')).toBe(true);

    // Undo and redo restore beatTarget cleanly.
    expect(store.undo()).toBe(true);
    expect(buildFlowGraph(store.activeDoc).edges.some((e) => e.kind === 'beatTarget')).toBe(false);
    expect(store.redo()).toBe(true);
    expect(buildFlowGraph(store.activeDoc).edges.some((e) => e.kind === 'beatTarget')).toBe(true);
  });

  it('evaluates box and sphere ambient zones with exact falloffMeters smooth weights and blends fog and audio', () => {
    const boxZone: StageAmbientZone = {
      key: 'zone-box',
      shape: 'box',
      center: [0, 0, 0],
      halfExtents: [10, 5, 10],
      falloffMeters: 4,
      ambientSound: 'drip',
      musicTrack: 'crypt-theme',
      fogOverride: { mode: 'exp2', color: [1, 0, 0], start: 10, end: 100, density: 0.04, excludeSky: true },
    };
    const sphereZone: StageAmbientZone = {
      key: 'zone-sphere',
      shape: 'sphere',
      center: [12, 0, 0],
      radius: 6,
      falloffMeters: 4,
      ambientSound: 'wind',
      musicTrack: 'shrine-theme',
      fogOverride: { mode: 'exp2', color: [0, 0, 1], start: 20, end: 200, density: 0.08, excludeSky: true },
    };
    const hardZone: StageAmbientZone = {
      key: 'zone-hard',
      shape: 'box',
      center: [-30, 0, 0],
      halfExtents: [5, 5, 5],
      ambientSound: 'echo',
    };

    // Outside everything and empty input.
    expect(evaluateAmbientZones([], [0, 0, 0])).toEqual({
      zoneKeys: [],
      primaryKey: null,
      weight: 0,
      fogOverride: null,
      lightOverride: null,
      lightWeight: 0,
    });
    expect(evaluateAmbientZones([boxZone], [10.01, 0, 0]).primaryKey).toBeNull();

    // Hard step when falloffMeters is omitted (default 0).
    expect(evaluateAmbientZones([hardZone], [-25, 0, 0]).weight).toBe(1);
    expect(evaluateAmbientZones([hardZone], [-24.99, 0, 0]).weight).toBe(0);

    // Box smooth falloff: innerDist = 2 / 4 = 0.5 -> smoothstep = 0.5; innerDist = 4 -> 1.
    expect(evaluateAmbientZones([boxZone], [8, 0, 0]).weight).toBeCloseTo(0.5, 6);
    expect(evaluateAmbientZones([boxZone], [6, 0, 0]).weight).toBeCloseTo(1, 6);
    // Exact outer edge has innerDist = 0 -> weight 0.
    expect(evaluateAmbientZones([boxZone], [10, 0, 0]).primaryKey).toBeNull();

    // Sphere smooth falloff: innerDist = 1 / 4 = 0.25 -> smoothstep(0.25) = 0.15625.
    expect(evaluateAmbientZones([sphereZone], [17, 0, 0]).weight).toBeCloseTo(0.15625, 6);

    // Overlap at x = 8: box innerDist = 2 (weight 0.5), sphere dist = 4, innerDist = 2 (weight 0.5).
    const blend = evaluateAmbientZones([boxZone, sphereZone], [8, 0, 0]);
    expect(blend.zoneKeys).toEqual(['zone-box', 'zone-sphere']);
    expect(blend.primaryKey).toBe('zone-box');
    expect(blend.weight).toBeCloseTo(0.5, 6);
    expect(blend.ambientSound).toBe('drip');
    expect(blend.musicTrack).toBe('crypt-theme');
    expect(blend.fogOverride?.color[0]).toBeCloseTo(0.5, 6);
    expect(blend.fogOverride?.color[1]).toBeCloseTo(0, 6);
    expect(blend.fogOverride?.color[2]).toBeCloseTo(0.5, 6);
    expect(blend.fogOverride?.density).toBeCloseTo(0.06, 6);

    // At x = 9: box innerDist = 1 (w = 0.15625), sphere dist = 3, innerDist = 3 (w = 0.84375).
    const sphereDom = evaluateAmbientZones([boxZone, sphereZone], [9, 0, 0]);
    expect(sphereDom.primaryKey).toBe('zone-sphere');
    expect(sphereDom.ambientSound).toBe('wind');
    expect(sphereDom.musicTrack).toBe('shrine-theme');
    expect(sphereDom.fogOverride?.color[0]).toBeCloseTo(0.15625, 5);
    expect(sphereDom.fogOverride?.color[2]).toBeCloseTo(0.84375, 5);
    expect(sphereDom.fogOverride?.density).toBeCloseTo(0.04 * 0.15625 + 0.08 * 0.84375, 5);
  });

  it('tracks zone transitions in SimulationEngine, logs zone events once per entry, updates HUD, and resets cleanly', () => {
    const doc = createBlankDungeonDocument({ title: 'Zone Engine Test' });
    const sim = new SimulationEngine();
    const zones: StageAmbientZone[] = [
      {
        key: 'z-hall',
        shape: 'box',
        center: [0, 0, 0],
        halfExtents: [6, 4, 6],
        ambientSound: 'torch',
        musicTrack: 'hall-theme',
        fogOverride: { mode: 'exp', color: [0.2, 0.3, 0.4], start: 5, end: 50, density: 0.03, excludeSky: true },
      },
      {
        key: 'z-sanctum',
        shape: 'sphere',
        center: [20, 0, 0],
        radius: 5,
        ambientSound: 'choir',
      },
    ];

    expect(sim.snapshotHud(doc, false, false).activeZone).toBeNull();

    const s1 = sim.stepAmbientZones(zones, [0, 0, 0]);
    expect(s1.primaryKey).toBe('z-hall');
    expect(sim.eventLog.filter((e) => e.event === 'zone')).toHaveLength(1);
    expect(sim.eventLog.find((e) => e.event === 'zone')?.nodeId).toBe('z-hall');
    expect(sim.snapshotHud(doc, false, false).activeZone).toEqual({
      key: 'z-hall',
      weight: 1,
      ambientSound: 'torch',
      musicTrack: 'hall-theme',
      fogColor: [0.2, 0.3, 0.4],
      fogDensity: 0.03,
    });

    // Staying in same primary zone does not emit duplicate event.
    sim.stepAmbientZones(zones, [1, 0, 0]);
    expect(sim.eventLog.filter((e) => e.event === 'zone')).toHaveLength(1);

    // Moving to a new primary zone logs a new zone event.
    sim.stepAmbientZones(zones, [20, 0, 0]);
    expect(sim.eventLog.filter((e) => e.event === 'zone')).toHaveLength(2);
    expect(sim.eventLog.filter((e) => e.event === 'zone')[1]?.nodeId).toBe('z-sanctum');

    // Leaving clears currentZone and HUD.
    sim.stepAmbientZones(zones, [100, 0, 0]);
    expect(sim.currentZone).toBeNull();
    expect(sim.snapshotHud(doc, false, false).activeZone).toBeNull();

    // resetForStageSwitch and reset clear active zone state so re-entry logs fresh events.
    sim.stepAmbientZones(zones, [0, 0, 0]);
    expect(sim.eventLog.filter((e) => e.event === 'zone')).toHaveLength(3);
    sim.resetForStageSwitch('stage-next');
    expect(sim.currentZone).toBeNull();
    expect(sim.snapshotHud(doc, false, false).activeZone).toBeNull();
    sim.stepAmbientZones(zones, [0, 0, 0]);
    expect(sim.eventLog.filter((e) => e.event === 'zone')).toHaveLength(4);

    sim.reset();
    expect(sim.currentZone).toBeNull();
    expect(sim.eventLog).toHaveLength(0);
    sim.stepAmbientZones(zones, [0, 0, 0]);
    expect(sim.eventLog.filter((e) => e.event === 'zone')).toHaveLength(1);
  });

  it('lowers atmosphere.ambientZones to DFU sidecar (zero .cs) and DFO scripts.json/manifest.json', async () => {
    const project = createBlankProjectV4({ title: 'Ambient Zone Export' });
    const stage = project.stages[project.entryStageId]!;
    const zones: StageAmbientZone[] = [
      {
        key: 'zone-crypt-fog',
        shape: 'box',
        center: [4, 2, 4],
        halfExtents: [6, 3, 6],
        falloffMeters: 2,
        ambientSound: 'wind_low',
        musicTrack: 'dungeon_01',
        fogOverride: { mode: 'exp2', color: [0.1, 0.15, 0.2], start: 4, end: 40, density: 0.05, excludeSky: true },
      },
    ];
    stage.environment.atmosphere.ambientZones = zones;

    const dfuTarget = await loadTarget('../../targets/src/dfu.ts', 'dfuTarget');
    const dfoTarget = await loadTarget('../../targets/src/dfo.ts', 'dfoTarget');
    const dfuRes = await dfuTarget.compile(project);
    expect(dfuRes.files.some((f) => f.path.endsWith('.cs'))).toBe(false);
    const zoneFile = dfuRes.files.find((f) => f.path === 'AstrolabeScripts/ambient-zones.json');
    expect(zoneFile).toBeDefined();
    expect(JSON.parse(decoder.decode(zoneFile!.bytes))).toEqual({ ambientZones: zones.map((z) => ({ ...z, position: z.center })) });
    const dfuManifest = JSON.parse(decoder.decode(dfuRes.files.find((f) => f.path === 'AstrolabeScripts/manifest.json')!.bytes));
    expect(dfuManifest.sidecars).toContain('AstrolabeScripts/ambient-zones.json');

    const dfoRes = await dfoTarget.compile(project);
    const dfoManifest = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/manifest.json')!.bytes));
    expect(dfoManifest.ambientZoneCount).toBe(1);
    const dfoScripts = JSON.parse(decoder.decode(dfoRes.files.find((f) => f.path === 'dfo/scripts.json')!.bytes));
    expect(dfoScripts.ambientZones).toEqual(zones);
  });
});
