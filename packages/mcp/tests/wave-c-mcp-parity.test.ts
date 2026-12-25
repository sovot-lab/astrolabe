import { describe, expect, it } from 'vitest';
import {
  decodePoimBlob,
  decodeTerrainBlob,
  sampleTerrainHeight,
  type PoimMeshComponent,
  type StageLiquidPlane,
} from '@astrolabe/core';
import {
  AstrolabeAgentEngine,
  handleJsonRpcRequest,
  MCP_TOOLS,
  READ_ONLY_TOOLS,
} from '../src/index.ts';

async function rpcListTools(engine: AstrolabeAgentEngine) {
  const res = await handleJsonRpcRequest(engine, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect(res?.error).toBeUndefined();
  return (res?.result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }).tools;
}

const SAMPLE_OBJ_CUBE = [
  'v -1 -1 -1',
  'v  1 -1 -1',
  'v  1  1 -1',
  'v -1  1 -1',
  'v -1 -1  1',
  'v  1 -1  1',
  'v  1  1  1',
  'v -1  1  1',
  'usemtl stone',
  'f 1 2 3 4',
  'f 5 8 7 6',
  'f 1 5 6 2',
  'f 2 6 7 3',
  'f 3 7 8 4',
  'f 4 8 5 1',
].join('\n');

/** Builds a valid binary glTF 2.0 (.glb) containing a single indexed triangle. */
function buildSyntheticTriangleGlb(): Uint8Array {
  const positions = new Float32Array([
    0, 0, 0,
    2, 0, 0,
    0, 3, 0,
  ]);
  const indices = new Uint16Array([0, 1, 2]);
  const posBytes = new Uint8Array(positions.buffer);
  const idxBytes = new Uint8Array(indices.buffer);
  // Pad BIN chunk to 4-byte alignment
  const rawBinLen = posBytes.byteLength + idxBytes.byteLength;
  const binLen = (rawBinLen + 3) & ~3;
  const binChunk = new Uint8Array(binLen);
  binChunk.set(posBytes, 0);
  binChunk.set(idxBytes, posBytes.byteLength);

  const gltfJson = JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'TriMesh',
        primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
      },
    ],
    nodes: [{ mesh: 0, translation: [1, 2, 3], scale: [1, 1, 1] }],
  });

  const enc = new TextEncoder();
  const rawJson = enc.encode(gltfJson);
  const jsonLen = (rawJson.byteLength + 3) & ~3;
  const jsonChunk = new Uint8Array(jsonLen);
  jsonChunk.fill(0x20); // space padding per glTF spec
  jsonChunk.set(rawJson, 0);

  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);

  let off = 12;
  view.setUint32(off, jsonLen, true);
  view.setUint32(off + 4, 0x4e4f534a, true); // 'JSON'
  out.set(jsonChunk, off + 8);
  off += 8 + jsonLen;

  view.setUint32(off, binLen, true);
  view.setUint32(off + 4, 0x004e4942, true); // 'BIN\0'
  out.set(binChunk, off + 8);
  return out;
}

