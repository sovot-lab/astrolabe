import type { DocNode } from '@astrolabe/core';
import { makeDiag } from '../sharedPasses.ts';
import type { DiagnosticItem } from '../types.ts';

const SPACING = 40;
const RING = [-2, -1, 0, 1, 2];

/** Block-unit offsets for the markers of one encounter, nearest first. */
export const FOE_MARKER_OFFSETS: ReadonlyArray<readonly [number, number]> = RING.flatMap((x) => RING.map((z) => [x * SPACING, z * SPACING] as const))
  .sort((a, b) => a[0] ** 2 + a[1] ** 2 - (b[0] ** 2 + b[1] ** 2) || a[0] - b[0] || a[1] - b[1]);

/** Offsets for one marker per enemy of an encounter, after reporting a count above the marker limit. */
export function foeOffsets(node: DocNode, componentIndex: number, count: number, diagnostics: DiagnosticItem[]): typeof FOE_MARKER_OFFSETS {
  const markers = Math.max(1, Math.min(FOE_MARKER_OFFSETS.length, Math.round(count) || 1));
  if (count > FOE_MARKER_OFFSETS.length) {
    diagnostics.push(makeDiag('warn', node, componentIndex, 'adapted', 'ENCOUNTER_COUNT_CAPPED', `'${node.name}' asks for ${count} enemies; ${markers} markers are written.`));
  }
  return FOE_MARKER_OFFSETS.slice(0, markers);
}
