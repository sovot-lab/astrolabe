export type MarkerStyle = 'silhouettes' | 'frameless';
export type MarkerPalette = 'heraldic' | 'core4' | 'vivid' | 'colorblind';
export type MarkerSemantic =
  | 'spawn'
  | 'exit'
  | 'portal'
  | 'teleport'
  | 'light'
  | 'script'
  | 'scenario'
  | 'sound'
  | 'monster'
  | 'questItem'
  | 'treasure'
  | 'marker';

export type ThemeRgb = readonly [number, number, number];

export interface MarkerColorPair {
  readonly accent: string;
  readonly fill: string;
  readonly rgb: ThemeRgb;
}

export interface ViewportThemePalette {
  readonly id: MarkerPalette;
  readonly label: string;
  readonly description: string;
  readonly markers: Readonly<Record<MarkerSemantic, MarkerColorPair>>;
  readonly focusAccent: string;
  readonly focusRgb: ThemeRgb;
  readonly patrolIdleRgb: ThemeRgb;
  readonly patrolSelRgb: ThemeRgb;
  readonly patrolIdleHex: string;
  readonly patrolSelHex: string;
  readonly patrolDragHex: string;
  readonly triggerRgb: ThemeRgb;
  readonly quantizeWarnRgb: ThemeRgb;
  readonly quantizeWarnHex: string;
  readonly quantizeOkHex: string;
  readonly soundRgb: ThemeRgb;
  readonly linkActionRgb: ThemeRgb;
  readonly linkTeleportRgb: ThemeRgb;
  readonly linkScriptSrcRgb: ThemeRgb;
  readonly linkBeatRgb: ThemeRgb;
  readonly gizmoAxes: Readonly<Record<'x' | 'y' | 'z', string>>;
  readonly blueprintValidRgb: ThemeRgb;
  readonly blueprintValidHex: string;
  readonly blueprintBlockedRgb: ThemeRgb;
  readonly blueprintBlockedHex: string;
  readonly blueprintActiveHex: string;
}

export const DEFAULT_MARKER_STYLE: MarkerStyle = 'silhouettes';
export const DEFAULT_MARKER_PALETTE: MarkerPalette = 'heraldic';

const DIR1_VERDIGRIS_HEX = '#6E9C86';
const DIR1_BRASS_HEX = '#C89B54';
const DIR1_RUST_HEX = '#B5654A';
const DIR1_STEEL_HEX = '#9AA8B4';

