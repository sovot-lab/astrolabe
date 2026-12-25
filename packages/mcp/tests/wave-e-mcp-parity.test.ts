import { describe, expect, it } from 'vitest';
import {
  decodeTerrainBlob,
  sampleTerrainHeight,
  type FlatComponent,
  type PoimMeshComponent,
  type StageSplatEntry,
} from '@astrolabe/core';
import {
  DEFAULT_SPLAT_PALETTE,
  NATURE_SCATTER_PRESETS,
} from '@astrolabe/spatial';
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

/** Minimal valid 1x1 white PNG bytes. */
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe,
  0xd4, 0xef, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

/** Builds a valid binary glTF 2.0 (.glb) with one triangle and an optional embedded PNG texture on material 0. */
function buildSyntheticGlb(withTexture: boolean): Uint8Array {
  const positions = new Float32Array([
    0, 0, 0,
    2, 0, 0,
    0, 2, 0,
  ]);
  const indices = new Uint16Array([0, 1, 2]);
  const posBytes = new Uint8Array(positions.buffer);
  const idxBytes = new Uint8Array(indices.buffer);

  const imgOffset = (posBytes.byteLength + idxBytes.byteLength + 3) & ~3;
  const rawBinLen = withTexture ? imgOffset + TINY_PNG.byteLength : posBytes.byteLength + idxBytes.byteLength;
  const binLen = (rawBinLen + 3) & ~3;
  const binChunk = new Uint8Array(binLen);
  binChunk.set(posBytes, 0);
  binChunk.set(idxBytes, posBytes.byteLength);
  if (withTexture) {
    binChunk.set(TINY_PNG, imgOffset);
  }

  const bufferViews: Array<Record<string, unknown>> = [
    { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength },
    { buffer: 0, byteOffset: posBytes.byteLength, byteLength: idxBytes.byteLength },
  ];
  const gltf: Record<string, unknown> = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: binLen }],
    bufferViews,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [
      {
        name: 'TexturedTri',
        primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
      },
    ],
    nodes: [{ mesh: 0 }],
  };

  if (withTexture) {
    bufferViews.push({ buffer: 0, byteOffset: imgOffset, byteLength: TINY_PNG.byteLength });
    gltf.images = [{ bufferView: 2, mimeType: 'image/png', name: 'albedo.png' }];
    gltf.textures = [{ source: 0 }];
    gltf.materials = [
      {
        name: 'TexturedMat',
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
        },
      },
    ];
  }

  const rawJson = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLen = (rawJson.byteLength + 3) & ~3;
  const jsonChunk = new Uint8Array(jsonLen);
  jsonChunk.fill(0x20);
  jsonChunk.set(rawJson, 0);

  const totalLen = 12 + 8 + jsonLen + 8 + binLen;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);

  let off = 12;
  view.setUint32(off, jsonLen, true);
  view.setUint32(off + 4, 0x4e4f534a, true);
  out.set(jsonChunk, off + 8);
  off += 8 + jsonLen;

  view.setUint32(off, binLen, true);
  view.setUint32(off + 4, 0x004e4942, true);
  out.set(binChunk, off + 8);
  return out;
}

