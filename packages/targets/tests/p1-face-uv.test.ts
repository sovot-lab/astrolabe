import { describe, expect, it } from 'vitest';
import { buildPrimMesh, createBlankDungeonDocument, type DocComponent, type FaceUvAlign, type PrimComponent } from '@astrolabe/core';
import { bunnyfallTarget } from '@astrolabe/targets';
import { addNode, json } from './p1ExportHelper.ts';

const box: PrimComponent = { kind: 'prim', shape: 'box', size: [4, 3, 2], textureArchive: 75, textureRecord: 3 };
const all = (uv: FaceUvAlign) => Object.fromEntries(buildPrimMesh(box).faces.map((_, i) => [i, uv]));

async function model(component: DocComponent) {
  const doc = createBlankDungeonDocument({ title: 'Faces' });
  addNode(doc, 'r0', [{ kind: 'gridCell', x: 0, z: 0, isStartingBlock: true, blockName: 'NBF00001.RDB' } as DocComponent], [0, 0, 0], null);
  addNode(doc, 'b', [component], [4, 0, 4], 'r0');
  const res = await bunnyfallTarget.compile(doc);
  const out = json(res, /^Models\//);
  return { positions: out.positions as number[], normals: out.normals as number[], uvs: out.uvs as number[], codes: res.diagnostics.map((d) => d.code) };
}

/** The studio's mapping: one repeat per 3.2 m on the dominant plane, then scale, rotation, and offset. */
function studio(p: number[], n: number[], uv: FaceUvAlign): [number, number] {
  const [x, y, z] = p.map((v) => v / 3.2) as [number, number, number];
  const [nx, ny, nz] = n.map(Math.abs) as [number, number, number];
  const base = ny >= nx && ny >= nz ? [x, z] : nx >= nz ? [z, -y] : [x, -y];
  const u = base[0]! * (uv.scale?.[0] ?? 1);
  const v = base[1]! * (uv.scale?.[1] ?? 1);
  const a = ((uv.angle ?? 0) * Math.PI) / 180;
  return [u * Math.cos(a) - v * Math.sin(a) + (uv.offset?.[0] ?? 0), u * Math.sin(a) + v * Math.cos(a) + (uv.offset?.[1] ?? 0)];
}

/**
 * Exported UVs (v negated) must be the studio's, up to the per-face mirroring the default export already has.
 * The mirror signs come from the unaligned export of the same vertex layout.
 */
function expectAligned(plain: Awaited<ReturnType<typeof model>>, aligned: Awaited<ReturnType<typeof model>>, uv: FaceUvAlign) {
  expect(aligned.positions).toEqual(plain.positions);
  for (let i = 0; i < plain.uvs.length / 2; i++) {
    const p = plain.positions.slice(i * 3, i * 3 + 3);
    const n = plain.normals.slice(i * 3, i * 3 + 3);
    const ref = studio(p, n, {});
    const mirror = (axis: 0 | 1) => {
      const got = axis === 0 ? plain.uvs[i * 2]! : -plain.uvs[i * 2 + 1]!;
      return Math.abs(ref[axis]) < 1e-6 ? 0 : Math.sign(got * ref[axis]);
    };
    const [mu, mv] = [mirror(0), mirror(1)];
    const want = studio(p, n, uv);
    if (mu !== 0) expect(aligned.uvs[i * 2]).toBeCloseTo(mu * want[0], 3);
    if (mv !== 0) expect(-aligned.uvs[i * 2 + 1]!).toBeCloseTo(mv * want[1], 3);
  }
}

describe('Bunnyfall face texture alignment', () => {
  for (const uv of [
    { scale: [3, 5] as [number, number], offset: [0.25, 0.5] as [number, number] },
    { scale: [3, 5] as [number, number], offset: [0.25, 0.5] as [number, number], angle: 90 },
    { scale: [2, 2] as [number, number], angle: 30 },
  ]) {
    it(`carries prim alignment ${JSON.stringify(uv)}`, async () => {
      expectAligned(await model(box), await model({ ...box, faceUvs: all(uv) }), uv);
    });

    it(`carries edited mesh alignment ${JSON.stringify(uv)}`, async () => {
      const built = buildPrimMesh(box);
      const mesh = (faceUv?: FaceUvAlign) => ({ kind: 'mesh', points: built.points, faces: built.faces.map((f) => ({ ...f, ...(faceUv ? { uv: faceUv } : {}) })) }) as DocComponent;
      expectAligned(await model(mesh()), await model(mesh(uv)), uv);
    });
  }

  it('warns when rotation and uneven scale cannot both be kept', async () => {
    const res = await model({ ...box, faceUvs: all({ scale: [3, 5], angle: 30 }) });
    expect(res.codes).toContain('BF_FACE_UV_SKEW');
  });
});
