import type { AstrolabeDocument } from '@astrolabe/core';
import type { GizmoLine } from './gizmoPass.ts';
import { buildOverlayGizmoScene, type OverlayGizmoOptions } from './overlayGeometry.ts';
import { DEFAULT_OVERLAY_FILTERS } from './overlayHud.ts';
import { appendWorldGridLines, worldGridY } from './worldGrid.ts';

/**
 * The 1px line form of the overlays (`x y z r g b a` per vertex), used when the screen-width gizmo pass is
 * unavailable: the world grid plus every line and ribbon segment of the gizmo scene.
 */
export function collectOverlayLineVerts(doc: AstrolabeDocument, opts: OverlayGizmoOptions): Float32Array {
  const verts: number[] = [];
  const filters = opts.overlayFilters ?? DEFAULT_OVERLAY_FILTERS;
  if (!opts.walkMode && filters.grid) appendWorldGridLines(verts, opts.target, worldGridY(opts.clip?.sliceY ?? Infinity));
  const scene = buildOverlayGizmoScene(doc, opts);
  for (const { a, b, color } of [...scene.lines, ...(scene.ribbons as readonly GizmoLine[])]) {
    verts.push(a[0], a[1], a[2], ...color, b[0], b[1], b[2], ...color);
  }
  return new Float32Array(verts);
}