describe('Wave E MCP parity: terrain splats, nature scatter, GLB textures, and POIM texture overrides', () => {
  it('registers all 3 new tools with expected read/write policy and 94 total tools', async () => {
    const engine = new AstrolabeAgentEngine();
    const tools = await rpcListTools(engine);
    expect(tools.length).toBe(94);
    expect(MCP_TOOLS.length).toBe(94);

    const byName = new Map(tools.map((t) => [t.name, t]));
    const props = (name: string) =>
      (byName.get(name)?.inputSchema.properties ?? {}) as Record<string, Record<string, unknown>>;

    expect(READ_ONLY_TOOLS.has('list_terrain_splats')).toBe(true);
    expect(byName.has('list_terrain_splats')).toBe(true);
    expect(props('list_terrain_splats').expectedRevision).toBeUndefined();

    for (const writeTool of ['paint_terrain_splat', 'scatter_nature']) {
      expect(READ_ONLY_TOOLS.has(writeTool)).toBe(false);
      expect(byName.has(writeTool)).toBe(true);
      expect(props(writeTool).expectedRevision).toMatchObject({ type: 'number' });
    }
  });

  it('lists DEFAULT_SPLAT_PALETTE and NATURE_SCATTER_PRESETS, and prefers custom stage palette', async () => {
    const engine = new AstrolabeAgentEngine();
    const resDefault = (await engine.callTool('list_terrain_splats', {
      expectedRevision: 9999,
    })) as {
      ok: boolean;
      isLand: boolean;
      splatPalette: readonly unknown[];
      natureScatterPresets: readonly unknown[];
    };

    expect(resDefault.ok).toBe(true);
    expect(resDefault.isLand).toBe(false);
    expect(resDefault.splatPalette).toEqual(DEFAULT_SPLAT_PALETTE);
    expect(resDefault.natureScatterPresets).toEqual(NATURE_SCATTER_PRESETS);

    const customPalette: StageSplatEntry[] = [
      { name: 'Moss', tileMeters: 3 },
      { name: 'Cobble', tileMeters: 2 },
    ];
    engine.projectStore.transactStage('Set custom palette', (draft) => {
      draft.environment.ground = {
        mode: 'land',
        config: {
          terrainFile: 'custom.alnd',
          gridX: 33,
          gridZ: 33,
          origin: [-32, -32],
          cellSize: 2,
          baseY: 0,
          splatPalette: customPalette,
        },
        terrainBlobHash: '',
      };
    });

    const resCustom = (await engine.callTool('list_terrain_splats')) as {
      ok: boolean;
      isLand: boolean;
      splatPalette: StageSplatEntry[];
    };
    expect(resCustom.ok).toBe(true);
    expect(resCustom.isLand).toBe(true);
    expect(resCustom.splatPalette).toEqual(customPalette);
  });

  it('initializes land terrain, paints splats by index and preset name, and enforces revision locking', async () => {
    const engine = new AstrolabeAgentEngine();

    const first = (await engine.callTool('paint_terrain_splat', {
      splatIndex: 2,
      x: 0,
      z: 0,
      radiusM: 6,
    })) as {
      ok: boolean;
      terrainBlobHash: string;
      splatIndex: number;
      modifiedCells: number;
      revision: number;
    };

    expect(first.ok).toBe(true);
    expect(first.terrainBlobHash).toMatch(/^[0-9a-f]{64}$/);
    expect(first.splatIndex).toBe(2);
    expect(first.modifiedCells).toBeGreaterThan(0);

    const stage = engine.projectStore.snapshot.stages[engine.projectStore.currentStageId]!;
    expect(stage.environment.ground.mode).toBe('land');
    if (stage.environment.ground.mode === 'land') {
      expect(stage.environment.ground.terrainBlobHash).toBe(first.terrainBlobHash);
      expect(stage.environment.ground.config.gridX).toBe(33);
      expect(stage.environment.ground.config.gridZ).toBe(33);
      expect(stage.environment.ground.config.splatPalette.length).toBe(DEFAULT_SPLAT_PALETTE.length);
    }

    const decoded = decodeTerrainBlob(engine.projectStore.blobs.get(first.terrainBlobHash)!);
    // Center cell (16, 16) corresponds to world (0, 0) for 33x33 cellSize=2 origin=[-32, -32].
    expect(decoded.splats[16 * 33 + 16]).toBe(2);

    const multi = (await engine.callTool('paint_terrain_splat', {
      strokes: [
        { splatName: 'rock', x: 8, z: 0, radiusM: 4 },
        { splatName: 'road', x: -8, z: 0, radiusM: 4 },
      ],
    })) as {
      ok: boolean;
      terrainBlobHash: string;
      splatIndex: number;
      modifiedCells: number;
    };

    expect(multi.ok).toBe(true);
    expect(multi.terrainBlobHash).not.toBe(first.terrainBlobHash);
    expect(multi.modifiedCells).toBeGreaterThan(0);
    const roadEntry = DEFAULT_SPLAT_PALETTE.find((e) => e.name.toLowerCase() === 'road')!;
    expect(multi.splatIndex).toBe(roadEntry.index);

    // Validation errors
    await expect(engine.callTool('paint_terrain_splat', {
      splatIndex: 16,
      x: 0,
      z: 0,
      radiusM: 4,
    })).rejects.toThrow(/splatIndex/);
    await expect(engine.callTool('paint_terrain_splat', {
      splatName: 'obsidian',
      x: 0,
      z: 0,
      radiusM: 4,
    })).rejects.toThrow(/splatName/);
    await expect(engine.callTool('paint_terrain_splat', {
      x: 0,
      z: 0,
      radiusM: 4,
    })).rejects.toThrow(/splatIndex/);
    await expect(engine.callTool('paint_terrain_splat', {
      strokes: [],
    })).rejects.toThrow(/non-empty/);
    await expect(engine.callTool('paint_terrain_splat', {
      splatIndex: 1,
      x: 0,
      z: 0,
      radiusM: 0,
    })).rejects.toThrow(/radiusM/);

    // Optimistic lock
    const conflict = (await engine.callTool('paint_terrain_splat', {
      splatIndex: 1,
      x: 0,
      z: 0,
      radiusM: 4,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('scatters nature flats under a single undoable Nature Scatter group and respects terrain height', async () => {
    const engine = new AstrolabeAgentEngine();

    // Sculpt a hill so placed scatter nodes sit above Y=0
    const sculpt = (await engine.callTool('sculpt_terrain', {
      mode: 'raise',
      x: 0,
      z: 0,
      radiusM: 16,
      strength: 2.0,
    })) as { ok: boolean; terrainBlobHash: string; revision: number };
    expect(sculpt.ok).toBe(true);
    const stageAfterSculpt = engine.projectStore.snapshot.stages[engine.projectStore.currentStageId]!;
    if (stageAfterSculpt.environment.ground.mode !== 'land') {
      throw new Error('Expected land mode after sculpt');
    }
    const terrainData = decodeTerrainBlob(engine.projectStore.blobs.get(sculpt.terrainBlobHash)!);
    const origin = stageAfterSculpt.environment.ground.config.origin;

    const scatter = (await engine.callTool('scatter_nature', {
      preset: 'trees',
      x: 0,
      z: 0,
      radiusM: 12,
      count: 6,
      minSpacingM: 2.5,
      seed: 42,
      textureArchive: 502,
      textureRecords: [0, 1, 2],
    })) as {
      ok: boolean;
      groupId: string;
      createdNodeIds: string[];
      revision: number;
    };

    expect(scatter.ok).toBe(true);
    expect(scatter.createdNodeIds.length).toBe(6);

    const nodes = engine.projectStore.activeDoc.nodes;
    const groupNode = nodes[scatter.groupId]!;
    expect(groupNode).toBeDefined();
    expect(groupNode.name).toBe('Nature Scatter');
    expect(groupNode.kind).toBe('room');

    for (const childId of scatter.createdNodeIds) {
      const child = nodes[childId]!;
      expect(child.parentId).toBe(scatter.groupId);
      expect(child.kind).toBe('flat');
      const flat = child.components[0] as FlatComponent;
      expect(flat.kind).toBe('flat');
      expect(flat.textureArchive).toBe(502);
      expect([0, 1, 2]).toContain(flat.textureRecord);
      const expectedY = sampleTerrainHeight(terrainData, child.t[0], child.t[2], origin);
      expect(child.t[1]).toBeCloseTo(expectedY, 4);
      expect(child.t[1]).toBeGreaterThan(0);
    }

    // One undo removes both the Nature Scatter group and all created flats
    engine.projectStore.undo();
    expect(engine.projectStore.activeDoc.nodes[scatter.groupId]).toBeUndefined();
    for (const childId of scatter.createdNodeIds) {
      expect(engine.projectStore.activeDoc.nodes[childId]).toBeUndefined();
    }

    // Validation errors and revision lock
    await expect(engine.callTool('scatter_nature', {
      preset: 'flowers',
      x: 0,
      z: 0,
      radiusM: 10,
      count: 3,
    })).rejects.toThrow(/preset/);
    await expect(engine.callTool('scatter_nature', {
      preset: 'rocks',
      x: 0,
      z: 0,
      radiusM: 10,
      count: 0,
    })).rejects.toThrow(/count/);
    await expect(engine.callTool('scatter_nature', {
      preset: 'bushes',
      x: 0,
      z: 0,
      radiusM: 10,
      count: 2,
      textureRecords: [],
    })).rejects.toThrow(/textureRecords/);

    const conflict = (await engine.callTool('scatter_nature', {
      preset: 'rocks',
      x: 0,
      z: 0,
      radiusM: 10,
      count: 2,
      expectedRevision: 0,
    })) as { ok: boolean; error: string };
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toBe('REVISION_CONFLICT');
  });

  it('extracts embedded GLB textures into BlobStore and accepts texture overrides in update_poim_mesh', async () => {
    const engine = new AstrolabeAgentEngine();

    // 1. GLB with embedded PNG texture
    const texturedGlb = buildSyntheticGlb(true);
    const texRes = (await engine.callTool('import_custom_mesh', {
      format: 'glb',
      data: Buffer.from(texturedGlb).toString('base64'),
      name: 'Textured Triangle',
    })) as {
      ok: boolean;
      nodeId: string;
      assetHash: string;
      extractedTextures: number;
    };

    expect(texRes.ok).toBe(true);
    expect(texRes.extractedTextures).toBe(1);
    const texNode = engine.projectStore.activeDoc.nodes[texRes.nodeId]!;
    const texComp = texNode.components[0] as PoimMeshComponent;
    const texSha = texComp.materialOverrides?.[0]?.textureSha;
    expect(texSha).toMatch(/^[0-9a-f]{64}$/);
    const storedBytes = engine.projectStore.blobs.get(texSha!);
    expect(storedBytes).toEqual(TINY_PNG);

    // 2. GLB without embedded textures
    const plainGlb = buildSyntheticGlb(false);
    const plainRes = (await engine.callTool('import_custom_mesh', {
      format: 'glb',
      data: Buffer.from(plainGlb).toString('base64'),
      name: 'Plain Triangle',
    })) as {
      ok: boolean;
      nodeId: string;
      extractedTextures: number;
    };
    expect(plainRes.ok).toBe(true);
    expect(plainRes.extractedTextures).toBe(0);
    const plainComp = engine.projectStore.activeDoc.nodes[plainRes.nodeId]!.components[0] as PoimMeshComponent;
    expect(plainComp.materialOverrides).toBeUndefined();

    // 3. Patch classic textureArchive/textureRecord and textureSha via update_poim_mesh
    const patched = (await engine.callTool('update_poim_mesh', {
      nodeId: plainRes.nodeId,
      materialOverrides: {
        0: {
          tint: [0.9, 0.9, 0.9],
          textureArchive: 74,
          textureRecord: 3,
          textureSha: texSha,
        },
      },
    })) as { ok: boolean; component: PoimMeshComponent };

    expect(patched.ok).toBe(true);
    expect(patched.component.materialOverrides?.[0]).toEqual({
      tint: [0.9, 0.9, 0.9],
      textureArchive: 74,
      textureRecord: 3,
      textureSha: texSha,
    });

    // Validation errors on new materialOverrides fields
    await expect(engine.callTool('update_poim_mesh', {
      nodeId: plainRes.nodeId,
      materialOverrides: { 0: { textureSha: 'not-a-sha' } },
    })).rejects.toThrow(/textureSha/);
    await expect(engine.callTool('update_poim_mesh', {
      nodeId: plainRes.nodeId,
      materialOverrides: { 0: { textureArchive: 511 } },
    })).rejects.toThrow(/textureArchive/);
    await expect(engine.callTool('update_poim_mesh', {
      nodeId: plainRes.nodeId,
      materialOverrides: { 0: { textureRecord: 256 } },
    })).rejects.toThrow(/textureRecord/);
  });
});
