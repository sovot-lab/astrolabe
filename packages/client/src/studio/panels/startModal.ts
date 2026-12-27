import { el } from '../app/dom.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import { createAstrolabeLogo, createIcon, createIconButton, type IconName } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

declare const __ASTROLABE_VERSION__: string | undefined;

function appVersion(): string {
  return typeof __ASTROLABE_VERSION__ === 'string' && __ASTROLABE_VERSION__ ? __ASTROLABE_VERSION__ : '0.1.0';
}

function makeActionCard(
  id: string,
  icon: IconName,
  title: string,
  desc: string,
  onClick: () => void,
): HTMLButtonElement {
  const card = document.createElement('button');
  card.type = 'button';
  card.id = id;
  card.className = 'start-action-card';
  const icoWrap = el('span', 'start-action-ico');
  icoWrap.appendChild(createIcon(icon, 18));
  const body = el('div', 'start-action-body');
  body.append(el('div', 'start-action-title', title), el('div', 'start-action-desc', desc));
  card.append(icoWrap, body);
  card.onclick = onClick;
  return card;
}

/** Renders the non-blocking Start Screen modal for new, showcase, archive, and classic projects. */
export function renderStartModal(host: StudioPanelHost, modalEl: HTMLElement): void {
  modalEl.hidden = !host.startModalOpen;
  if (!host.startModalOpen) {
    syncFocusTrap(modalEl, false);
    return;
  }

  modalEl.replaceChildren();
  const card = el('div', 'start-modal-card');
  const head = el('div', 'start-modal-head');
  const brand = el('div', 'start-modal-brand');
  brand.append(
    createAstrolabeLogo(28),
    el('span', 'start-modal-title', 'Astrolabe'),
    el('span', 'artifact-meta-badge', `v${appVersion()}`),
  );
  const arena2Pill = el(
    'span',
    host.assets.connected ? 'start-status-pill is-ready' : 'start-status-pill',
    host.assets.connected ? 'ARENA2 Mounted' : 'ARENA2 Not Linked',
  );
  const closeIcon = createIconButton('x', {
    id: 'start-close-btn',
    title: 'Close Start Screen',
    className: 'icon-btn sm',
    iconSize: 14,
  });
  closeIcon.onclick = () => {
    host.startModalOpen = false;
    host.syncUi();
  };
  const headRight = el('div', 'start-modal-head-right');
  headRight.append(arena2Pill, closeIcon);
  head.append(brand, headRight);

  const grid = el('div', 'start-action-grid');
  grid.append(
    makeActionCard(
      'start-new-blank-btn',
      'file-plus',
      'New Blank Dungeon',
      'Start from an empty stage.',
      () => {
        host.startModalOpen = false;
        host.syncUi();
        host.createNewBlankDungeon();
      },
    ),
    makeActionCard(
      'start-open-showcase-btn',
      'archway',
      'Open Two-Room Crypt Sample',
      'Load the two-room sample dungeon and scenario.',
      () => {
        host.startModalOpen = false;
        host.syncUi();
        host.loadTwoRoomCrypt();
      },
    ),
    makeActionCard(
      'start-open-file-btn',
      'folder-open',
      'Open .astrolabe Project',
      'Open a saved project archive from disk.',
      () => {
        host.startModalOpen = false;
        host.syncUi();
        void host.handleOpenAstrolabe();
      },
    ),
    makeActionCard(
      'start-browse-classic-btn',
      'castle',
      'Browse Classic RDB / RMB',
      host.assets.connected
        ? 'Browse classic dungeons and blocks in the Library.'
        : 'Link your ARENA2 folder to browse classic dungeons and blocks.',
      () => {
        host.startModalOpen = false;
        if (host.assets.connected) {
          host.libraryTab = 'dungeons';
          host.libraryOpen = true;
          host.syncUi();
        } else {
          host.syncUi();
          void host.connectArena2();
        }
      },
    ),
  );

  const footer = el('div', 'start-modal-footer');
  const aboutBtn = document.createElement('button');
  aboutBtn.type = 'button';
  aboutBtn.id = 'start-about-btn';
  aboutBtn.className = 'solid';
  aboutBtn.textContent = 'About and Licenses';
  aboutBtn.onclick = () => {
    host.startModalOpen = false;
    host.aboutModalOpen = true;
    host.syncUi();
  };
  footer.append(aboutBtn);

  card.append(head, grid, footer);
  modalEl.appendChild(card);
  modalEl.onclick = (e) => {
    if (e.target === modalEl) {
      host.startModalOpen = false;
      host.syncUi();
    }
  };
  syncFocusTrap(modalEl, true, {
    initialSelector: '#start-new-blank-btn',
    role: 'dialog',
    ariaLabel: 'Start Screen',
    arrowNav: 'grid',
    onEscape: () => {
      host.startModalOpen = false;
      host.syncUi();
    },
  });
}
