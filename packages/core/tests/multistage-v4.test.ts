import { describe, expect, it } from 'vitest';
import {
  applyMat3,
  AUTHORING_SCHEMA_VERSION_V4,
  BlobStore,
  buildPrimMesh,
  createTwoRoomCryptFixture,
  degToFileRot,
  migrateDocumentToV4,
  nodeRotationMat3,
  packAstrolabeProjectV4,
  ProjectStore,
  rdbEulerToMat3,
  rmbEulerToMat3,
  STAGE_KIND_RULES,
  unpackAstrolabeProjectV4,
  viewStage,
  type PrimShape,
} from '@astrolabe/core';

describe('Wave A1: multi-stage v4 schema, BlobStore, ProjectStore, and transform alignment', () => {
  it('migrates v3 documents losslessly to v4 and projects views in O(1) reference equality', () => {
    const v3 = createTwoRoomCryptFixture();
    const v4 = migrateDocumentToV4(v3);
    expect(v4.schema).toBe(AUTHORING_SCHEMA_VERSION_V4);
    expect(v4.stageOrder).toEqual(['stage-main']);
    expect(STAGE_KIND_RULES.dungeon.defaultCutaway).toBe(true);
    expect(STAGE_KIND_RULES.outdoor_parcel.supportsTerrain).toBe(true);

    const view = viewStage(v4);
    expect(view.nodes).toBe(v4.stages['stage-main']!.nodes);
    expect(view.rootOrder).toEqual(v3.rootOrder);
    expect(Object.keys(view.nodes)).toEqual(Object.keys(v3.nodes));
    expect(view.focusNodeId).toBe(v3.focusNodeId);
  });

  it('maintains session-scoped active stage, per-stage undo stacks, and cross-stage unique node IDs', () => {
    const v3 = createTwoRoomCryptFixture();
    const store = new ProjectStore(v3);
    const revBeforeSwitch = store.version;
    const extStage = store.createStage({ name: 'Courtyard', kind: 'outdoor_parcel' });

    expect(store.currentStageId).toBe(extStage.id);
    expect(store.canUndo('stage-main')).toBe(false);
    expect(store.canUndo(extStage.id)).toBe(false);
    expect(store.version).toBeGreaterThan(revBeforeSwitch);

    const sharedPrefixId = store.allocId('room-b-shrine');
    expect(Object.hasOwn(store.snapshot.stages['stage-main']!.nodes, sharedPrefixId)).toBe(false);

    store.transactStage('Add courtyard marker', (draft) => {
      draft.nodes[sharedPrefixId] = {
        id: sharedPrefixId,
        parentId: null,
        name: 'Courtyard Marker',
        kind: 'spawn',
        t: [10, 0, 10],
        r: [0, 0, 0],
        s: [1, 1, 1],
        components: [{ kind: 'spawn', tag: 'courtyard-entry', isStarting: true }],
      };
      draft.rootOrder.push(sharedPrefixId);
    });

    expect(store.canUndo(extStage.id)).toBe(true);
    expect(store.canUndo('stage-main')).toBe(false);

    // Edit main stage independently, switch back to exterior, and verify undo isolates cleanly.
    expect(store.switchStage('stage-main')).toBe(true);
    store.transactStage('Move pedestal', (draft) => {
      draft.nodes['room-b-pedestal']!.t = [34, 0, 12];
    });
    expect(store.undo(extStage.id)).toBe(true);
    expect(store.snapshot.stages[extStage.id]!.nodes[sharedPrefixId]).toBeUndefined();
    expect(store.snapshot.stages['stage-main']!.nodes['room-b-pedestal']!.t).toEqual([34, 0, 12]);
  });

  it('packs and unpacks v4 projects with SHA-256 BlobStore asset closure verification', async () => {
    const v4 = migrateDocumentToV4(createTwoRoomCryptFixture());
    const blobs = new BlobStore();
    const payload = new Uint8Array([80, 79, 73, 77, 1, 2, 3, 4]);
    const hash = await blobs.put(payload);
    v4.assets[hash] = { hash, kind: 'poim', byteLength: payload.byteLength, label: 'pillar.mesh' };

    const archive = await packAstrolabeProjectV4(v4, blobs);
    const unpacked = await unpackAstrolabeProjectV4(archive);
    expect(unpacked.project.id).toBe(v4.id);
    expect(unpacked.blobs.get(hash)).toEqual(payload);

    // Missing asset in closure must fail cleanly on pack.
    await expect(packAstrolabeProjectV4(v4, new BlobStore())).rejects.toThrow(/Missing required asset blob/);
  });

  it('distinguishes RMB (Ry*Rx*Rz) from RDB (Rz*Rx*Ry) rotation order and honors node.q', () => {
    const rot = degToFileRot([25, 45, 30]);
    const mRdb = rdbEulerToMat3(rot);
    const mRmb = rmbEulerToMat3(rot);
    const sample = applyMat3(mRdb, [1, 2, 3]);
    const sampleRmb = applyMat3(mRmb, [1, 2, 3]);
    const diff = Math.hypot(sample[0] - sampleRmb[0], sample[1] - sampleRmb[1], sample[2] - sampleRmb[2]);
    expect(diff).toBeGreaterThan(0.1);

    // Node quaternion takes precedence when present.
    const qNodeMat = nodeRotationMat3({ r: [0, 0, 0], q: [0, Math.SQRT1_2, 0, Math.SQRT1_2] });
    const rotated = applyMat3(qNodeMat, [1, 0, 0]);
    expect(Math.abs(rotated[2] + 1)).toBeLessThan(1e-5);
  });

  it('generates outward-wound triangles on all buildPrimMesh shapes', () => {
    const shapes: PrimShape[] = ['box', 'cylinder', 'cone', 'prism', 'wedge', 'archway'];
    for (const shape of shapes) {
      const built = buildPrimMesh({
        kind: 'prim',
        shape,
        size: [2, 3, 2],
        textureArchive: 74,
        textureRecord: 1,
      });
      // Every closed prim centroid lies strictly inside its outer hull; check at least majority outward,
      // and 100% outward on convex shapes.
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const p of built.points) {
        cx += p[0];
        cy += p[1];
        cz += p[2];
      }
      cx /= built.points.length;
      cy /= built.points.length;
      cz /= built.points.length;

      let outwardCount = 0;
      let inwardCount = 0;
      for (const f of built.faces) {
        const p0 = built.points[f.points[0]!]!;
        const p1 = built.points[f.points[1]!]!;
        const p2 = built.points[f.points[2]!]!;
        const ax = p1[0] - p0[0];
        const ay = p1[1] - p0[1];
        const az = p1[2] - p0[2];
        const bx = p2[0] - p0[0];
        const by = p2[1] - p0[1];
        const bz = p2[2] - p0[2];
        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;
        const mx = (p0[0] + p1[0] + p2[0]) / 3 - cx;
        const my = (p0[1] + p1[1] + p2[1]) / 3 - cy;
        const mz = (p0[2] + p1[2] + p2[2]) / 3 - cz;
        const dot = nx * mx + ny * my + nz * mz;
        if (dot > 0) outwardCount++;
        else if (dot < 0) inwardCount++;
      }
      if (shape !== 'archway') {
        expect(outwardCount, `${shape} inward faces=${inwardCount}`).toBe(built.faces.length);
      } else {
        // On non-convex archway, inner jamb faces point away from their jamb center; verify top/outer faces point out.
        expect(outwardCount).toBeGreaterThanOrEqual(8);
      }
    }
  });
});
