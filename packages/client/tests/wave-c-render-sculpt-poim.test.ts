import fs from 'node:fs';
import { collectOverlayLineVerts } from '../src/studio/render/overlayLines.ts';
import { brushLineVerts } from './support/overlayLines.ts';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyTerrainBrush,
  createFlatTerrainData,
  createTwoRoomCryptFixture,
  defaultStageEnvironment,
  encodePoimBlob,
  encodeTerrainBlob,
  sampleTerrainHeight,
  type DocNode,
  type PoimMeshComponent,
  type StageGround,
  type StageLiquidPlane,
} from '@astrolabe/core';
import { parseGlbToPoim, parseObjToPoim } from '@astrolabe/spatial';
import { buildStageLiquidChunks } from '../src/studio/render/liquidMeshes.ts';
import { buildLandTerrainChunks } from '../src/studio/render/terrainMeshBuilder.ts';
import { buildStageGroundChunks } from '../src/studio/render/rmbMeshBuilder.ts';
import { buildPoimNodeGeometry } from '../src/studio/render/poimRender.ts';
import { collectSceneGeometry } from '../src/studio/render/chunkBatcher.ts';

function buildMinimalGlbTriangle(): Uint8Array {
  const pos = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]);
  const uv = new Float32Array([0, 0, 1, 0, 0, 1]);
  const idx = new Uint16Array([0, 1, 2, 0]); // padded to 4-byte boundary

  const binLen = pos.byteLength + uv.byteLength + idx.byteLength;
  const bin = new Uint8Array(binLen);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(uv.buffer), pos.byteLength);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength + uv.byteLength);

  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: binLen }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: uv.byteLength },
      { buffer: 0, byteOffset: pos.byteLength + uv.byteLength, byteLength: 6 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    meshes: [{ name: 'TriMesh', primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    nodes: [{ mesh: 0, translation: [1, 2, 3], scale: [1, 1, 1] }],
  };
  const rawJson = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPadLen = (4 - (rawJson.byteLength % 4)) % 4;
  const jsonChunkLen = rawJson.byteLength + jsonPadLen;
  const jsonChunk = new Uint8Array(jsonChunkLen);
  jsonChunk.fill(0x20);
  jsonChunk.set(rawJson, 0);

  const totalLen = 12 + 8 + jsonChunkLen + 8 + bin.byteLength;
  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);
  view.setUint32(12, jsonChunkLen, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonChunk, 20);
  const binOff = 20 + jsonChunkLen;
  view.setUint32(binOff, bin.byteLength, true);
  view.setUint32(binOff + 4, 0x004e4942, true); // 'BIN\0'
  out.set(bin, binOff + 8);
  return out;
}

function crossY(positions: Float32Array, indices: Uint32Array, triOffset = 0): number {
  const i0 = indices[triOffset]! * 3;
  const i1 = indices[triOffset + 1]! * 3;
  const i2 = indices[triOffset + 2]! * 3;
  const ax = positions[i1]! - positions[i0]!;
  const az = positions[i1 + 2]! - positions[i0 + 2]!;
  const bx = positions[i2]! - positions[i0]!;
  const bz = positions[i2 + 2]! - positions[i0 + 2]!;
  return az * bx - ax * bz;
}