export function hexToRgb(hex: string, fallback: ThemeRgb = [0x9a / 255, 0xa8 / 255, 0xb4 / 255]): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [fallback[0], fallback[1], fallback[2]];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(154, 168, 180, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function pair(accent: string, fill: string): MarkerColorPair {
  return { accent, fill, rgb: hexToRgb(accent) };
}

const DIR1_VERDIGRIS_RGB = hexToRgb(DIR1_VERDIGRIS_HEX);
const DIR1_BRASS_RGB = hexToRgb(DIR1_BRASS_HEX);
const DIR1_RUST_RGB = hexToRgb(DIR1_RUST_HEX);
const DIR1_STEEL_RGB = hexToRgb(DIR1_STEEL_HEX);

const DIR1_WIRES = {
  focusAccent: DIR1_BRASS_HEX,
  focusRgb: DIR1_BRASS_RGB,
  patrolIdleRgb: DIR1_VERDIGRIS_RGB,
  patrolSelRgb: DIR1_BRASS_RGB,
  patrolIdleHex: DIR1_VERDIGRIS_HEX,
  patrolSelHex: '#90BCA7',
  patrolDragHex: DIR1_RUST_HEX,
  triggerRgb: DIR1_BRASS_RGB,
  quantizeWarnRgb: DIR1_RUST_RGB,
  quantizeWarnHex: DIR1_RUST_HEX,
  quantizeOkHex: DIR1_VERDIGRIS_HEX,
  soundRgb: DIR1_VERDIGRIS_RGB,
  linkActionRgb: DIR1_BRASS_RGB,
  linkScriptSrcRgb: DIR1_VERDIGRIS_RGB,
  linkBeatRgb: DIR1_STEEL_RGB,
  gizmoAxes: { x: '#C96856', y: DIR1_VERDIGRIS_HEX, z: '#6F92B8' },
  blueprintValidRgb: DIR1_VERDIGRIS_RGB,
  blueprintValidHex: DIR1_VERDIGRIS_HEX,
  blueprintBlockedRgb: DIR1_RUST_RGB,
  blueprintBlockedHex: DIR1_RUST_HEX,
  blueprintActiveHex: DIR1_BRASS_HEX,
} as const;

const HERALDIC_PALETTE: ViewportThemePalette = {
  id: 'heraldic',
  label: 'Earthy Heraldic (Default)',
  description: 'Muted parchment-friendly hues tailored to stone dungeons and outdoor terrain.',
  markers: {
    spawn: pair('#5CA684', '#233B30'),
    exit: pair('#C8644B', '#42231B'),
    portal: pair('#56A8A0', '#1E3836'),
    teleport: pair('#4ECDC4', '#1A3A3D'),
    light: pair('#E0A84B', '#463518'),
    script: pair('#9B76B3', '#34273D'),
    scenario: pair('#6E98C2', '#233342'),
    sound: pair('#5A9FA8', '#1F363A'),
    monster: pair('#B84A4A', '#3E1B1B'),
    questItem: pair('#D4A54A', '#423318'),
    treasure: pair('#D4A54A', '#423318'),
    marker: pair('#8F877D', '#2D2A26'),
  },
  ...DIR1_WIRES,
  linkTeleportRgb: hexToRgb('#4ECDC4'),
};

const CORE4_PALETTE: ViewportThemePalette = {
  id: 'core4',
  label: 'Core 4 (Direction 1)',
  description: 'Strict four-color Direction 1 set matching the surrounding studio chrome.',
  markers: {
    spawn: pair(DIR1_VERDIGRIS_HEX, '#263830'),
    exit: pair(DIR1_RUST_HEX, '#3D231B'),
    portal: pair(DIR1_VERDIGRIS_HEX, '#263830'),
    teleport: pair('#7FB8B0', '#1F3534'),
    light: pair(DIR1_BRASS_HEX, '#3F311C'),
    script: pair(DIR1_VERDIGRIS_HEX, '#263830'),
    scenario: pair(DIR1_STEEL_HEX, '#2D3237'),
    sound: pair(DIR1_VERDIGRIS_HEX, '#263830'),
    monster: pair(DIR1_RUST_HEX, '#3D231B'),
    questItem: pair(DIR1_BRASS_HEX, '#3F311C'),
    treasure: pair(DIR1_BRASS_HEX, '#3F311C'),
    marker: pair('#8F877D', '#2D2A26'),
  },
  ...DIR1_WIRES,
  linkTeleportRgb: hexToRgb('#7FB8B0'),
};

const VIVID_PALETTE: ViewportThemePalette = {
  id: 'vivid',
  label: 'Vivid Game-Engine',
  description: 'High-saturation marker colors for rapid scanning across busy geometry.',
  markers: {
    spawn: pair('#4ADE80', '#143B24'),
    exit: pair('#F87171', '#441A1A'),
    portal: pair('#2DD4BF', '#113A36'),
    teleport: pair('#38BDF8', '#0F2E44'),
    light: pair('#FACC15', '#42360A'),
    script: pair('#C084FC', '#331B4A'),
    scenario: pair('#60A5FA', '#162E4D'),
    sound: pair('#22D3EE', '#0F3842'),
    monster: pair('#EF4444', '#451515'),
    questItem: pair('#F59E0B', '#422A08'),
    treasure: pair('#F59E0B', '#422A08'),
    marker: pair('#A8A29E', '#292524'),
  },
  ...DIR1_WIRES,
  linkTeleportRgb: hexToRgb('#38BDF8'),
};

const CB_VERMILION = '#D55E00';
const CB_YELLOW = '#F0E442';
const CB_SKY = '#56B4E9';
const CB_BLUE = '#1C88C7';
const CB_ORANGE = '#E69F00';
const CB_PURPLE = '#CC79A7';
const CB_GREEN = '#009E73';

const COLORBLIND_PALETTE: ViewportThemePalette = {
  id: 'colorblind',
  label: 'Colorblind-Safe (Okabe-Ito)',
  description: 'Okabe-Ito palette separating markers, ribbons, triggers, and axes by hue and luminance.',
  markers: {
    spawn: pair(CB_GREEN, '#0D362B'),
    exit: pair(CB_VERMILION, '#472108'),
    portal: pair(CB_BLUE, '#0C293D'),
    teleport: pair(CB_SKY, '#10344A'),
    light: pair(CB_YELLOW, '#3D390D'),
    script: pair(CB_PURPLE, '#3E2133'),
    scenario: pair(CB_SKY, '#133245'),
    sound: pair(CB_BLUE, '#0C293D'),
    monster: pair(CB_ORANGE, '#453008'),
    questItem: pair('#F5E6A3', '#3F3818'),
    treasure: pair('#F5E6A3', '#3F3818'),
    marker: pair('#B8B4AC', '#2E2C28'),
  },
  focusAccent: CB_YELLOW,
  focusRgb: hexToRgb(CB_YELLOW),
  patrolIdleRgb: hexToRgb(CB_SKY),
  patrolSelRgb: hexToRgb(CB_ORANGE),
  patrolIdleHex: CB_SKY,
  patrolSelHex: CB_ORANGE,
  patrolDragHex: CB_VERMILION,
  triggerRgb: hexToRgb(CB_YELLOW),
  quantizeWarnRgb: hexToRgb(CB_VERMILION),
  quantizeWarnHex: CB_VERMILION,
  quantizeOkHex: CB_GREEN,
  soundRgb: hexToRgb(CB_BLUE),
  linkActionRgb: hexToRgb(CB_ORANGE),
  linkTeleportRgb: hexToRgb(CB_SKY),
  linkScriptSrcRgb: hexToRgb(CB_PURPLE),
  linkBeatRgb: hexToRgb(CB_SKY),
  gizmoAxes: { x: CB_VERMILION, y: CB_YELLOW, z: CB_SKY },
  blueprintValidRgb: hexToRgb(CB_SKY),
  blueprintValidHex: CB_SKY,
  blueprintBlockedRgb: hexToRgb(CB_VERMILION),
  blueprintBlockedHex: CB_VERMILION,
  blueprintActiveHex: CB_YELLOW,
};

const PALETTES: Readonly<Record<MarkerPalette, ViewportThemePalette>> = {
  heraldic: HERALDIC_PALETTE,
  core4: CORE4_PALETTE,
  vivid: VIVID_PALETTE,
  colorblind: COLORBLIND_PALETTE,
};

export const MARKER_PALETTE_LIST: readonly ViewportThemePalette[] = [
  HERALDIC_PALETTE,
  CORE4_PALETTE,
  VIVID_PALETTE,
  COLORBLIND_PALETTE,
];

export function isValidMarkerStyle(value: unknown): value is MarkerStyle {
  return value === 'silhouettes' || value === 'frameless';
}

export function isValidMarkerPalette(value: unknown): value is MarkerPalette {
  return value === 'heraldic' || value === 'core4' || value === 'vivid' || value === 'colorblind';
}

export function getViewportThemePalette(palette: MarkerPalette = DEFAULT_MARKER_PALETTE): ViewportThemePalette {
  return PALETTES[palette] ?? HERALDIC_PALETTE;
}
