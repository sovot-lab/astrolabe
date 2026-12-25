import { readDesktopSettings, updateDesktopSettings } from '../desktopBridge.ts';
import {
  DEFAULT_MARKER_PALETTE,
  DEFAULT_MARKER_STYLE,
  isValidMarkerPalette,
  isValidMarkerStyle,
  type MarkerPalette,
  type MarkerStyle,
} from '../render/markerThemes.ts';
import type { EditorSessionStore } from './editorSessionStore.ts';

export interface DisplayPreferences {
  markerStyle: MarkerStyle;
  markerPalette: MarkerPalette;
  highContrast: boolean;
  reducedMotion: boolean;
  alwaysShowAxisLabels: boolean;
}

export const DISPLAY_PREFS_STORAGE_KEY = 'astrolabe.v2.displayPrefs';

export function detectSystemReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  } catch {
    return false;
  }
}

function defaultDisplayPrefs(): DisplayPreferences {
  return {
    markerStyle: DEFAULT_MARKER_STYLE,
    markerPalette: DEFAULT_MARKER_PALETTE,
    highContrast: false,
    reducedMotion: detectSystemReducedMotion(),
    alwaysShowAxisLabels: false,
  };
}

function sanitizeDisplayPrefs(raw: unknown, base: DisplayPreferences = defaultDisplayPrefs()): DisplayPreferences {
  if (!raw || typeof raw !== 'object') return { ...base };
  const obj = raw as Record<string, unknown>;
  return {
    markerStyle: isValidMarkerStyle(obj.markerStyle) ? obj.markerStyle : base.markerStyle,
    markerPalette: isValidMarkerPalette(obj.markerPalette) ? obj.markerPalette : base.markerPalette,
    highContrast: typeof obj.highContrast === 'boolean' ? obj.highContrast : base.highContrast,
    reducedMotion: typeof obj.reducedMotion === 'boolean' ? obj.reducedMotion : base.reducedMotion,
    alwaysShowAxisLabels:
      typeof obj.alwaysShowAxisLabels === 'boolean' ? obj.alwaysShowAxisLabels : base.alwaysShowAxisLabels,
  };
}

export function extractDisplayPrefs(state: DisplayPreferences): DisplayPreferences {
  return {
    markerStyle: state.markerStyle,
    markerPalette: state.markerPalette,
    highContrast: state.highContrast,
    reducedMotion: state.reducedMotion,
    alwaysShowAxisLabels: state.alwaysShowAxisLabels,
  };
}

function sameDisplayPrefs(a: DisplayPreferences, b: DisplayPreferences): boolean {
  return (
    a.markerStyle === b.markerStyle &&
    a.markerPalette === b.markerPalette &&
    a.highContrast === b.highContrast &&
    a.reducedMotion === b.reducedMotion &&
    a.alwaysShowAxisLabels === b.alwaysShowAxisLabels
  );
}

export function readDisplayPrefsSync(): DisplayPreferences {
  const base = defaultDisplayPrefs();
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(DISPLAY_PREFS_STORAGE_KEY) : null;
    if (!raw) return base;
    return sanitizeDisplayPrefs(JSON.parse(raw), base);
  } catch {
    return base;
  }
}

function writeLocalDisplayPrefs(prefs: DisplayPreferences): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(DISPLAY_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    }
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

export function saveDisplayPrefs(prefs: DisplayPreferences): void {
  const clean = extractDisplayPrefs(prefs);
  writeLocalDisplayPrefs(clean);
  void updateDesktopSettings('displayPrefs', clean).catch(() => {
    // Desktop settings persistence is best-effort outside Electron.
  });
}

export function applyAccessibilityDomAttrs(
  prefs: Pick<DisplayPreferences, 'highContrast' | 'reducedMotion' | 'markerPalette'>,
  docEl?: HTMLElement | null,
): void {
  const el = docEl ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return;
  el.setAttribute('data-high-contrast', String(Boolean(prefs.highContrast)));
  el.setAttribute('data-reduced-motion', String(Boolean(prefs.reducedMotion)));
  el.setAttribute('data-colorblind', String(prefs.markerPalette === 'colorblind'));
}

export async function hydrateDisplayPrefsFromDesktop(onLoaded: (prefs: DisplayPreferences) => void): Promise<void> {
  try {
    const settings = await readDesktopSettings();
    const raw = settings?.displayPrefs;
    if (!raw || typeof raw !== 'object') return;
    const loaded = sanitizeDisplayPrefs(raw, readDisplayPrefsSync());
    writeLocalDisplayPrefs(loaded);
    onLoaded(loaded);
  } catch {
    // Leave local preferences active if desktop settings cannot be read.
  }
}

export function bindDisplayPrefsToSession(session: EditorSessionStore, onApplied: () => void): void {
  let last = readDisplayPrefsSync();
  Object.assign(session.readability, last);
  applyAccessibilityDomAttrs(last);

  let hydrating = false;
  void hydrateDisplayPrefsFromDesktop((loaded) => {
    if (sameDisplayPrefs(loaded, last)) return;
    last = loaded;
    hydrating = true;
    try {
      session.setReadability(loaded);
      applyAccessibilityDomAttrs(loaded);
      onApplied();
    } finally {
      hydrating = false;
    }
  });

  session.subscribe((change) => {
    if (change.kind !== 'readability') return;
    const next = extractDisplayPrefs(session.readability);
    if (sameDisplayPrefs(next, last)) return;
    last = next;
    applyAccessibilityDomAttrs(next);
    if (!hydrating) saveDisplayPrefs(next);
  });
}