describe('Wave C: liquid slabs, sculpted land terrain, POIM rendering, and viewport budgets', () => {
  it('emits translucent liquid slabs with distinct colors, emissive glow, tiled UVs, and +Y CW winding', () => {
    const liquids: StageLiquidPlane[] = [
      { key: 'w1', kind: 'water', t: [0, -0.5, 0], size: [16, 12], depth: 2, color: [0.16, 0.56, 0.86, 0.6], swimmable: true },
      { key: 'l1', kind: 'lava', t: [20, -1, 0], size: [12, 12], depth: 1.5, color: [1.0, 0.34, 0.08, 0.88], swimmable: false },
      { key: 'a1', kind: 'acid', t: [40, -1, 0], size: [8, 8], depth: 1, color: [0.36, 0.96, 0.22, 0.72], swimmable: false },
      { key: 's1', kind: 'swamp', t: [60, -0.2, 0], size: [20, 20], depth: 1, color: [0.28, 0.44, 0.24, 0.8], swimmable: true },
    ];
    const chunks = buildStageLiquidChunks(liquids, 'fallback');
    expect(chunks).toHaveLength(4);

    const byKind = new Map(liquids.map((l, i) => [l.kind, chunks[i]!]));
    for (const c of chunks) {
      expect(c.alpha).toBeGreaterThan(0.1);
      expect(c.alpha).toBeLessThan(1.0);
      expect(c.isShellOrCeiling).toBe(false);
      expect(crossY(c.positions, c.indices, 0)).toBeGreaterThan(0);
      expect(crossY(c.positions, c.indices, 3)).toBeGreaterThan(0);
      // Underside face points downward for submerged Walk Mode views.
      expect(c.normals[4 * 3 + 1]).toBeLessThan(0);
      expect(crossY(c.positions, c.indices, 6)).toBeLessThan(0);
    }

    expect(byKind.get('lava')!.emissive).toBeGreaterThan(0.5);
    expect(byKind.get('acid')!.emissive).toBeGreaterThan(0.4);
    expect(byKind.get('water')!.emissive).toBeLessThan(0.2);
    expect(byKind.get('swamp')!.emissive).toBeLessThan(0.2);

    // Distinct tints across all four liquid types.
    const tintSigs = new Set(chunks.map((c) => `${c.tints[0]!.toFixed(2)},${c.tints[1]!.toFixed(2)},${c.tints[2]!.toFixed(2)}`));
    expect(tintSigs.size).toBe(4);
    // Tiled UVs scale with world dimensions (16 / 4 = 4, 12 / 4 = 3).
    expect(byKind.get('water')!.uvs[2]).toBeCloseTo(4, 3);
    expect(byKind.get('water')!.uvs[5]).toBeCloseTo(3, 3);
  });

  it('builds smooth +Y CW land terrain meshes, handles missing blobs, and reflects brush deformation', () => {
    const ground: Extract<StageGround, { mode: 'land' }> = {
      mode: 'land',
      terrainBlobHash: 'hash-flat',
      config: {
        terrainFile: 'terrain.bin',
        gridX: 9,
        gridZ: 9,
        origin: [-8, -8],
        cellSize: 2,
        baseY: 0,
        splatPalette: [{ name: 'grass', tileMeters: 4 }],
      },
    };

    const empty = buildLandTerrainChunks(ground, undefined);
    expect(empty.chunks).toHaveLength(0);
    expect(empty.spatial).toHaveLength(0);

    const flat = createFlatTerrainData(9, 9, 2, 0);
    const flatBytes = encodeTerrainBlob(flat);
    const builtFlat = buildLandTerrainChunks(ground, flatBytes);
    expect(builtFlat.chunks).toHaveLength(1);
    expect(builtFlat.spatial).toHaveLength(1);
    const fChunk = builtFlat.chunks[0]!;
    expect(fChunk.positions.length / 3).toBe(81);
    expect(fChunk.indices.length / 3).toBe(8 * 8 * 2);
    expect(crossY(fChunk.positions, fChunk.indices, 0)).toBeGreaterThan(0);
    expect(fChunk.normals[1]).toBeCloseTo(1, 4);

    // Raise center hill with terrain brush and re-encode.
    const sculpted = applyTerrainBrush(flat, 0, 0, [-8, -8], { mode: 'raise', radiusM: 5, strength: 2.5 });
    expect(sculpted.modifiedCells).toBeGreaterThan(0);
    const sculptedBytes = encodeTerrainBlob(sculpted.data);
    const sculptedGround: Extract<StageGround, { mode: 'land' }> = { ...ground, terrainBlobHash: 'hash-hill' };

    const doc = createTwoRoomCryptFixture();
    const env = defaultStageEnvironment('outdoor_parcel');
    env.ground = sculptedGround;
    const viaBuilder = buildStageGroundChunks(doc, env, () => null, (hash) => (hash === 'hash-hill' ? sculptedBytes : undefined));
    expect(viaBuilder.chunks).toHaveLength(1);
    expect(viaBuilder.spatial).toHaveLength(1);

    const hChunk = viaBuilder.chunks[0]!;
    const centerIdx = 4 * 9 + 4;
    expect(hChunk.positions[centerIdx * 3 + 1]).toBeCloseTo(sampleTerrainHeight(sculpted.data, 0, 0, [-8, -8]), 3);
    expect(hChunk.positions[centerIdx * 3 + 1]!).toBeGreaterThan(1.5);
    // Slope adjacent to peak should tilt normal away from pure +Y.
    const slopeIdx = 4 * 9 + 3;
    expect(Math.abs(hChunk.normals[slopeIdx * 3]!)).toBeGreaterThan(0.05);
    expect(hChunk.normals[slopeIdx * 3 + 1]!).toBeGreaterThan(0.1);
  });

  it('roundtrips .obj and .glb POIM blobs honoring transforms, hiddenFaces, materialOverrides, and physicsShape', () => {
    const objText = [
      'v 0 0 0',
      'v 2 0 0',
      'v 2 2 0',
      'v 0 2 0',
      'usemtl stone',
      'f 1 2 3',
      'usemtl glass',
      'f 1 3 4',
    ].join('\n');
    const objMesh = parseObjToPoim(objText, 'SplitQuad');
    const objBlob = encodePoimBlob(objMesh);
    const glassMatIdx = objMesh.groups.find((g) => g.name === 'glass')!.materialIndex;

    const poimComp: PoimMeshComponent = {
      kind: 'poimMesh',
      assetHash: 'poim-obj',
      physicsShape: 'prim',
      hiddenFaces: [0],
      materialOverrides: {
        [glassMatIdx]: { tint: [0.2, 0.8, 0.9], alpha: 0.55, emissive: 0.45 },
      },
    };
    const node: DocNode = {
      id: 'poim-1',
      parentId: null,
      name: 'Crystal Pane',
      kind: 'poim',
      t: [10, 1, 5],
      r: [0, 0, 0],
      s: [2, 1, 1],
      components: [poimComp],
    };

    const objBuilt = buildPoimNodeGeometry(node, poimComp, objBlob, 'root', 0);
    // Face 0 (stone) was hidden, leaving only group 1 (glass).
    expect(objBuilt.parts).toHaveLength(1);
    const part = objBuilt.parts[0]!;
    expect(part.alpha).toBeCloseTo(0.55, 3);
    expect(part.emissive).toBeCloseTo(0.45, 3);
    expect(part.tint).toEqual([0.2, 0.8, 0.9]);
    expect(part.indices.length).toBe(3);
    // Transform t=[10,1,5], s=[2,1,1] shifts vertex 1, imported as (-2,0,0), to (6,1,5).
    expect(part.positions[3]).toBeCloseTo(6, 3);
    expect(part.positions[4]).toBeCloseTo(1, 3);
    expect(part.positions[5]).toBeCloseTo(5, 3);
    expect(objBuilt.spatial).toHaveLength(1);
    expect(objBuilt.spatial[0]!.indices.length).toBe(3);

    // physicsShape 'box' emits a 12-triangle AABB collider; 'none' emits a pick-only mesh.
    const boxBuilt = buildPoimNodeGeometry(node, { ...poimComp, physicsShape: 'box', hiddenFaces: [] }, objBlob, 'root', 0);
    expect(boxBuilt.spatial).toHaveLength(1);
    expect(boxBuilt.spatial[0]!.indices.length).toBe(36);

    const noneBuilt = buildPoimNodeGeometry(node, { ...poimComp, physicsShape: 'none', hiddenFaces: [] }, objBlob, 'root', 0);
    expect(noneBuilt.spatial).toEqual([expect.objectContaining({ editorOnly: true })]);

    // doubleSided doubles rendered triangle count.
    const dsBuilt = buildPoimNodeGeometry(node, { ...poimComp, doubleSided: true }, objBlob, 'root', 0);
    expect(dsBuilt.parts[0]!.indices.length).toBe(6);

    // .glb roundtrip via collectSceneGeometry with getBlob callback.
    const glbBytes = buildMinimalGlbTriangle();
    const glbMesh = parseGlbToPoim(glbBytes, 'GlbTri');
    const glbBlob = encodePoimBlob(glbMesh);
    const doc = createTwoRoomCryptFixture();
    const glbNode: DocNode = {
      id: 'poim-glb-1',
      parentId: doc.rootOrder[0] ?? null,
      name: 'GLB Relic',
      kind: 'poim',
      t: [0, 0, 0],
      r: [0, 0, 0],
      s: [1, 1, 1],
      components: [{ kind: 'poimMesh', assetHash: 'poim-glb', physicsShape: 'convex' }],
    };
    doc.nodes[glbNode.id] = glbNode;
    if (glbNode.parentId && doc.children[glbNode.parentId]) {
      doc.children[glbNode.parentId]!.push(glbNode.id);
    }
    const scene = collectSceneGeometry(doc, () => null, 'bunnyfall', {
      getBlob: (h) => (h === 'poim-glb' ? glbBlob : undefined),
    });
    const glbPart = scene.dynamicParts.find((p) => p.nodeId === 'poim-glb-1');
    expect(glbPart).toBeDefined();
    expect(glbPart!.positions[0]).toBeCloseTo(-1, 3);
    expect(glbPart!.positions[1]).toBeCloseTo(2, 3);
    expect(glbPart!.positions[2]).toBeCloseTo(3, 3);
    const glbSpatial = scene.spatialInstances.find((s) => s.nodeId === 'poim-glb-1');
    expect(glbSpatial?.indices.length).toBe(36);
  });

  it('emits brass/verdigris sculpt brush circle lines only in editor mode and respects LOC/innerHTML budgets', () => {
    const raiseVerts = brushLineVerts(
      { active: true, mode: 'raise', radiusM: 4, strength: 1, targetHeight: 0 },
      [5, 1, 3],
    );
    expect(raiseVerts.length).toBe((32 + 2) * 2 * 7);
    expect(raiseVerts[3]!).toBeGreaterThan(0.75); // brass R
    expect(raiseVerts[5]!).toBeLessThan(0.4); // brass B

    const lowerVerts = brushLineVerts(
      { active: true, mode: 'lower', radiusM: 4, strength: 1, targetHeight: 0 },
      [5, 1, 3],
    );
    expect(lowerVerts[3]!).toBeLessThan(0.45); // verdigris R
    expect(lowerVerts[4]!).toBeGreaterThan(0.6); // verdigris G

    const doc = createTwoRoomCryptFixture();
    const walkLines = collectOverlayLineVerts(doc, {
      target: [0, 0, 0],
      playabilityOverlay: false,
      subSelect: 'whole',
      pickedFaceTri: null,
      tool: 'walk',
      ghostPreview: null,
      walkMode: true,
      selectedNodeId: null,
      sculptBrush: { active: true, mode: 'raise', radiusM: 4, strength: 1, targetHeight: 0 },
      sculptHoverPos: [0, 0, 0],
    });
    expect(walkLines.length).toBe(0);

    const vpPath = path.resolve(__dirname, '../src/studio/webglViewport.ts');
    const vpText = fs.readFileSync(vpPath, 'utf8');
    expect(vpText.split(/\r?\n/).length).toBeLessThanOrEqual(750);
    expect(vpText).not.toMatch(/\binnerHTML\b/);
  });
});
