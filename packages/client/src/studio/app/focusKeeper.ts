import { commitFocusedDraft, draftState, settleDraft, takeDraft } from './draftKeeper.ts';
import { getFocusableElements, prunePopovers } from './focusTrap.ts';

interface FocusTracker {
  pending: HTMLElement | null;
  tabFrom: HTMLElement | null;
  tabShift: boolean;
}

const TABBABLE_SELECTOR = 'button, input, select, textarea, a[href], [tabindex]';
const trackers = new WeakMap<Document, FocusTracker>();

function isFocusableElement(doc: Document, value: unknown): value is HTMLElement {
  if (!value || typeof value !== 'object') return false;
  const el = value as HTMLElement;
  return el.nodeType === 1 && el !== doc.body && el !== doc.documentElement && typeof el.focus === 'function';
}

function getTracker(doc: Document): FocusTracker {
  const existing = trackers.get(doc);
  if (existing) return existing;
  const state: FocusTracker = { pending: null, tabFrom: null, tabShift: false };
  doc.addEventListener('keydown', (ev) => {
    const ke = ev as KeyboardEvent;
    if (ke.key === 'Tab' && isFocusableElement(doc, ke.target)) {
      state.tabFrom = ke.target;
      state.tabShift = Boolean(ke.shiftKey);
      // Clear on keyup/focusin/click rather than microtask so Tab->change across tasks stays covered.
    } else if (ke.key !== 'Shift') {
      state.tabFrom = null;
    }
  }, true);
  doc.addEventListener('keyup', (ev) => {
    if ((ev as KeyboardEvent).key === 'Tab') state.tabFrom = null;
  }, true);
  const onPointer = (ev: Event) => {
    state.tabFrom = null;
    const raw = ev.target as Element | null;
    const hit = raw?.closest?.(TABBABLE_SELECTOR) ?? null;
    if (isFocusableElement(doc, hit)) {
      state.pending = hit;
      queueMicrotask(() => {
        if (state.pending === hit) state.pending = null;
      });
    } else {
      state.pending = null;
    }
  };
  doc.addEventListener('pointerdown', onPointer, true);
  doc.addEventListener('mousedown', onPointer, true);
  doc.addEventListener('focusout', (ev) => {
    const next = (ev as FocusEvent).relatedTarget;
    if (isFocusableElement(doc, next)) {
      state.pending = next;
      queueMicrotask(() => {
        if (state.pending === next) state.pending = null;
      });
    } else {
      state.pending = null;
    }
  }, true);
  doc.addEventListener('focusin', () => {
    state.pending = null;
    state.tabFrom = null;
  }, true);
  trackers.set(doc, state);
  return state;
}

function findAdjacentTabbable(doc: Document, from: HTMLElement, backwards: boolean): HTMLElement | null {
  const candidates = Array.from(doc.querySelectorAll(TABBABLE_SELECTOR)).filter((node): node is HTMLElement => {
    if (!isFocusableElement(doc, node)) return false;
    if (node.hasAttribute('disabled') || node.tabIndex < 0) return false;
    if (node.hidden || node.closest('[hidden]')) return false;
    if (node.tagName === 'INPUT' && (node as HTMLInputElement).type.toLowerCase() === 'hidden') return false;
    return true;
  });
  const idx = candidates.indexOf(from);
  if (idx < 0) return null;
  return candidates[idx + (backwards ? -1 : 1)] ?? null;
}

function inputTypeOf(el: Element): string {
  return el.tagName === 'INPUT' ? ((el as HTMLInputElement).type || 'text').toLowerCase() : '';
}

function dataKey(el: Element): string {
  return Array.from(el.attributes)
    .filter((a) => a.name.startsWith('data-') && a.name !== 'data-focus-scope')
    .map((a) => `${a.name}=${a.value}`)
    .sort()
    .join('|');
}

interface FocusLocator {
  anchorId: string | null;
  path: number[];
  tag: string;
  inputType: string;
  nth: number;
  key: string;
  label: string | null;
}

function capturePath(doc: Document, target: HTMLElement): FocusLocator {
  const path: number[] = [];
  let cur: Element | null = target;
  let anchor: Element = doc.body;
  let anchorId: string | null = null;
  while (cur && cur !== doc.body && cur !== doc.documentElement) {
    const parent: Element | null = cur.parentElement;
    if (!parent) break;
    path.unshift(Array.prototype.indexOf.call(parent.children, cur));
    if (parent.id) {
      anchor = parent;
      anchorId = parent.id;
      break;
    }
    cur = parent;
  }
  const tag = target.tagName;
  const inputType = inputTypeOf(target);
  const matches = Array.from(anchor.querySelectorAll(tag)).filter((c) => inputTypeOf(c) === inputType);
  return { anchorId, path, tag, inputType, nth: matches.indexOf(target), key: dataKey(target), label: target.getAttribute('aria-label') };
}

