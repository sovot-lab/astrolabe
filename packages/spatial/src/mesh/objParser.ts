import { MAX_POIM_VERTICES, type PoimMaterialGroup, type PoimMeshData } from '@astrolabe/core';
import { computeSmoothNormals } from './meshShared.ts';

// OBJ and glTF sources are right-handed and the world is left-handed, so import negates X and swaps winding.

function resolveObjIndex(raw: string, count: number): number {
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n === 0) return -1;
  return n > 0 ? n - 1 : count + n;
}

/** Parses Wavefront .obj text into indexed PoimMeshData with fan triangulation and material groups. */
export function parseObjToPoim(objText: string, name = 'Custom Mesh'): PoimMeshData {
  const srcPos: number[] = [];
  const srcNorm: number[] = [];
  const srcUv: number[] = [];
  const outPos: number[] = [];
  const outNorm: number[] = [];
  const outUv: number[] = [];
  const outIdx: number[] = [];
  const vertMap = new Map<string, number>();
  const matIndices = new Map<string, number>();
  const groups: PoimMaterialGroup[] = [];
  let activeGroup: PoimMaterialGroup = { name: 'default', materialIndex: 0, indexStart: 0, indexCount: 0 };
  matIndices.set('default', 0);
  const unlit: number[] = [];

  const commitGroup = () => {
    if (activeGroup.indexCount > 0) groups.push(activeGroup);
  };

  for (const [lineIndex, rawLine] of objText.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const cmd = parts[0];
    const numbers = (count: number) => parts.slice(1, count + 1).map((raw) => {
      const n = Number(raw);
      // Mesh data is stored as 32-bit floats, so a larger value would become infinite.
      if (!Number.isFinite(Math.fround(n))) throw new Error(`OBJ line ${lineIndex + 1}: '${raw}' is not a finite number.`);
      return n;
    });
    if (cmd === 'v' && parts.length >= 4) {
      srcPos.push(...numbers(3));
    } else if (cmd === 'vn' && parts.length >= 4) {
      srcNorm.push(...numbers(3));
    } else if (cmd === 'vt' && parts.length >= 3) {
      srcUv.push(...numbers(2));
    } else if (cmd === 'usemtl' && parts.length >= 2) {
      const mName = parts.slice(1).join(' ');
      if (mName !== activeGroup.name) {
        commitGroup();
        let mIdx = matIndices.get(mName);
        if (mIdx === undefined) {
          mIdx = matIndices.size;
          matIndices.set(mName, mIdx);
        }
        activeGroup = { name: mName, materialIndex: mIdx, indexStart: outIdx.length, indexCount: 0 };
      }
    } else if (cmd === 'f' && parts.length >= 4) {
      const pCount = srcPos.length / 3;
      const tCount = srcUv.length / 2;
      const nCount = srcNorm.length / 3;
      const faceVerts: number[] = [];
      for (let k = 1; k < parts.length; k++) {
        const [pRaw = '', tRaw = '', nRaw = ''] = parts[k]!.split('/');
        const pi = resolveObjIndex(pRaw, pCount);
        if (pi < 0 || pi >= pCount) continue;
        const ti = tRaw ? resolveObjIndex(tRaw, tCount) : -1;
        const ni = nRaw ? resolveObjIndex(nRaw, nCount) : -1;
        const key = `${pi}/${ti}/${ni}`;
        let vi = vertMap.get(key);
        if (vi === undefined) {
          vi = outPos.length / 3;
          if (vi >= MAX_POIM_VERTICES) {
            throw new Error(`OBJ mesh exceeds ${MAX_POIM_VERTICES} vertex limit.`);
          }
          outPos.push(-srcPos[pi * 3]!, srcPos[pi * 3 + 1]!, srcPos[pi * 3 + 2]!);
          // OBJ puts v = 0 at the bottom of the image; POIM, like glTF, puts it at the top.
          if (ti >= 0 && ti < tCount) outUv.push(srcUv[ti * 2]!, 1 - srcUv[ti * 2 + 1]!);
          else outUv.push(0, 0);
          if (ni >= 0 && ni < nCount) {
            outNorm.push(-srcNorm[ni * 3]!, srcNorm[ni * 3 + 1]!, srcNorm[ni * 3 + 2]!);
          } else {
            unlit.push(vi);
            outNorm.push(0, 1, 0);
          }
          vertMap.set(key, vi);
        }
        faceVerts.push(vi);
      }
      for (let k = 1; k + 1 < faceVerts.length; k++) {
        outIdx.push(faceVerts[0]!, faceVerts[k + 1]!, faceVerts[k]!);
        activeGroup.indexCount += 3;
      }
    }
  }
  commitGroup();
  if (outPos.length === 0 || outIdx.length === 0) {
    throw new Error('OBJ file contains no valid triangles.');
  }
  const positions = new Float32Array(outPos);
  const indices = new Uint32Array(outIdx);
  const normals = new Float32Array(outNorm);
  if (unlit.length > 0) {
    const smooth = computeSmoothNormals(positions, indices);
    for (const vi of unlit) normals.set(smooth.subarray(vi * 3, vi * 3 + 3), vi * 3);
  }
  return { name, positions, normals, uvs: new Float32Array(outUv), indices, groups };
}
