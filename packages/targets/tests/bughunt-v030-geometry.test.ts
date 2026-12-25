import { describe, expect, it } from 'vitest';
import {
  createBlankDungeonDocument,
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  fileRotToQuat,
  migrateDocumentToV4,
  nodeFileRotation,
  type DocNode,
} from '@astrolabe/core';
import { bunnyfallTarget, dfoTarget, dfuTarget, runTargetsCli } from '@astrolabe/targets';

const decoder = new TextDecoder();

function docWith(nodes: DocNode[]) {
  const doc = createBlankDungeonDocument({ title: 'Geometry' });
  for (const n of nodes) {
    doc.nodes[n.id] = n;
    doc.rootOrder.push(n.id);
  }
  return doc;
}

function quadNode(s: [number, number, number]): DocNode {
  return {
    id: 'quad', parentId: null, name: 'Quad', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s,
    components: [{ kind: 'mesh', points: [[0, 0, 0], [100, 100, 0], [100, 100, 100], [0, 0, 100]], faces: [{ points: [0, 1, 2, 3], texture: [74, 2] }] }],
  } as DocNode;
}

async function bunnyModel(s: [number, number, number]) {
  const res = await bunnyfallTarget.compile(docWith([quadNode(s)]));
  const file = res.files.find((f) => /^Models\/\d+\.json$/.test(f.path))!;
  return JSON.parse(decoder.decode(file.bytes)) as { positions: number[]; normals: number[] };
}

describe('C-P0-08 Bunnyfall bakes node scale into model vertices', () => {
  it('changes positions when scale changes and keeps normals unit length and perpendicular', async () => {
    const unit = await bunnyModel([1, 1, 1]);
    const scaled = await bunnyModel([2, 3, 4]);
    expect(scaled.positions).not.toEqual(unit.positions);
    expect(scaled.positions[3]! / unit.positions[3]!).toBeCloseTo(2, 2);
    expect(scaled.positions[4]! / unit.positions[4]!).toBeCloseTo(3, 2);
    expect(scaled.positions[8]! / unit.positions[8]!).toBeCloseTo(4, 2);
    const [nx, ny, nz] = scaled.normals;
    expect(Math.hypot(nx!, ny!, nz!)).toBeCloseTo(1, 3);
    const p = scaled.positions;
    const edge = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!];
    expect(nx! * edge[0]! + ny! * edge[1]! + nz! * edge[2]!).toBeCloseTo(0, 3);
  });
});

describe('C-P0-09 DFO mesh ids stay unique for colliding slugs', () => {
  it('gives a-b and a_b distinct mesh ids', async () => {
    const mk = (id: string, shape: string): DocNode => ({
      id, parentId: null, name: 'box', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'prim', shape, size: [4, 4, 4], textureArchive: 74, textureRecord: 2 }],
    } as DocNode);
    const res = await dfoTarget.compile(docWith([mk('a-b', 'box'), mk('a_b', 'wedge')]));
    const meshes = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/meshes.json')!.bytes));
    const list = Array.isArray(meshes) ? meshes : meshes.meshes;
    const ids = list.map((m: { id: string }) => m.id);
    expect(new Set(ids).size).toBe(2);
    const entities = JSON.parse(decoder.decode(res.files.find((f) => f.path === 'dfo/entities.json')!.bytes));
    const refs = (Array.isArray(entities) ? entities : entities.entities).filter((e: any) => e.kind === 'customMesh').map((e: any) => e.meshId);
    expect(new Set(refs).size).toBe(2);
    expect(res.diagnostics.some((d) => d.code === 'DFO_MESH_ID_COLLISION')).toBe(false);
  });
});

describe('C-P1-33 single-stage compiles keep the facet ledger and stage index', () => {
  it('reports the same unsupported facet rows with and without stageId', async () => {
    const project = migrateDocumentToV4(createTwoRoomCryptFixture());
    const entry = project.stages[project.entryStageId]!;
    entry.environment = { ...defaultStageEnvironment('dungeon'), liquids: [{ key: 'pool', kind: 'water', t: [4, 0, 4], size: [6, 6], depth: 1.5, color: [0.1, 0.3, 0.6, 0.7], swimmable: true }] };
    const single = await dfuTarget.compile(project, { stageId: project.entryStageId });
    const multi = await dfuTarget.compile(project);
    const rows = (r: typeof single) => r.ledger.filter((e) => e.subject?.kind === 'stageFeature').map((e) => `${e.componentKind}:${e.disposition}`);
    expect(rows(single).length).toBeGreaterThan(0);
    expect(rows(single)).toEqual(rows(multi));
    expect(single.files.some((f) => f.path === 'AstrolabeScripts/stages.json')).toBe(true);
    expect(single.summary.zeroSilentDrops).toBe(true);
    expect(single.summary.unsupportedCount).toBe(multi.summary.unsupportedCount);
  });
});

describe('C-P2-19 mesh faces naming missing vertices', () => {
  it('compiles with a diagnostic instead of throwing', async () => {
    const bad: DocNode = {
      id: 'bad', parentId: null, name: 'Bad', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1],
      components: [{ kind: 'mesh', points: [[0, 0, 0], [100, 0, 0], [0, 0, 100]], faces: [{ points: [0, 1, 7], texture: [74, 2] }] }],
    } as DocNode;
    const res = await dfuTarget.compile(docWith([bad]));
    expect(res.diagnostics.some((d) => d.code === 'HANDOFF_BAD_FACE_INDEX')).toBe(true);
  });
});

describe('C-P2-21 CLI target lookup ignores prototype keys', () => {
  it('rejects toString as a target with exit code 2', async () => {
    const res = await runTargetsCli(['compile', '--target', 'toString']);
    expect(res.exitCode).toBe(2);
  });
});

describe('DFO ledger uses authoritative quaternion rotation', () => {
  it('prints nodeFileRotation rather than stale node.r when non-yaw tilt comes from q', async () => {
    const node: DocNode = {
      id: 'tilted', parentId: null, name: 'Tilted', kind: 'prim', t: [0, 0, 0], r: [0, 0, 0], q: fileRotToQuat([256, 0, 0]), s: [1, 1, 1],
      components: [{ kind: 'prim', shape: 'box', size: [2, 2, 2], textureArchive: 74, textureRecord: 2 }],
    } as DocNode;
    const res = await dfoTarget.compile(docWith([node]));
    const row = res.ledger.find((e) => e.nodeId === 'tilted')!;
    expect(row.reason).toContain(`[${nodeFileRotation(node).join(', ')}]`);
    expect(row.reason).not.toContain('[0, 0, 0]');
  });
});
