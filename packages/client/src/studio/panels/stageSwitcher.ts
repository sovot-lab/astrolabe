import type { AuthoringStageKind } from '@astrolabe/core';
import { el } from '../app/dom.ts';
import { bindTablistArrows, syncFocusTrap } from '../app/focusTrap.ts';
import type { StudioPanelHost } from './types.ts';

const CREATE_STAGE_OPTIONS: ReadonlyArray<{ kind: AuthoringStageKind; label: string }> = [
  { kind: 'outdoor_parcel', label: 'Outdoor Parcel' },
  { kind: 'dungeon', label: 'Dungeon Stage' },
  { kind: 'interior_shell', label: 'Interior Shell' },
  { kind: 'pocket_skybox', label: 'Pocket Skybox' },
];

/** Renders multi-stage switcher tabs and stage creation controls in the topbar. */
export function renderStageSwitcher(host: StudioPanelHost, topbarEl: HTMLElement): void {
  const snap = host.getStagesSnapshot();
  const wrap = document.createElement('div');
  wrap.className = 'tb-stage-switcher';
  wrap.setAttribute('aria-label', 'Project stages');
  // Only the pills scroll; a scrolling parent would clip the add menu.
  const pills = el('div', 'tb-stage-pills');
  let activePill: HTMLButtonElement | null = null;

  for (const st of snap.stages) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const isActive = st.id === snap.activeStageId;
    btn.className = isActive ? 'tb-stage-pill active' : 'tb-stage-pill';
    if (isActive) activePill = btn;
    btn.dataset.stageId = st.id;
    btn.title = `${st.name} (${st.kind})`;
    btn.appendChild(el('span', 'tb-stage-name', st.name));
    btn.onclick = () => {
      if (st.id !== snap.activeStageId) host.switchStage(st.id);
    };
    pills.appendChild(btn);
  }

  const addWrap = el('div', 'popover-anchor');
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.id = 'add-stage-btn';
  addBtn.className = 'tb-stage-add';
  addBtn.title = 'Add a new stage to this multi-stage scenario';
  if (snap.stages.length < 2) {
    addBtn.textContent = '+ Stage';
  } else {
    addBtn.textContent = '+';
    addBtn.setAttribute('aria-label', 'Add stage');
  }
  addBtn.onclick = () => {
    host.stageMenuOpen = !host.stageMenuOpen;
    host.syncUi();
  };
  addWrap.appendChild(addBtn);

  if (host.stageMenuOpen) {
    const pop = el('div', 'tb-popover stage-add-popover');
    pop.id = 'stage-add-popover';
    for (const opt of CREATE_STAGE_OPTIONS) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'tb-popover-item';
      item.dataset.createStageKind = opt.kind;
      item.textContent = opt.label;
      item.onclick = () => {
        host.stageMenuOpen = false;
        host.createNewStage(opt.kind);
      };
      pop.appendChild(item);
    }
    addWrap.appendChild(pop);
    syncFocusTrap(pop, true, {
      role: 'menu',
      ariaLabel: 'Add stage menu',
      arrowNav: 'vertical',
      onEscape: () => {
        host.stageMenuOpen = false;
        host.syncUi();
      },
    });
  }

  bindTablistArrows(pills);
  wrap.append(pills, addWrap);
  topbarEl.appendChild(wrap);
  if (activePill && typeof activePill.scrollIntoView === 'function') {
    activePill.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}
