import { createIcon, type IconName } from './icons.ts';

const SECTION_OPEN_STATE = new Map<string, boolean>();

export function isAccordionOpen(id: string, defaultOpen = true): boolean {
  return SECTION_OPEN_STATE.get(id) ?? defaultOpen;
}

/** Creates a persistent collapsible Inspector accordion card using DOM elements. */
export function createAccordionSection(
  id: string,
  title: string,
  _icon: IconName,
  opts: {
    defaultOpen?: boolean;
    badge?: string;
    headerAction?: HTMLElement;
    className?: string;
  } = {},
): { section: HTMLElement; body: HTMLElement } {
  const defaultOpen = opts.defaultOpen ?? true;
  let open = isAccordionOpen(id, defaultOpen);

  const section = document.createElement('div');
  section.className = opts.className
    ? `insp-section insp-accordion ${opts.className}`
    : 'insp-section insp-accordion';
  section.dataset.accordionId = id;
  if (!open) section.classList.add('is-collapsed');

  const headRow = document.createElement('div');
  headRow.className = 'insp-acc-bar';

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'insp-acc-head';
  toggleBtn.setAttribute('aria-expanded', String(open));

  const chev = createIcon('chevron-down', 13, 'insp-acc-chev');
  const titleEl = document.createElement('span');
  titleEl.className = 'insp-acc-title';
  titleEl.textContent = title;
  toggleBtn.append(chev, titleEl);

  if (opts.badge) {
    const badgeEl = document.createElement('span');
    badgeEl.className = 'insp-acc-badge';
    badgeEl.textContent = opts.badge;
    toggleBtn.appendChild(badgeEl);
  }

  headRow.appendChild(toggleBtn);
  if (opts.headerAction) {
    const actWrap = document.createElement('div');
    actWrap.className = 'insp-acc-action';
    actWrap.appendChild(opts.headerAction);
    headRow.appendChild(actWrap);
  }

  const body = document.createElement('div');
  body.className = 'insp-acc-body';
  body.hidden = !open;

  toggleBtn.onclick = () => {
    open = !open;
    SECTION_OPEN_STATE.set(id, open);
    body.hidden = !open;
    section.classList.toggle('is-collapsed', !open);
    toggleBtn.setAttribute('aria-expanded', String(open));
  };

  section.append(headRow, body);
  return { section, body };
}
