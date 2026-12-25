import type { AstrolabeDocument, DocNode, StageAmbientZone } from '@astrolabe/core';
import { parentBlockOf } from '@astrolabe/spatial';

/**
 * Overlay clip that mirrors the mesh shader: markers above the slice, below an isolated level floor,
 * outside the solo block, or inside a hidden border cap are not drawn.
 */
export interface OverlayClip {
  /** Upper clip height; `Infinity` when the slice is off. */
  sliceY: number;
  /** Lower clip height; `-Infinity` unless a level is isolated. */
  sliceMinY: number;
  soloParentBlockId?: string | null;
  hiddenBlockIds?: ReadonlySet<string>;
}

const Y_TOLERANCE_M = 0.05;

export function yInOverlayClip(y: number, clip: OverlayClip | undefined): boolean {
  if (!clip) return true;
  return y <= clip.sliceY + Y_TOLERANCE_M && y >= clip.sliceMinY - Y_TOLERANCE_M;
}

/** Node visibility test for overlay lines and badges; parent block lookups are memoized per call site. */
export function createOverlayNodeFilter(doc: AstrolabeDocument, clip: OverlayClip | undefined): (node: DocNode) => boolean {
  if (!clip) return () => true;
  const solo = clip.soloParentBlockId ?? null;
  const hidden = clip.hiddenBlockIds && clip.hiddenBlockIds.size > 0 ? clip.hiddenBlockIds : null;
  const parents = new Map<string, string>();
  return (node) => {
    if (!yInOverlayClip(node.t[1], clip)) return false;
    if (!solo && !hidden) return true;
    let parent = parents.get(node.id);
    if (parent === undefined) {
      parent = parentBlockOf(doc, node);
      parents.set(node.id, parent);
    }
    if (solo && parent !== solo) return false;
    return !(hidden && hidden.has(parent));
  };
}

/** True when any part of the zone volume overlaps the visible slice band. */
export function zoneInOverlayClip(zone: StageAmbientZone, clip: OverlayClip | undefined): boolean {
  if (!clip) return true;
  const halfY = zone.shape === 'sphere' ? Math.max(0.25, zone.radius ?? 4) : (zone.halfExtents?.[1] ?? 2);
  return zone.center[1] - halfY <= clip.sliceY && zone.center[1] + halfY >= clip.sliceMinY;
}
