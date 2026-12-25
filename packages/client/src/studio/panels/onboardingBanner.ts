import { el } from '../app/dom.ts';
import { createIcon, createIconButton } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

/** Shows a compact dismissible bar when auto-detection finishes without an ARENA2 folder. */
export function renderArena2OnboardingBanner(host: StudioPanelHost, bannerEl: HTMLElement): void {
  const show = host.arena2AutoChecked && !host.assets.connected && !host.arena2BannerDismissed && !host.renderer.walkMode;
  bannerEl.hidden = !show;
  if (!show) return;

  bannerEl.replaceChildren();
  const msgWrap = el('div', 'onboarding-msg');
  msgWrap.append(
    createIcon('database', 14),
    el(
      'span',
      undefined,
      'Link your local Daggerfall ARENA2 folder to browse classic dungeons, RDB/RMB blocks, and textures.',
    ),
  );

  const actions = el('div', 'onboarding-actions');
  const linkBtn = document.createElement('button');
  linkBtn.type = 'button';
  linkBtn.id = 'onboarding-link-arena2-btn';
  linkBtn.className = 'primary';
  linkBtn.textContent = 'Link ARENA2...';
  linkBtn.onclick = () => void host.connectArena2();

  const autoBtn = document.createElement('button');
  autoBtn.type = 'button';
  autoBtn.id = 'onboarding-autodetect-btn';
  autoBtn.className = 'solid';
  autoBtn.textContent = 'Auto-Detect';
  autoBtn.title = 'Scan standard folders for ARENA2 and Bunnyfall';
  autoBtn.onclick = () => void host.autoDetectInstalls?.();

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.id = 'onboarding-start-btn';
  startBtn.className = 'solid';
  startBtn.textContent = 'Start Screen';
  startBtn.onclick = () => {
    host.startModalOpen = true;
    host.syncUi();
  };

  const dismissBtn = createIconButton('x', {
    id: 'onboarding-dismiss-btn',
    title: 'Dismiss ARENA2 notice',
    className: 'icon-btn sm',
    iconSize: 13,
  });
  dismissBtn.onclick = () => host.dismissArena2Banner();

  actions.append(linkBtn, autoBtn, startBtn, dismissBtn);
  bannerEl.append(msgWrap, actions);
}
