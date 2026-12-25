import { el } from '../app/dom.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import { createAstrolabeLogo } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

declare const __ASTROLABE_VERSION__: string | undefined;

function appVersion(): string {
  return typeof __ASTROLABE_VERSION__ === 'string' && __ASTROLABE_VERSION__ ? __ASTROLABE_VERSION__ : '0.1.0';
}

/** Renders the About, runtime status, license, and third-party software modal. */
export function renderAboutModal(host: StudioPanelHost, modalEl: HTMLElement): void {
  modalEl.hidden = !host.aboutModalOpen;
  if (!host.aboutModalOpen) {
    syncFocusTrap(modalEl, false);
    return;
  }

  modalEl.replaceChildren();
  const card = el('div', 'about-modal-card');
  const head = el('div', 'palette-head');
  const titleWrap = el('div', 'start-modal-brand');
  titleWrap.append(
    createAstrolabeLogo(24),
    el('span', 'drawer-head-title', 'About Astrolabe'),
    el('span', 'artifact-meta-badge', `v${appVersion()}`),
  );
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'about-close-btn';
  closeBtn.className = 'primary';
  closeBtn.textContent = 'Close';
  closeBtn.onclick = () => {
    host.aboutModalOpen = false;
    host.syncUi();
  };
  head.append(titleWrap, closeBtn);

  const summary = el(
    'p',
    'about-copy',
    'Astrolabe is a standalone 3D dungeon and scenario studio for Daggerfall Unity, Daggerfall Online, and compatible forks.',
  );

  const runtimeSec = el('div', 'about-section');
  runtimeSec.append(
    el('div', 'about-sec-title', 'Runtime'),
    el('div', 'about-kv-row', `Target: ${host.target.toUpperCase()}`),
    el('div', 'about-kv-row', `ARENA2: ${host.assets.connected ? 'Mounted' : 'Not linked'}`),
    el('div', 'about-kv-row', `Renderer: ${host.glRenderer || 'WebGL2 unavailable'}`),
  );

  const licenseSec = el('div', 'about-section');
  licenseSec.append(
    el('div', 'about-sec-title', 'License'),
    el('div', 'about-kv-row', 'GNU Affero General Public License v3.0 (AGPL-3.0-only)'),
    el('div', 'about-kv-row', 'Copyright 2026 sovot-lab'),
    el(
      'p',
      'about-copy',
      'Astrolabe is free software licensed under GNU AGPL v3.0 (AGPL-3.0-only). Distributed or network-hosted modified versions must make corresponding source available under the same license; see LICENSE and NOTICE.',
    ),
    el(
      'p',
      'about-copy',
      'Astrolabe is an independent tool and is not affiliated with Bethesda Softworks, Daggerfall Unity, or Daggerfall Online. Game data files must be supplied by the user.',
    ),
  );

  const tpSec = el('div', 'about-section');
  const tpList = el('ul', 'about-list');
  for (const item of [
    'Electron (desktop shell and IPC host)',
    'Vite (client bundler and dev server)',
    'TypeScript (compiler and static type checks)',
    'ws (loopback live-sync WebSocket transport)',
  ]) {
    tpList.appendChild(el('li', undefined, item));
  }
  tpSec.append(el('div', 'about-sec-title', 'Third-Party Software'), tpList);

  card.append(head, summary, runtimeSec, licenseSec, tpSec);
  modalEl.appendChild(card);
  modalEl.onclick = (e) => {
    if (e.target === modalEl) {
      host.aboutModalOpen = false;
      host.syncUi();
    }
  };
  syncFocusTrap(modalEl, true, {
    initialSelector: '#about-close-btn',
    role: 'dialog',
    ariaLabel: 'About Astrolabe',
    onEscape: () => {
      host.aboutModalOpen = false;
      host.syncUi();
    },
  });
}
