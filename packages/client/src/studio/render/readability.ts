import type { OverlayOcclusion } from './gizmoPass.ts';
import {
  DEFAULT_MARKER_PALETTE,
  DEFAULT_MARKER_STYLE,
  type MarkerPalette,
  type MarkerStyle,
} from './markerThemes.ts';
import { DEFAULT_OVERLAY_FILTERS, type OverlayFilters } from './overlayHud.ts';
import type { LightingMode } from './shaders.ts';

/** Viewport readability and clip flags; shared by the editor session and the renderer. */
export interface ReadabilityState {
  sliceEnabled: boolean;
  sliceY: number;
  sliceMinY: number;
  isolateLevel: boolean;
  minY: number;
  maxY: number;
  cutaway: boolean;
  soloBlock: boolean;
  /** Draw classic `B*.RDB` border cap blocks in the orbit view; off by default. */
  showBorders: boolean;
  overworldSurroundings: boolean;
  playabilityOverlay: boolean;
  overlayFilters: OverlayFilters;
  /** Overlays behind geometry: faint x-ray (`'xray'`, default) or fully hidden (`'occlude'`). */
  overlayOcclusion: OverlayOcclusion;
  lightingMode: LightingMode;
  markerStyle: MarkerStyle;
  markerPalette: MarkerPalette;
  highContrast: boolean;
  reducedMotion: boolean;
  alwaysShowAxisLabels: boolean;
}

export function createDefaultReadability(): ReadabilityState {
  return {
    sliceEnabled: false,
    sliceY: 4.5,
    sliceMinY: -9999,
    isolateLevel: false,
    minY: -1,
    maxY: 6,
    cutaway: true,
    soloBlock: false,
    showBorders: false,
    overworldSurroundings: false,
    playabilityOverlay: true,
    overlayFilters: { ...DEFAULT_OVERLAY_FILTERS },
    overlayOcclusion: 'xray',
    lightingMode: 'lit',
    markerStyle: DEFAULT_MARKER_STYLE,
    markerPalette: DEFAULT_MARKER_PALETTE,
    highContrast: false,
    reducedMotion: false,
    alwaysShowAxisLabels: false,
  };
}
