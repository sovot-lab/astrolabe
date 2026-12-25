import { el } from './dom.ts';
import { syncFocusTrap } from './focusTrap.ts';

export interface DialogChoice<T extends string> {
  id: T;
  label: string;
  primary?: boolean;
}

export interface DialogOptions<T extends string> {
  title: string;
  message: string;
  choices: readonly DialogChoice<T>[];
  /** Returned on Escape, on abort, and while another dialog is open; its button has the initial focus. */
  cancelId: T;
  signal?: AbortSignal;
}

/** A modal question with one button per choice; resolves with the chosen id. */
export function askDialog<T extends string>(opts: DialogOptions<T>): Promise<T> {
  if (opts.signal?.aborted || document.querySelector('.ask-dialog-overlay')) return Promise.resolve(opts.cancelId);
  return new Promise<T>((resolve) => {
    const overlay = el('div', 'ask-dialog-overlay');
    const card = el('div', 'about-modal-card ask-dialog-card');
    const actions = el('div', 'ask-dialog-actions');
    const close = (id: T): void => {
      opts.signal?.removeEventListener('abort', abort);
      syncFocusTrap(overlay, false);
      overlay.remove();
      resolve(id);
    };
    const abort = (): void => close(opts.cancelId);
    for (const choice of opts.choices) {
      const btn = el('button', choice.primary ? 'primary' : 'solid', choice.label);
      btn.type = 'button';
      btn.id = `ask-dialog-${choice.id}`;
      btn.onclick = () => close(choice.id);
      actions.appendChild(btn);
    }
    card.append(el('div', 'drawer-head-title', opts.title), el('p', 'about-copy', opts.message), actions);
    overlay.appendChild(card);
    // A click outside a button must not move focus to the page, where editor shortcuts listen.
    overlay.addEventListener('mousedown', (e) => {
      if (!(e.target as HTMLElement).closest('button')) e.preventDefault();
    });
    document.body.appendChild(overlay);
    opts.signal?.addEventListener('abort', abort);
    syncFocusTrap(overlay, true, {
      initialSelector: `#ask-dialog-${opts.cancelId}`,
      role: 'dialog',
      ariaLabel: opts.title,
      onEscape: abort,
    });
    overlay.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') e.preventDefault();
      e.stopPropagation();
    });
  });
}
