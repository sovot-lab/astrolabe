/** Keeps text typed but not yet committed alive across panel rebuilds. */

type TextField = HTMLInputElement | HTMLTextAreaElement;

interface DraftState {
  /** Fields edited since their last change event, with the value shown before the edit. */
  dirty: WeakMap<Element, string | undefined>;
  shown: WeakMap<Element, string>;
  composing: Element | null;
  flush: (() => void) | null;
  rendering: boolean;
  /** The field whose draft is carried across the rebuild in progress. */
  held: Element | null;
}

export interface Draft {
  from: TextField;
  value: string;
  base: string | undefined;
  scope: string;
}

const TEXT_TYPES = new Set(['text', 'search', 'number', 'url', 'email', 'tel', 'password']);
const states = new WeakMap<Document, DraftState>();

function isTextField(value: unknown): value is TextField {
  const el = value as HTMLInputElement | null;
  if (el?.tagName === 'TEXTAREA') return true;
  return el?.tagName === 'INPUT' && TEXT_TYPES.has((el.type || 'text').toLowerCase());
}

/** A panel sets data-focus-scope to name the object its fields edit. */
function scopeOf(el: Element): string {
  return el.closest<HTMLElement>('[data-focus-scope]')?.dataset.focusScope ?? '';
}

export function draftState(doc: Document): DraftState {
  const existing = states.get(doc);
  if (existing) return existing;
  const state: DraftState = { dirty: new WeakMap(), shown: new WeakMap(), composing: null, flush: null, rendering: false, held: null };
  const endComposing = (): void => {
    state.composing = null;
    const flush = state.flush;
    state.flush = null;
    // Some engines send the last input event after compositionend.
    if (flush) setTimeout(flush, 0);
  };
  doc.addEventListener('focusin', (e) => {
    if (isTextField(e.target)) state.shown.set(e.target, e.target.value);
  }, true);
  doc.addEventListener('input', (e) => {
    const t = e.target;
    if (isTextField(t) && !state.dirty.has(t)) state.dirty.set(t, state.shown.get(t));
  }, true);
  doc.addEventListener('change', (e) => {
    const t = e.target;
    if (!isTextField(t)) return;
    // Chromium sends change to a focused field as a rebuild removes it, which is not the user leaving it.
    if (t === state.held) return e.stopImmediatePropagation();
    state.dirty.delete(t);
    state.shown.set(t, t.value);
  }, true);
  doc.addEventListener('compositionstart', (e) => {
    state.composing = e.target as Element;
  }, true);
  doc.addEventListener('compositionend', endComposing, true);
  states.set(doc, state);
  return state;
}

/** True while an IME composition is open in a field; `render` then runs once when it ends. */
export function deferWhileComposing(doc: Document, render: () => void): boolean {
  const state = draftState(doc);
  if (!state.composing?.isConnected || doc.activeElement !== state.composing) return false;
  state.flush = render;
  return true;
}

export function takeDraft(doc: Document, el: Element): Draft | null {
  const state = draftState(doc);
  if (!isTextField(el) || !state.dirty.has(el)) return null;
  return { from: el, value: el.value, base: state.dirty.get(el), scope: scopeOf(el) };
}

/** Browsers send no change event for a value set by script, so a restored draft commits itself. */
function commitWhenLeft(state: DraftState, field: TextField): void {
  const commit = (): void => {
    if (!state.rendering && state.dirty.has(field)) field.dispatchEvent(new Event('change', { bubbles: true }));
  };
  field.addEventListener('focusout', commit);
  if (field.tagName !== 'INPUT') return;
  field.addEventListener('keydown', (e) => {
    const key = e as KeyboardEvent;
    if (key.key === 'Enter' && !key.isComposing) setTimeout(commit, 0);
  });
}

/** Puts a draft into the rebuilt field, or saves it when that field is gone. */
export function settleDraft(doc: Document, next: Element | null, draft: Draft): void {
  const state = draftState(doc);
  if (next) restoreDraft(doc, next, draft);
  if (!state.dirty.has(draft.from) || (next && state.dirty.has(next))) return;
  state.dirty.delete(draft.from);
  if (draft.from.type === 'number' && draft.value === '') return;
  draft.from.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Puts a draft into the rebuilt field, only when it edits the same field of the same object. */
function restoreDraft(doc: Document, next: Element, draft: Draft): void {
  const state = draftState(doc);
  // A change event during the rebuild means the draft is already committed.
  if (!state.dirty.has(draft.from) || !isTextField(next) || next === draft.from) return;
  if (scopeOf(next) !== draft.scope) return;
  // Without an id, a shifted row is told apart by the value it shows.
  if (!next.id && next.value !== draft.base) return;
  if (next.type === 'number' && draft.value === '') return;
  const base = next.value;
  next.value = draft.value;
  state.dirty.set(next, base);
  commitWhenLeft(state, next);
}

/** Commits the focused field once, then keeps focus on it. */
export function commitFocusedDraft(doc: Document): HTMLElement | null {
  const state = draftState(doc);
  const el = doc.activeElement;
  if (!isTextField(el) || !state.dirty.has(el)) return null;
  state.held = null;
  // A browser sends change from blur() itself; a restored draft commits from its focusout listener.
  el.blur();
  if (state.dirty.has(el)) el.dispatchEvent(new Event('change', { bubbles: true }));
  return el;
}
