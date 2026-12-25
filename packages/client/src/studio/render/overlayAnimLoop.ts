import type { OverlayOcclusion } from './gizmoPass.ts';

/** Per-frame overlay counters reported by the frame graph. */
export interface OverlayStats {
  lineCount: number;
  ribbonCount: number;
  triCount: number;
  arrowCount: number;
  hasAnimation: boolean;
  occlusion: OverlayOcclusion;
  timeSec: number;
}

export const EMPTY_OVERLAY_STATS: OverlayStats = Object.freeze({
  lineCount: 0,
  ribbonCount: 0,
  triCount: 0,
  arrowCount: 0,
  hasAnimation: false,
  occlusion: 'xray',
  timeSec: 0,
});

export interface OverlayAnimState {
  walkMode: boolean;
  patrolPreview: boolean;
  hasAnimation: boolean;
  reducedMotion?: boolean;
}

/** Chevrons animate only in the orbit editor, with animated overlays visible, motion enabled, a visible page, and a live clock. */
export function shouldAnimateOverlays(state: OverlayAnimState & { hidden: boolean; disposed: boolean; frozen: boolean }): boolean {
  return !state.disposed && !state.hidden && !state.frozen && !state.reducedMotion && !state.walkMode && !state.patrolPreview && state.hasAnimation;
}

export interface OverlayAnimDeps {
  /** Redraws the viewport; the renderer reports fresh state back through `sync`. */
  render: () => void;
  raf?: (cb: (now: number) => void) => number;
  caf?: (id: number) => void;
  now?: () => number;
  isHidden?: () => boolean;
  /** Visibility events source; omit outside a browser. */
  events?: Pick<Document, 'addEventListener' | 'removeEventListener'> | null;
}

/**
 * Lightweight `requestAnimationFrame` loop for moving overlay chevrons. Walk Mode and Patrol Preview run their
 * own loops, so this one pauses there, when no animated overlay is visible, when the page is hidden, while a
 * deterministic time override is set, and after `dispose()`.
 */
export class OverlayAnimLoop {
  private rafId: number | null = null;
  private state: OverlayAnimState = { walkMode: false, patrolPreview: false, hasAnimation: false };
  private override: number | null = null;
  private disposed = false;
  private readonly raf: (cb: (now: number) => void) => number;
  private readonly caf: (id: number) => void;
  private readonly now: () => number;
  private readonly isHidden: () => boolean;
  private readonly onVisibility = () => this.sync();

  constructor(private readonly deps: OverlayAnimDeps) {
    const g = globalThis as Partial<typeof globalThis>;
    this.raf = deps.raf ?? ((cb) => (g.requestAnimationFrame ? g.requestAnimationFrame(cb) : (setTimeout(() => cb(this.now()), 16) as unknown as number)));
    this.caf = deps.caf ?? ((id) => (g.cancelAnimationFrame ? g.cancelAnimationFrame(id) : clearTimeout(id)));
    this.now = deps.now ?? (() => (g.performance ? g.performance.now() : Date.now()));
    this.isHidden = deps.isHidden ?? (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
    const events = deps.events === undefined ? (typeof document !== 'undefined' ? document : null) : deps.events;
    events?.addEventListener('visibilitychange', this.onVisibility);
  }

  get running(): boolean {
    return this.rafId !== null;
  }

  get timeSecOverride(): number | null {
    return this.override;
  }

  /** Overlay clock in seconds; the override wins when set. */
  timeSec(): number {
    return this.override ?? this.now() / 1000;
  }

  /** Freezes chevrons at `t` seconds (or resumes the live clock with null) and redraws. */
  setTimeSecOverride(t: number | null): void {
    this.override = t === null || !Number.isFinite(t) ? null : t;
    this.sync();
    if (!this.disposed) this.deps.render();
  }

  /** Records renderer state and starts or stops the loop to match. */
  sync(state?: OverlayAnimState): void {
    if (state) {
      this.state = {
        walkMode: state.walkMode,
        patrolPreview: state.patrolPreview,
        hasAnimation: state.hasAnimation,
        reducedMotion: Boolean(state.reducedMotion),
      };
    }
    const want = shouldAnimateOverlays({ ...this.state, hidden: this.isHidden(), disposed: this.disposed, frozen: this.override !== null });
    if (want && this.rafId === null) this.rafId = this.raf(this.tick);
    else if (!want && this.rafId !== null) this.stop();
  }

  private readonly tick = () => {
    this.rafId = null;
    if (this.disposed) return;
    this.deps.render();
    this.sync();
  };

  private stop(): void {
    if (this.rafId !== null) this.caf(this.rafId);
    this.rafId = null;
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    const events = this.deps.events === undefined ? (typeof document !== 'undefined' ? document : null) : this.deps.events;
    events?.removeEventListener('visibilitychange', this.onVisibility);
  }
}

export interface OverlayDebugHost {
  readonly overlayAnim: OverlayAnimLoop;
  readonly overlayStats: OverlayStats;
}

export interface OverlayDebugApi {
  setTimeSec(t: number | null): void;
  getStats(): OverlayStats;
}

/** Tiny `window.__astrolabeV2.overlays` helper for deterministic captures and smoke checks. */
export function createOverlayDebugApi(host: OverlayDebugHost): OverlayDebugApi {
  return {
    setTimeSec: (t) => host.overlayAnim.setTimeSecOverride(t),
    getStats: () => ({ ...host.overlayStats }),
  };
}
