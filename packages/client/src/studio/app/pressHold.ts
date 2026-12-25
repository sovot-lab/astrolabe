/** Holds panel rebuilds while the pointer is down on a control, so the click and the focus still reach it. */

interface PressState {
  target: Element | null;
  flush: (() => void) | null;
}

const PRESSABLE = 'button, input, select, textarea, a[href]';
const states = new WeakMap<Document, PressState>();

function pressState(doc: Document): PressState {
  const existing = states.get(doc);
  if (existing) return existing;
  const state: PressState = { target: null, flush: null };
  const end = (): void => {
    const flush = state.flush;
    state.target = null;
    state.flush = null;
    flush?.();
  };
  /** Browsers send the click in the same task as the release, so the rebuild waits for the next one. */
  const endAfterClick = (): void => {
    const released = state.target;
    setTimeout(() => {
      if (state.target === null || state.target === released) end();
    }, 0);
  };
  doc.addEventListener('pointerdown', (e) => {
    state.target = (e.target as Element | null)?.closest?.(PRESSABLE) ?? null;
  }, true);
  doc.addEventListener('pointerup', endAfterClick, true);
  doc.addEventListener('click', () => {
    state.target = null;
  }, true);
  doc.addEventListener('pointercancel', end, true);
  // The release went to a native list or another window.
  doc.addEventListener('pointermove', (e) => {
    if (state.target && (e as PointerEvent).buttons === 0) end();
  }, true);
  doc.addEventListener('change', (e) => {
    if (e.target !== state.target || state.target?.tagName !== 'SELECT') return;
    state.target = null;
    endAfterClick();
  }, true);
  doc.defaultView?.addEventListener('blur', end);
  states.set(doc, state);
  return state;
}

/** True while the pointer is down on a control that is still on the page. */
export function pressOpen(doc: Document): boolean {
  return Boolean(pressState(doc).target?.isConnected);
}

/** True while a press is open; `render` then runs once after the release. */
export function deferWhilePressed(doc: Document, render: () => void): boolean {
  const open = pressOpen(doc);
  pressState(doc).flush = open ? render : null;
  return open;
}