function resolveByPath(doc: Document, loc: FocusLocator): HTMLElement | null {
  const anchor = loc.anchorId ? doc.getElementById(loc.anchorId) : doc.body;
  if (!anchor) return null;
  if (loc.key) {
    // Data attributes name the item, so a reordered list cannot move focus to a neighbor.
    const same = Array.from(anchor.querySelectorAll(loc.tag)).filter((c) => dataKey(c) === loc.key);
    const hit = same.find((c) => c.getAttribute('aria-label') === loc.label) ?? same[0];
    return (hit as HTMLElement | undefined) ?? null;
  }
  let cur: Element | null = anchor;
  for (const idx of loc.path) {
    cur = cur?.children.item(idx) ?? null;
    if (!cur) break;
  }
  if (cur && cur.tagName === loc.tag && inputTypeOf(cur) === loc.inputType) {
    return cur as HTMLElement;
  }
  if (loc.nth >= 0) {
    const matches = Array.from(anchor.querySelectorAll(loc.tag)).filter((c) => inputTypeOf(c) === loc.inputType);
    const hit = matches[loc.nth];
    if (hit) return hit as HTMLElement;
  }
  return null;
}

export { deferWhileComposing } from './draftKeeper.ts';

/** Records the focused (or incoming Tab/click target) element before a UI rebuild and restores focus after. */
export function captureFocus(doc: Document): () => void {
  const state = getTracker(doc);
  const drafts = draftState(doc);
  prunePopovers(doc);
  const active = isFocusableElement(doc, doc.activeElement) ? doc.activeElement : null;
  let origin: HTMLElement | null = active;
  let target: HTMLElement | null = active;
  if (state.pending && state.pending.isConnected && state.pending !== active) {
    origin = active ?? state.pending;
    target = state.pending;
  } else if (!active && state.tabFrom && state.tabFrom.isConnected) {
    origin = state.tabFrom;
    target = findAdjacentTabbable(doc, origin, state.tabShift) ?? origin;
  } else if (!active && state.pending && state.pending.isConnected) {
    origin = state.pending;
    target = state.pending;
  }
  if (!target || !origin) return () => {};
  const field = target as Partial<HTMLInputElement>;
  const caret = target === active && typeof field.selectionStart === 'number'
    ? [field.selectionStart, field.selectionEnd ?? field.selectionStart]
    : null;
  // A number input reports no selection range, so compare the selected text with its value.
  const allSelected = target === active && inputTypeOf(target) === 'number' && field.value !== '' && doc.getSelection()?.toString() === field.value;
  const id = target.id || null;
  const loc = id ? null : capturePath(doc, target);
  const draft = target === active ? takeDraft(doc, target) : null;
  const popover = origin.closest<HTMLElement>('[data-popover-opener]');
  const popoverId = popover?.id;
  const openerId = popover?.dataset.popoverOpener;
  drafts.rendering = true;
  drafts.held = draft?.from ?? null;
  // A render that throws never reaches the restore call.
  queueMicrotask(() => {
    drafts.rendering = false;
    drafts.held = null;
  });
  return () => {
    drafts.rendering = false;
    drafts.held = null;
    state.pending = null;
    state.tabFrom = null;
    if (target.isConnected) {
      if (doc.activeElement !== target) target.focus();
      return;
    }
    const next = id ? doc.getElementById(id) : (loc ? resolveByPath(doc, loc) : null);
    if (!isFocusableElement(doc, next)) {
      if (popoverId && openerId && !isFocusableElement(doc, doc.activeElement)) {
        const open = doc.getElementById(popoverId);
        (open ? getFocusableElements(open)[0] : doc.getElementById(openerId))?.focus();
      }
      if (draft) settleDraft(doc, null, draft);
      return;
    }
    next.focus();
    if (draft) settleDraft(doc, next, draft);
    if (caret) {
      try {
        (next as HTMLInputElement).setSelectionRange?.(caret[0]!, caret[1]!);
      } catch {
        // Number and specialized inputs disallow setSelectionRange.
      }
    }
    if (allSelected) (next as HTMLInputElement).select();
  };
}

/** Commits the field being typed in, as before a save, and returns focus to it or its rebuilt copy. */
export function commitActiveField(doc: Document): void {
  const restore = captureFocus(doc);
  if (commitFocusedDraft(doc)) restore();
}
