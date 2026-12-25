import { el } from '../app/dom.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import type { TexturePackManager, TexturePackMode, TexturePackState, TexturePackView } from '../texturePackManager.ts';

let texturePackMenuOpen = false;

export function setTexturePackMenuOpen(open: boolean): void {
  texturePackMenuOpen = open;
}

export interface TexturePackMenuDeps {
  readonly manager: TexturePackManager;
  /** Re-renders the topbar after open state or pack state changes. */
  readonly requestRender: () => void;
  readonly onOpen?: () => void;
  readonly showToast?: (message: string) => void;
}

export function texturePackModeLabel(mode: TexturePackMode, forkLabel: string): string {
  if (mode === 'classic') return 'Classic (ARENA2)';
  if (mode === 'fork-default') return `${forkLabel} Default`;
  return 'Custom';
}

function textButton(label: string, title: string, className = 'tb-text-action'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.title = title;
  return b;
}

function packRow(deps: TexturePackMenuDeps, pack: TexturePackView): HTMLElement {
  const row = el('div', `tp-row${pack.active ? ' is-active' : ''}`);
  row.dataset.texturePackRow = pack.id;
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = pack.enabled;
  check.dataset.texturePack = pack.id;
  check.title = `${pack.enabled ? 'Disable' : 'Enable'} ${pack.label}`;
  check.onchange = () => deps.manager.togglePack(pack.id, check.checked);
  const info = el('label', 'tp-info');
  info.append(el('span', 'tp-name', pack.label), el('span', 'tp-meta', `Priority ${pack.priority}`));
  info.onclick = () => check.click();
  const badges = el('span', 'tp-badges');
  badges.appendChild(el('span', 'tp-badge', pack.source === 'fork' ? 'Fork' : 'User'));
  if (pack.kind === 'dfmod') badges.appendChild(el('span', 'tp-badge', '.dfmod'));
  row.append(check, info, badges);
  if (pack.source === 'user') {
    const rm = textButton('Remove', `Remove ${pack.label}`, 'tb-text-action tp-remove');
    rm.dataset.removeTexturePack = pack.id;
    rm.onclick = () => void deps.manager.removeUserPack(pack.id);
    row.appendChild(rm);
  }
  return row;
}

function renderPopover(deps: TexturePackMenuDeps, state: TexturePackState): HTMLElement {
  const pop = el('div', 'tb-popover tp-popover');
  pop.id = 'texture-pack-popover';
  const head = el('div', 'tb-popover-head');
  head.appendChild(el('span', undefined, 'Texture Packs'));
  const close = textButton('Close', 'Close texture packs', 'tb-text-action tp-close');
  close.onclick = () => {
    texturePackMenuOpen = false;
    deps.requestRender();
  };
  head.appendChild(close);
  pop.appendChild(head);

  const modes = el('div', 'seg-group tp-modes');
  modes.setAttribute('aria-label', 'Texture mode');
  for (const mode of ['classic', 'fork-default', 'custom'] as const) {
    const b = textButton(texturePackModeLabel(mode, state.forkLabel), `Use ${texturePackModeLabel(mode, state.forkLabel)} textures`, '');
    b.dataset.textureMode = mode;
    if (state.mode === mode) b.className = 'active';
    b.onclick = () => deps.manager.setMode(mode);
    modes.appendChild(b);
  }
  pop.appendChild(modes);

  if (state.packs.length === 0) {
    pop.appendChild(el('div', 'fork-pop-hint', state.forkConnected
      ? 'The linked fork has no texture packs. Add a loose PNG folder or a .dfmod.'
      : 'Link a fork or add a loose PNG folder or a .dfmod to layer replacement textures.'));
  } else {
    const list = el('div', 'tp-list');
    for (const pack of [...state.packs].sort((a, b) => b.priority - a.priority)) list.appendChild(packRow(deps, pack));
    pop.appendChild(list);
  }

  const adds = el('div', 'tp-adds');
  const addFolder = textButton('Add PNG Folder', 'Add a folder of loose DFU-named PNG replacements', 'tb-text-action');
  addFolder.id = 'add-texture-folder-btn';
  addFolder.onclick = () => void deps.manager.addUserFolder().catch((err: Error) => deps.showToast?.(err.message));
  const addDfmod = textButton('Add .dfmod', 'Add a DFU mod bundle with texture replacements', 'tb-text-action');
  addDfmod.id = 'add-dfmod-btn';
  addDfmod.onclick = () => void deps.manager.addUserDfmod().catch((err: Error) => deps.showToast?.(err.message));
  adds.append(addFolder, addDfmod);
  pop.appendChild(adds);
  pop.appendChild(el('div', 'fork-pop-hint', 'Higher priority wins. Names match 002_0-0, 2_0-0, and 2_0.'));
  return pop;
}

/** Topbar texture switcher: a text button that opens the pack popover. */
export function renderTexturePackMenu(deps: TexturePackMenuDeps): HTMLElement {
  const state = deps.manager.getState();
  const anchor = el('div', 'popover-anchor');
  const btn = textButton(
    '',
    'Choose classic ARENA2 textures, fork defaults, or a custom pack stack',
    `asset-toggle tp-btn${texturePackMenuOpen ? ' on' : ''}`,
  );
  btn.appendChild(el('span', 'tp-btn-label', `Textures: ${texturePackModeLabel(state.mode, state.forkLabel)}`));
  btn.id = 'texture-pack-btn';
  btn.dataset.textureMode = state.mode;
  btn.onclick = () => {
    texturePackMenuOpen = !texturePackMenuOpen;
    if (texturePackMenuOpen) deps.onOpen?.();
    deps.requestRender();
  };
  anchor.appendChild(btn);
  if (texturePackMenuOpen) {
    const pop = renderPopover(deps, state);
    anchor.appendChild(pop);
    syncFocusTrap(pop, true, {
      role: 'dialog',
      ariaLabel: 'Texture Packs',
      onEscape: () => {
        texturePackMenuOpen = false;
        deps.requestRender();
      },
    });
  }
  return anchor;
}
