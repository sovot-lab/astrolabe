import {
  buildPrimMesh,
  finiteOr,
  METRES_PER_UNIT,
  type AstrolabeDocument,
  type DocNode,
  type Vec3,
} from '@astrolabe/core';
import { slugify } from './slug.ts';

/** Builds a local-space OBJ geometry handoff string from custom prim and mesh nodes. */
export function buildObjFromMeshNodes(
  nodes: readonly DocNode[],
  doc: AstrolabeDocument,
  onBadFace?: (node: DocNode, componentIndex: number, faceIndex: number) => void,
): string {
  const lines: string[] = [`# Astrolabe Geometry Handoff (astrolabe-handoff/1)`, `# Document: ${doc.title} (${doc.id})`, ''];
  const uvPerM = 1 / 3.2;
  let vOff = 1;
  let vtOff = 1;
  let vnOff = 1;
  for (const node of nodes) {
    const [sx, sy, sz] = [finiteOr(node.s[0], 1), finiteOr(node.s[1], 1), finiteOr(node.s[2], 1)];
    for (let ci = 0; ci < node.components.length; ci++) {
      const comp = node.components[ci]!;
      const mesh = comp.kind === 'prim' ? buildPrimMesh(comp) : comp.kind === 'mesh' ? comp : null;
      if (!mesh) continue;
      const pts: Vec3[] = mesh.points.map((p) => [
        finiteOr(p[0], 0) * METRES_PER_UNIT * sx,
        finiteOr(p[1], 0) * METRES_PER_UNIT * sy,
        finiteOr(p[2], 0) * METRES_PER_UNIT * sz,
      ]);
      lines.push(`o ${slugify(node.name)}_${slugify(node.id)}_${ci}`);
      for (const v of pts) lines.push(`v ${v[0].toFixed(4)} ${v[1].toFixed(4)} ${v[2].toFixed(4)}`);
      let lastMtl = '';
      for (const [fi, f] of mesh.faces.entries()) {
        if (f.points.length < 3) continue;
        if (f.points.some((i) => !Number.isInteger(i) || !pts[i])) {
          onBadFace?.(node, ci, fi);
          continue;
        }
        const p0 = pts[f.points[0]!]!, p1 = pts[f.points[1]!]!, p2 = pts[f.points[2]!]!;
        const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
        const bx = p2[0] - p0[0], by = p2[1] - p0[1], bz = p2[2] - p0[2];
        const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const lnx = nx / nl, lny = ny / nl, lnz = nz / nl;
        lines.push(`vn ${lnx.toFixed(4)} ${lny.toFixed(4)} ${lnz.toFixed(4)}`);
        const ni = vnOff++;
        const mtl = `tex_${f.texture[0]}_${f.texture[1]}`;
        if (mtl !== lastMtl) { lines.push(`usemtl ${mtl}`); lastMtl = mtl; }
        const refs: string[] = [];
        for (const idx of f.points) {
          const p = pts[idx]!;
          const bu = Math.abs(lny) >= Math.abs(lnx) && Math.abs(lny) >= Math.abs(lnz) ? p[0] * uvPerM : Math.abs(lnx) >= Math.abs(lnz) ? p[2] * uvPerM : p[0] * uvPerM;
          const bv = Math.abs(lny) >= Math.abs(lnx) && Math.abs(lny) >= Math.abs(lnz) ? p[2] * uvPerM : -p[1] * uvPerM;
          lines.push(`vt ${(bu * (f.uv?.scale?.[0] ?? 1) + (f.uv?.offset?.[0] ?? 0)).toFixed(4)} ${(bv * (f.uv?.scale?.[1] ?? 1) + (f.uv?.offset?.[1] ?? 0)).toFixed(4)}`);
          refs.push(`${vOff + idx}/${vtOff++}/${ni}`);
        }
        lines.push(`f ${refs.join(' ')}`);
      }
      vOff += pts.length;
    }
  }
  return `${lines.join('\n')}\n`;
}
