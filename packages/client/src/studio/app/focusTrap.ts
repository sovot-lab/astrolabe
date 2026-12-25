export interface FocusTrapOptions {
  initialSelector?: string;
  role?: 'dialog' | 'menu' | 'listbox';
  ariaLabel?: string;
  arrowNav?: 'vertical' | 'horizontal' | 'grid';
  onEscape?: () => void;
}

interface TrapState {
  open: boolean;
  returnFocus: HTMLElement | null;
  returnId: string;
  opts: FocusTrapOptions;
  onKeyDown: (e: KeyboardEvent) => void;
}

const trapStates = new WeakMap<HTMLElement, TrapState>();
const tablistBound = new WeakSet<HTMLElement>();
/** Open popovers by id. Each UI sync builds a new element for a popover that stays open. */
const openPopovers = new WeakMap<Document, Map<string, string>>();

/** Forgets popovers that the last render left out. */
export function prunePopovers(doc: Document): void {
  const open = openPopovers.get(doc);
  if (!open) return;
  for (const id of open.keys()) {
    if (!doc.getElementById(id)) open.delete(id);
  }
}

/** Marks a popover as open and reports whether it already was, so focus moves in only once. */
function adoptPopover(container: HTMLElement, state: TrapState): boolean {
  const anchor = container.parentElement;
  if (!container.id || !anchor?.classList.contains('popover-anchor')) return false;
  const doc = container.ownerDocument;
  const open = openPopovers.get(doc) ?? new Map<string, string>();
  openPopovers.set(doc, open);
  const openerId = open.get(container.id);
  // An anchor can hold a second button, so aria-controls wins over the first one.
  const opener = anchor.querySelector(`:scope > button[aria-controls="${container.id}"]`) ?? anchor.querySelector(':scope > button');
  state.returnId = openerId ?? opener?.id ?? '';
  open.set(container.id, state.returnId);
  container.dataset.popoverOpener = state.returnId;
  if (openerId === undefined) return false;
  state.open = true;
  return true;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'a[href]',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(',');

function isHiddenInTree(el: HTMLElement, stopAt: HTMLElement): boolean {
  let cur: HTMLElement | null = el;
  while (cur) {
    if (cur.hidden) return true;
    if (cur === stopAt) break;
    cur = cur.parentElement;
  }
  return false;
}

/** Returns visible, enabled focusable descendants inside `root` in DOM order. */
export function getFocusableElements(root: HTMLElement): HTMLElement[] {
  const raw = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return raw.filter((el) => !isHiddenInTree(el, root) && el.tabIndex !== -1);
}

function isTextEditable(target: EventTarget | null): boolean {
  const tag = (target as { tagName?: string } | null)?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function asFocusableEl(node: unknown): HTMLElement | null {
  if (!node || typeof node !== 'object') return null;
  return typeof (node as { focus?: unknown }).focus === 'function' ? (node as HTMLElement) : null;
}

/**
 * Keeps Tab/Shift+Tab focus trapped inside an open modal or popover, restores prior focus on close,
 * handles Escape, and optionally enables arrow-key traversal across buttons.
 */
export function syncFocusTrap(container: HTMLElement, open: boolean, opts: FocusTrapOptions = {}): void {
  let state = trapStates.get(container);
  if (!state) {
    const created: TrapState = {
      open: false,
      returnFocus: null,
      returnId: '',
      opts,
      onKeyDown: (e: KeyboardEvent) => {
        const cur = trapStates.get(container);
        if (!cur || !cur.open) return;
        if (e.key === 'Escape') {
          if (cur.opts.onEscape) {
            e.preventDefault();
            e.stopPropagation();
            cur.opts.onEscape();
          }
          return;
        }
        const items = getFocusableElements(container);
        if (items.length === 0) return;

        if (e.key === 'Tab') {
          const active = container.ownerDocument.activeElement as HTMLElement | null;
          const idx = active ? items.indexOf(active) : -1;
          e.preventDefault();
          if (e.shiftKey) {
            const nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
            items[nextIdx]!.focus();
          } else {
            const nextIdx = idx < 0 || idx >= items.length - 1 ? 0 : idx + 1;
            items[nextIdx]!.focus();
          }
          return;
        }

        const arrowNav = cur.opts.arrowNav;
        if (!arrowNav || isTextEditable(e.target)) return;
        const buttons = items.filter((el) => el.tagName === 'BUTTON' || el.getAttribute('role') === 'menuitem');
        if (buttons.length === 0) return;
        const active = container.ownerDocument.activeElement as HTMLElement | null;
        const idx = active ? buttons.indexOf(active) : -1;
        let step = 0;
        if (e.key === 'ArrowDown' && (arrowNav === 'vertical' || arrowNav === 'grid')) step = 1;
        else if (e.key === 'ArrowUp' && (arrowNav === 'vertical' || arrowNav === 'grid')) step = -1;
        else if (e.key === 'ArrowRight' && (arrowNav === 'horizontal' || arrowNav === 'grid')) step = 1;
        else if (e.key === 'ArrowLeft' && (arrowNav === 'horizontal' || arrowNav === 'grid')) step = -1;
        else if (e.key === 'Home') {
          e.preventDefault();
          buttons[0]!.focus();
          return;
        } else if (e.key === 'End') {
          e.preventDefault();
          buttons[buttons.length - 1]!.focus();
          return;
        }
        if (step !== 0) {
          e.preventDefault();
          const nextIdx = idx < 0 ? (step > 0 ? 0 : buttons.length - 1) : (idx + step + buttons.length) % buttons.length;
          buttons[nextIdx]!.focus();
        }
      },
    };
    container.addEventListener('keydown', created.onKeyDown);
    trapStates.set(container, created);
    state = created;
  }

  state.opts = opts;
  if (opts.role) container.setAttribute('role', opts.role);
  if (opts.role === 'dialog') container.setAttribute('aria-modal', 'true');
  else container.removeAttribute('aria-modal');
  if (opts.ariaLabel) container.setAttribute('aria-label', opts.ariaLabel);

  const focusChosen = (): void => {
    const target = opts.initialSelector ? container.querySelector<HTMLElement>(opts.initialSelector) : null;
    const focusables = getFocusableElements(container);
    const chosen = target && !target.hasAttribute('disabled') && !isHiddenInTree(target, container) ? target : focusables[0];
    chosen?.focus?.();
  };

  if (open && !state.open && adoptPopover(container, state)) return;
  if (open && !state.open) {
    state.open = true;
    const active = asFocusableEl(container.ownerDocument.activeElement);
    state.returnFocus = active && !container.contains(active) ? active : null;
    state.returnId = state.returnFocus?.id || state.returnId;
    if (container.isConnected) focusChosen();
    else queueMicrotask(() => { if (container.isConnected && trapStates.get(container)?.open) focusChosen(); });
  } else if (open && state.open) {
    const active = asFocusableEl(container.ownerDocument.activeElement);
    if (!active || !container.contains(active)) {
      if (container.isConnected) focusChosen();
      else queueMicrotask(() => { if (container.isConnected && trapStates.get(container)?.open) focusChosen(); });
    }
  } else if (!open && state.open) {
    state.open = false;
    const prev = state.returnFocus?.isConnected ? state.returnFocus : state.returnId ? container.ownerDocument.getElementById(state.returnId) : null;
    state.returnFocus = null;
    // Another dialog that opened in the same step may already hold focus.
    const active = container.ownerDocument.activeElement;
    if (prev && prev.isConnected && !prev.hidden && (!active || active === container.ownerDocument.body || container.contains(active))) {
      prev.focus?.();
    }
  }
}

/** Wires ARIA tablist semantics and Left/Right/Home/End arrow switching onto a horizontal tab bar. */
export function bindTablistArrows(tablistEl: HTMLElement): void {
  tablistEl.setAttribute('role', 'tablist');
  const buttons = Array.from(tablistEl.querySelectorAll<HTMLButtonElement>('button'));
  for (const b of buttons) {
    b.setAttribute('role', 'tab');
    const selected = b.classList.contains('active');
    b.setAttribute('aria-selected', String(selected));
    b.tabIndex = selected ? 0 : -1;
  }
  if (tablistBound.has(tablistEl)) return;
  tablistBound.add(tablistEl);
  tablistEl.addEventListener('keydown', (e) => {
    const tabs = Array.from(tablistEl.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not([disabled])'));
    if (tabs.length === 0) return;
    const active = tablistEl.ownerDocument.activeElement as HTMLButtonElement | null;
    const idx = active ? tabs.indexOf(active) : -1;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = idx < 0 ? 0 : (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = idx <= 0 ? tabs.length - 1 : idx - 1;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx < 0) return;
    e.preventDefault();
    const target = tabs[nextIdx]!;
    for (const t of tabs) {
      const sel = t === target;
      t.tabIndex = sel ? 0 : -1;
      t.setAttribute('aria-selected', String(sel));
    }
    const attr = target.dataset.libTab ? 'data-lib-tab' : target.dataset.inspTab ? 'data-insp-tab' : target.dataset.stageId ? 'data-stage-id' : '';
    const tabKey = target.dataset.libTab || target.dataset.inspTab || target.dataset.stageId;
    target.focus();
    target.click();
    if (attr && tabKey) {
      const root = tablistEl.isConnected ? tablistEl : tablistEl.ownerDocument;
      const refreshed = root.querySelector<HTMLButtonElement>(`button[${attr}="${CSS.escape ? CSS.escape(tabKey) : tabKey}"]`);
      refreshed?.focus();
    }
  });
}