describe('Wave C MCP parity: liquids, terrain sculpting, and custom POIM meshes', () => {
  it('registers all 5 new write tools with expectedRevision locking and 94 total tools', async () => {
    const engine = new AstrolabeAgentEngine();
    const tools = await rpcListTools(engine);
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);

    const byName = new Map(tools.map((t) => [t.name, t]));
    const props = (name: string) =>
      (byName.get(name)?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;

    for (const writeTool of [
      'add_liquid_plane',
      'update_liquid_plane',
      'sculpt_terrain',
      'import_custom_mesh',
      'update_poim_mesh',
    ]) {
      expect(READ_ONLY_TOOLS.has(writeTool)).toBe(false);
      expect(props(writeTool).expectedRevision).toMatchObject({ type: 'number' });
    }

    expect(byName.get('add_liquid_plane')?.inputSchema.required).toEqual(['kind']);
    expect(byName.get('update_liquid_plane')?.inputSchema.required).toEqual(['key']);
    expect(byName.get('import_custom_mesh')?.inputSchema.required).toEqual(['format', 'data', 'name']);
    expect(byName.get('update_poim_mesh')?.inputSchema.required).toEqual(['nodeId']);
  });

  it('adds, updates, and removes liquid planes on active and explicit stages with validation and conflict lock', async () => {
    const engine = new AstrolabeAgentEngine();
    const otherStage = engine.projectStore.createStage({ name: 'Basin', kind: 'outdoor_parcel', switchTo: false });

    const water = (await engine.callTool('add_liquid_plane', {
      kind: 'water',
      name: 'Hall Pool',
      position: [4, -1, 6],
      size: [14, 10],
      depth: 3,
      swimmable: true,
      color: [0.1, 0.4, 0.7, 0.75],
    })) as { ok: boolean; key: string; count: number };
    expect(water.ok).toBe(true);
    expect(water.count).toBe(1);

    const lava = (await engine.callTool('add_liquid_plane', {
      kind: 'lava',
      stageId: otherStage.id,
      damagePerSec: 20,
      damageElement: 'fire',
    })) as { ok: boolean; key: string; count: number };
    expect(lava.ok).toBe(true);
    expect(lava.count).toBe(1);

    const stageLava = engine.projectStore.snapshot.stages[otherStage.id]!.environment.liquids[0]!;
    expect(stageLava.damagePerSec).toBe(20);
    expect(stageLava.damageElement).toBe('fire');
    expect(stageLava.swimmable).toBe(false);

    const updated = (await engine.callTool('update_liquid_plane', {
      key: water.key,
      kind: 'acid',
      name: 'Toxic Pool',
      depth: 4.5,
      damagePerSec: 12,
      damageElement: 'poison',
      fogDensity: 0.25,
      fogColor: [0.2, 0.6, 0.1],
      flowUv: [0.1, -0.05],
    })) as { ok: boolean; liquid: StageLiquidPlane; count: number };
    expect(updated.ok).toBe(true);
    expect(updated.count).toBe(1);
    expect(updated.liquid).toMatchObject({
      key: water.key,
      kind: 'acid',
      name: 'Toxic Pool',
      t: [4, -1, 6],
      size: [14, 10],
      depth: 4.5,
      damagePerSec: 12,
      damageElement: 'poison',
      fogDensity: 0.25,
      fogColor: [0.2, 0.6, 0.1],
      flowUv: [0.1, -0.05],
    });

    const removed = (await engine.callTool('update_liquid_plane', {
      key: water.key,
      remove: true,
    })) as { ok: boolean; removed: boolean; count: number };
    expect(removed.ok).toBe(true);
    expect(removed.removed).toBe(true);
    expect(removed.count).toBe(0);

    // Validation errors
    await expect(engine.callTool('add_liquid_plane', { kind: 'slime' })).rejects.toThrow(/kind/);
    await expect(engine.callTool('add_liquid_plane', { kind: 'water', size: [-1, 4] })).rejects.toThrow(/size/);
    await expect(engine.callTool('add_liquid_plane', { kind: 'water', color: [1, 2, 0, 1] })).rejects.toThrow(/color/);
    await expect(engine.callTool('update_liquid_plane', { key: 'missing-key' })).rejects.toThrow(/not found/);
    await expect(engine.callTool('update_liquid_plane', { key: lava.key, stageId: 'missing-stage' })).rejects.toThrow(/not found/);

    // Optimistic lock
    const conflict = (await engine.callTool('add_liquid_plane', {
      kind: 'swamp',
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('initializes and sculpts terrain blobs via single and multi-stroke calls with validation and conflict lock', async () => {
    const engine = new AstrolabeAgentEngine();
    expect(engine.projectStore.currentStage.environment.ground.mode).not.toBe('land');

    // First call initializes 33x33 flat ALND blob and applies multi-stroke raise + flatten
    const res1 = (await engine.callTool('sculpt_terrain', {
      strokes: [
        { mode: 'raise', x: 0, z: 0, radiusM: 8, strength: 2.5 },
        { mode: 'smooth', x: 0, z: 0, radiusM: 6, strength: 0.5 },
      ],
    })) as { ok: boolean; terrainBlobHash: string; modifiedCells: number; sampleHeight: number };

    expect(res1.ok).toBe(true);
    expect(res1.terrainBlobHash).toMatch(/^[0-9a-f]{64}$/);
    expect(res1.modifiedCells).toBeGreaterThan(0);
    expect(res1.sampleHeight).toBeGreaterThan(0.5);

    const ground1 = engine.projectStore.currentStage.environment.ground;
    expect(ground1.mode).toBe('land');
    if (ground1.mode !== 'land') throw new Error('expected land ground');
    expect(ground1.config.gridX).toBe(33);
    expect(ground1.config.gridZ).toBe(33);
    expect(ground1.terrainBlobHash).toBe(res1.terrainBlobHash);

    const blob1 = engine.projectStore.blobs.get(res1.terrainBlobHash);
    expect(blob1).toBeDefined();
    const decoded1 = decodeTerrainBlob(blob1!);
    expect(sampleTerrainHeight(decoded1, 0, 0, ground1.config.origin)).toBeCloseTo(res1.sampleHeight, 5);

    // Second call uses single-stroke arguments against the existing blob
    const res2 = (await engine.callTool('sculpt_terrain', {
      mode: 'lower',
      x: 0,
      z: 0,
      radiusM: 6,
      strength: 3.0,
    })) as { ok: boolean; terrainBlobHash: string; modifiedCells: number; sampleHeight: number };
    expect(res2.ok).toBe(true);
    expect(res2.terrainBlobHash).not.toBe(res1.terrainBlobHash);
    expect(res2.sampleHeight).toBeLessThan(res1.sampleHeight);

    // Validation errors
    await expect(engine.callTool('sculpt_terrain', { strokes: [] })).rejects.toThrow(/non-empty/);
    await expect(engine.callTool('sculpt_terrain', {
      mode: 'erode',
      x: 0,
      z: 0,
      radiusM: 4,
      strength: 1,
    })).rejects.toThrow(/mode/);
    await expect(engine.callTool('sculpt_terrain', {
      mode: 'raise',
      x: 0,
      z: 0,
      radiusM: 0,
      strength: 1,
    })).rejects.toThrow(/radiusM/);

    // Optimistic lock
    const conflict = (await engine.callTool('sculpt_terrain', {
      mode: 'raise',
      x: 0,
      z: 0,
      radiusM: 4,
      strength: 1,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('imports OBJ and synthetic GLB meshes into BlobStore and patches poimMesh properties', async () => {
    const engine = new AstrolabeAgentEngine();

    // 1. Import Wavefront OBJ cube
    const objRes = (await engine.callTool('import_custom_mesh', {
      format: 'obj',
      data: SAMPLE_OBJ_CUBE,
      name: 'Stone Cube',
      position: [2, 1, -3],
      physicsShape: 'box',
      doubleSided: true,
    })) as { ok: boolean; nodeId: string; assetHash: string; vertexCount: number; triangleCount: number };

    expect(objRes.ok).toBe(true);
    expect(objRes.assetHash).toMatch(/^[0-9a-f]{64}$/);
    expect(objRes.vertexCount).toBe(8);
    expect(objRes.triangleCount).toBe(12);

    const objNode = engine.projectStore.activeDoc.nodes[objRes.nodeId]!;
    expect(objNode.kind).toBe('poim');
    expect(objNode.t).toEqual([2, 1, -3]);
    expect(objNode.components[0]).toEqual({
      kind: 'poimMesh',
      assetHash: objRes.assetHash,
      physicsShape: 'box',
      doubleSided: true,
    });
    const objBlob = engine.projectStore.blobs.get(objRes.assetHash);
    expect(objBlob).toBeDefined();
    expect(decodePoimBlob(objBlob!).indices.length).toBe(36);

    // 2. Import synthetic binary GLB triangle
    const glbBytes = buildSyntheticTriangleGlb();
    const glbBase64 = Buffer.from(glbBytes).toString('base64');
    const glbRes = (await engine.callTool('import_custom_mesh', {
      format: 'glb',
      data: glbBase64,
      name: 'GLB Triangle',
      position: [-4, 0, 5],
      parentId: objRes.nodeId,
    })) as { ok: boolean; nodeId: string; assetHash: string; vertexCount: number; triangleCount: number };

    expect(glbRes.ok).toBe(true);
    expect(glbRes.vertexCount).toBe(3);
    expect(glbRes.triangleCount).toBe(1);

    const glbBlob = engine.projectStore.blobs.get(glbRes.assetHash);
    expect(glbBlob).toBeDefined();
    const decodedGlb = decodePoimBlob(glbBlob!);
    expect(decodedGlb.positions[0]).toBeCloseTo(-1, 5);
    expect(decodedGlb.positions[1]).toBeCloseTo(2, 5);
    expect(decodedGlb.positions[2]).toBeCloseTo(3, 5);

    // 3. Patch poimMesh component via update_poim_mesh
    const patched = (await engine.callTool('update_poim_mesh', {
      nodeId: objRes.nodeId,
      physicsShape: 'prim',
      doubleSided: false,
      hiddenFaces: [1, 3, 1],
      materialOverrides: {
        0: { tint: [0.8, 0.5, 0.2], alpha: 0.9, emissive: 0.4 },
      },
    })) as { ok: boolean; component: PoimMeshComponent };
    expect(patched.ok).toBe(true);
    expect(patched.component).toEqual({
      kind: 'poimMesh',
      assetHash: objRes.assetHash,
      physicsShape: 'prim',
      doubleSided: false,
      hiddenFaces: [1, 3],
      materialOverrides: {
        0: { tint: [0.8, 0.5, 0.2], alpha: 0.9, emissive: 0.4 },
      },
    });

    // Clear nullable fields
    const cleared = (await engine.callTool('update_poim_mesh', {
      nodeId: objRes.nodeId,
      hiddenFaces: null,
      materialOverrides: null,
    })) as { ok: boolean; component: PoimMeshComponent };
    expect(cleared.component.hiddenFaces).toBeUndefined();
    expect(cleared.component.materialOverrides).toBeUndefined();

    // Validation errors
    await expect(engine.callTool('import_custom_mesh', {
      format: 'fbx',
      data: 'x',
      name: 'Bad',
    })).rejects.toThrow(/format/);
    await expect(engine.callTool('import_custom_mesh', {
      format: 'glb',
      data: 'not!valid!base64',
      name: 'Bad GLB',
    })).rejects.toThrow(/base64/);
    await expect(engine.callTool('import_custom_mesh', {
      format: 'obj',
      data: SAMPLE_OBJ_CUBE,
      name: 'Bad Parent',
      parentId: 'missing-parent',
    })).rejects.toThrow(/Parent node/);

    const light = (await engine.callTool('add_light', { t: [0, 2, 0] })) as { nodeId: string };
    await expect(engine.callTool('update_poim_mesh', {
      nodeId: light.nodeId,
      physicsShape: 'none',
    })).rejects.toThrow(/poimMesh/);
    await expect(engine.callTool('update_poim_mesh', {
      nodeId: objRes.nodeId,
      hiddenFaces: [-1],
    })).rejects.toThrow(/hiddenFaces/);
    await expect(engine.callTool('update_poim_mesh', {
      nodeId: objRes.nodeId,
      materialOverrides: { 0: { alpha: 1.5 } },
    })).rejects.toThrow(/alpha/);

    // Optimistic lock
    const conflictImport = (await engine.callTool('import_custom_mesh', {
      format: 'obj',
      data: SAMPLE_OBJ_CUBE,
      name: 'Locked',
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflictImport.ok).toBe(false);
    expect(conflictImport.error).toBe('REVISION_CONFLICT');

    const conflictUpdate = (await engine.callTool('update_poim_mesh', {
      nodeId: objRes.nodeId,
      physicsShape: 'convex',
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflictUpdate.ok).toBe(false);
    expect(conflictUpdate.error).toBe('REVISION_CONFLICT');
  });
});
