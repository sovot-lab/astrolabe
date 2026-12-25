import type { StageAmbientZone, StageEnvironment, Vec3 } from '@astrolabe/core';
import { collectOverlayLineVerts } from '../../src/studio/render/overlayLines.ts';
import { DEFAULT_OVERLAY_FILTERS } from '../../src/studio/render/overlayHud.ts';
import type { OverlayGizmoOptions } from '../../src/studio/render/overlayGeometry.ts';
import type { SculptBrushState } from '../../src/studio/viewport/types.ts';
import { testDoc } from './fakeGl.ts';

function onlyLines(extra: Partial<OverlayGizmoOptions>): Float32Array {
  return collectOverlayLineVerts(testDoc([]), {
    target: [0, 0, 0],
    playabilityOverlay: false,
    overlayFilters: { ...DEFAULT_OVERLAY_FILTERS, grid: false },
    subSelect: 'whole',
    pickedFaceTri: null,
    tool: 'select',
    ghostPreview: null,
    walkMode: false,
    selectedNodeId: null,
    ...extra,
  });
}

/** Overlay line vertices for ambient zones alone, with the orbit target at the origin. */
export function zoneLineVerts(zones: StageAmbientZone[]): Float32Array {
  return onlyLines({ stageEnv: { atmosphere: { ambientZones: zones } } as unknown as StageEnvironment });
}

/** Overlay line vertices for the sculpt brush alone. */
export function brushLineVerts(brush: SculptBrushState, hover: Vec3, sample?: (x: number, z: number) => number | null): Float32Array {
  return onlyLines({ sculptBrush: brush, sculptHoverPos: hover, sampleLandHeight: sample });
}
