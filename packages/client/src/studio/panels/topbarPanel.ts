import type { AuthoringMode } from '@astrolabe/core';
import { getTargetProfile } from '@astrolabe/targets';
import { el } from '../app/dom.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import { createAstrolabeLogo, createIconButton } from './icons.ts';
import { renderStageSwitcher } from './stageSwitcher.ts';
import { renderTexturePackMenu, setTexturePackMenuOpen } from './texturePackMenu.ts';
import type { StudioPanelHost } from './types.ts';

let forkMenuOpen = false;

export function renderTopbarPanel(host: StudioPanelHost, topbarEl: HTMLElement): void {
  const doc = host.store.activeDoc;
  const title = doc.title;
  const assetMode = host.session.assetMode;
  const stagesSnap = host.getStagesSnapshot();
  topbarEl.replaceChildren();

  const brand = document.createElement('button');
  brand.type = 'button';
  brand.id = 'brand-start-btn';
  brand.className = 'tb-brand';
  brand.title = 'Open Start Screen';
  brand.append(createAstrolabeLogo(22), el('span', undefined, 'Astrolabe'));
  brand.onclick = () => {
    host.startModalOpen = !host.startModalOpen;
    if (host.startModalOpen) {
      host.aboutModalOpen = false;
      host.paletteOpen = false;
    }
    host.syncUi();
  };
  topbarEl.appendChild(brand);

  const showDocPill = stagesSnap.stages.length <= 1 && stagesSnap.currentStage.name !== title;
  if (showDocPill) {
    const docPill = document.createElement('div');
    docPill.className = 'tb-doc-pill';
    docPill.title = title;
    docPill.textContent = title;
    topbarEl.appendChild(docPill);
  }

  topbarEl.appendChild(el('div', 'tb-sep'));
  renderStageSwitcher(host, topbarEl);

  const targets = document.createElement('div');
  targets.className = 'seg-group tb-fork-group';
  targets.setAttribute('aria-label', 'Target runtime');
  for (const forkReg of host.assets.forks.listVisibleForks()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.target = forkReg.id;
    btn.textContent = forkReg.shortLabel;
    btn.title = `${forkReg.name} (${forkReg.baseRuntime.toUpperCase()} runtime)`;
    if (host.target === forkReg.id) btn.classList.add('active');
    btn.onclick = () => {
      forkMenuOpen = false;
      host.setTarget(forkReg.id);
    };
    targets.appendChild(btn);
  }

  const addForkAnchor = el('div', 'popover-anchor');
  const addForkBtn = document.createElement('button');
  addForkBtn.type = 'button';
  addForkBtn.id = 'add-fork-btn';
  addForkBtn.className = forkMenuOpen ? 'tb-fork-add on' : 'tb-fork-add';
  addForkBtn.title = 'Add or manage Daggerfall forks';
  addForkBtn.textContent = '+';
  addForkBtn.onclick = () => {
    forkMenuOpen = !forkMenuOpen;
    if (forkMenuOpen) {
      setTexturePackMenuOpen(false);
      host.missingPopoverOpen = false;
      host.overlayPopoverOpen = false;
      host.stageMenuOpen = false;
      void host.assets.forks.refreshNearby().then(() => {
        if (forkMenuOpen) host.syncUi();
      });
    }
    host.syncUi();
  };
  addForkAnchor.appendChild(addForkBtn);

  if (forkMenuOpen) {
    const pop = el('div', 'tb-popover fork-add-popover');
    pop.id = 'fork-add-popover';

    const popHead = el('div', 'tb-popover-head');
    popHead.appendChild(el('span', undefined, 'Fork Hooks & Runtimes'));
    const closePop = createIconButton('x', {
      title: 'Close fork menu',
      className: 'icon-btn sm',
      iconSize: 12,
    });
    closePop.onclick = () => {
      forkMenuOpen = false;
      host.syncUi();
    };
    popHead.appendChild(closePop);
    pop.appendChild(popHead);

    const linkBtn = createIconButton('folder-open', {
      id: 'add-fork-folder-btn',
      label: 'Link Fork Folder...',
      title: 'Pick a local fork folder or astrolabe-fork.json directory',
      className: 'solid teal-on fork-link-cta',
      iconSize: 14,
    });
    linkBtn.onclick = () => {
      void (async () => {
        const res = await host.assets.forks.addForkFromPicker();
        forkMenuOpen = false;
        if (!res.ok || !res.registration) {
          if (res.error && res.error !== 'Cancelled') host.showToast(res.error);
          host.syncUi();
          return;
        }
        host.setTarget(res.registration.id);
        host.showToast(`Hooked fork ${res.registration.shortLabel}`);
      })();
    };
    pop.appendChild(linkBtn);

    const autoDetectBtn = createIconButton('search', {
      id: 'fork-autodetect-btn',
      label: 'Auto-Detect ARENA2 & Bunnyfall',
      title: 'Scan standard folders for ARENA2 and Bunnyfall installs',
      className: 'solid fork-link-cta',
      iconSize: 14,
    });
    autoDetectBtn.onclick = () => {
      void host.autoDetectInstalls?.().then(() => {
        if (forkMenuOpen) host.syncUi();
      });
    };
    pop.appendChild(autoDetectBtn);

    const nearby = host.assets.forks.listUnaddedNearbyForks();
    if (nearby.length > 0) {
      pop.appendChild(el('div', 'fork-pop-sec-label', 'Detected on Disk'));
      for (const cand of nearby) {
        const row = el('div', 'fork-pop-row');
        row.dataset.detectedFork = cand.id;
        const info = el('div', 'fork-pop-info');
        info.append(
          el('span', 'fork-pop-name', cand.shortLabel),
          el('span', 'fork-pop-meta', `${cand.folderName} · ${cand.summary}`),
        );
        const addOne = createIconButton('plus', {
          label: 'Add',
          className: 'solid',
          iconSize: 12,
        });
        addOne.dataset.addDetectedFork = cand.id;
        addOne.onclick = () => {
          void (async () => {
            const res = await host.assets.forks.addDetectedFork(cand);
            forkMenuOpen = false;
            if (!res.ok || !res.registration) {
              host.showToast(res.error || `Could not attach ${cand.shortLabel}`);
              host.syncUi();
              return;
            }
            host.setTarget(res.registration.id);
            host.showToast(`Added fork ${res.registration.shortLabel}`);
          })();
        };
        row.append(info, addOne);
        pop.appendChild(row);
      }
    }

    const added = host.assets.forks.listAddedForks();
    if (added.length > 0) {
      pop.appendChild(el('div', 'fork-pop-sec-label', 'Added Forks'));
      for (const reg of added) {
        const st = host.assets.forkGround.getState(reg.id);
        const row = el('div', 'fork-pop-row');
        const info = el('div', 'fork-pop-info');
        const hookNote = st.profile?.summary ?? `${reg.baseRuntime.toUpperCase()} Base`;
        info.append(
          el('span', 'fork-pop-name', reg.shortLabel),
          el('span', 'fork-pop-meta', hookNote),
        );
        const rmBtn = createIconButton('x', {
          title: `Remove ${reg.shortLabel}`,
          className: 'icon-btn sm',
          iconSize: 12,
        });
        rmBtn.dataset.removeFork = reg.id;
        rmBtn.onclick = () => {
          void (async () => {
            await host.assets.forks.removeFork(reg.id);
            if (host.target === reg.id) {
              host.setTarget('dfu');
            } else {
              host.syncUi();
            }
            host.showToast(`Removed fork ${reg.shortLabel}`);
          })();
        };
        row.append(info, rmBtn);
        pop.appendChild(row);
      }
    }

    pop.appendChild(
      el('div', 'fork-pop-hint', 'Reads astrolabe-fork.json (manifest, ESM worker, or CLI JSON hooks).'),
    );
    addForkAnchor.appendChild(pop);
    syncFocusTrap(pop, true, {
      role: 'menu',
      ariaLabel: 'Fork Hooks and Runtimes',
      arrowNav: 'vertical',
      onEscape: () => {
        forkMenuOpen = false;
        host.syncUi();
      },
    });
  }

  targets.appendChild(addForkAnchor);

  const curMode: AuthoringMode = doc.authoringMode ?? 'dungeonAndScenario';
  const modeGroup = document.createElement('div');
  modeGroup.id = 'authoring-mode-toggle';
  modeGroup.className = 'seg-group';
  modeGroup.setAttribute('aria-label', 'Authoring mode');
  (
    [
      { id: 'dungeonOnly', label: 'Dungeon', title: 'Dungeon Only geometry and patrols' },
      { id: 'dungeonAndScenario', label: 'Scenario', title: 'Dungeon + Scenario beats, scripts, and multi-stage portals' },
    ] as const
  ).forEach((m) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = m.label;
    btn.title = m.title;
    if (curMode === m.id) btn.className = 'active';
    btn.dataset.authoringMode = m.id;
    btn.onclick = () => {
      host.store.setAuthoringMode(m.id);
      host.showToast(`Switched mode to ${m.label}`);
    };
    modeGroup.appendChild(btn);
  });

  const spacer = document.createElement('div');
  spacer.className = 'tb-spacer';

  topbarEl.append(targets, modeGroup, spacer);

  if (host.recoverySnapshot) {
    const recWrap = document.createElement('div');
    recWrap.id = 'autosave-recovery-banner';
    recWrap.className = 'recovery-pill';
    recWrap.appendChild(el('span', undefined, `Recover: ${host.recoverySnapshot.title}`));

    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.id = 'recover-autosave-btn';
    recBtn.className = 'teal-on';
    recBtn.textContent = 'Restore';
    recBtn.onclick = () => host.recoverAutosave();

    const disBtn = createIconButton('x', {
      id: 'dismiss-autosave-btn',
      title: 'Dismiss recovery draft',
      iconSize: 13,
      className: 'icon-btn sm',
    });
    disBtn.onclick = () => host.dismissAutosave();

    recWrap.append(recBtn, disBtn);
    topbarEl.appendChild(recWrap);
  }

  const missingKeys = host.assets.getMissingAssets();
  if (missingKeys.length > 0) {
    const missWrap = el('div', 'popover-anchor');
    const missingBtn = createIconButton('alert-triangle', {
      id: 'missing-arena2-pill',
      label: `${missingKeys.length}`,
      title: 'Inspect missing ARENA2 archives or records',
      className: 'tb-missing-badge',
      iconSize: 14,
    });
    missingBtn.onclick = () => {
      host.missingPopoverOpen = !host.missingPopoverOpen;
      host.overlayPopoverOpen = false;
      forkMenuOpen = false;
      host.syncUi();
    };
    missWrap.appendChild(missingBtn);

    if (host.missingPopoverOpen) {
      const pop = el('div', 'tb-popover');
      pop.id = 'missing-arena2-popover';
      const popHead = el('div', 'tb-popover-head');
      popHead.appendChild(el('span', undefined, `Missing ARENA2 (${missingKeys.length})`));
      const closePop = createIconButton('x', {
        title: 'Close',
        iconSize: 13,
        className: 'icon-btn sm',
      });
      closePop.onclick = () => {
        host.missingPopoverOpen = false;
        host.syncUi();
      };
      popHead.appendChild(closePop);
      const list = el('div', 'tb-popover-list');
      for (const k of missingKeys.slice(0, 24)) {
        list.appendChild(el('div', 'tb-popover-item', k));
      }
      pop.append(popHead, list);
      missWrap.appendChild(pop);
      syncFocusTrap(pop, true, {
        role: 'dialog',
        ariaLabel: 'Missing ARENA2 assets',
        onEscape: () => {
          host.missingPopoverOpen = false;
          host.syncUi();
        },
      });
    }
    topbarEl.appendChild(missWrap);
  }

  const isLive = host.liveStatus === 'connected';
  const agentBtn = document.createElement('button');
  agentBtn.type = 'button';
  agentBtn.id = 'agent-panel-btn';
  agentBtn.className = `tb-agent-btn${isLive ? ' is-live' : ''}${host.agentPanelOpen ? ' teal-on' : ''}`;
  agentBtn.dataset.live = isLive ? 'true' : 'false';
  agentBtn.title = isLive ? 'Agent WebSocket bridge connected' : 'Open Agent & MCP Bridge';
  if (isLive) {
    const sq = el('span', 'agent-live-sq');
    sq.setAttribute('aria-hidden', 'true');
    agentBtn.append(sq, document.createTextNode('Live'));
  } else {
    agentBtn.textContent = 'Agent';
  }
  agentBtn.onclick = () => {
    host.agentPanelOpen = !host.agentPanelOpen;
    if (host.agentPanelOpen && window.innerWidth < 1024) host.inspectorOpen = false;
    host.syncUi();
  };

  const assetBtn = document.createElement('button');
  assetBtn.type = 'button';
  assetBtn.id = 'asset-mode-toggle';
  assetBtn.className = `asset-toggle${assetMode === 'arena2' ? ' is-arena2' : ''}`;
  assetBtn.title = !host.assets.connected
    ? 'Connect local ARENA2 folder'
    : assetMode === 'arena2'
      ? 'ARENA2 assets connected (click to switch to procedural fallback)'
      : 'Switch to ARENA2 assets';
  const arena2Sq = el('span', 'arena2-sq');
  arena2Sq.setAttribute('aria-hidden', 'true');
  assetBtn.append(
    arena2Sq,
    document.createTextNode(assetMode === 'arena2' ? (host.assets.connected ? 'ARENA2' : 'Link') : 'Fallback'),
  );
  assetBtn.onclick = () => {
    if (!host.assets.connected) {
      void host.connectArena2();
      return;
    }
    host.renderer.invalidateScene();
    host.session.setAssetMode(assetMode === 'arena2' ? 'fallback' : 'arena2');
    host.showToast(`Switched asset source to ${assetMode === 'arena2' ? 'Procedural Fallback' : 'ARENA2'}`);
  };

  const actions = el('div', 'tb-actions');
  const makeActionBtn = (label: string, title: string, id?: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    if (id) b.id = id;
    b.className = 'tb-text-action';
    b.textContent = label;
    b.title = title;
    return b;
  };

  const newBtn = makeActionBtn('New', 'New blank zero-node dungeon canvas', 'new-blank-dungeon-btn');
  newBtn.onclick = () => host.createNewBlankDungeon();

  const openBtn = makeActionBtn('Open', 'Open .astrolabe project');
  openBtn.onclick = () => void host.handleOpenAstrolabe();

  const undoBtn = makeActionBtn('Undo', 'Undo (Ctrl+Z)');
  undoBtn.disabled = !host.store.canUndo();
  undoBtn.onclick = () => {
    host.store.undo();
    host.renderer.invalidateScene();
  };

  const redoBtn = makeActionBtn('Redo', 'Redo (Ctrl+Y / Ctrl+Shift+Z)', 'topbar-redo-btn');
  redoBtn.disabled = !host.store.canRedo();
  redoBtn.onclick = () => {
    host.store.redo();
    host.renderer.invalidateScene();
  };

  const saveBtn = makeActionBtn('Save', 'Save .astrolabe archive (Ctrl+S)');
  saveBtn.onclick = () => void host.triggerExport('astrolabe');

  const aboutBtn = makeActionBtn('Info', 'About Astrolabe and Licenses', 'about-modal-btn');
  aboutBtn.onclick = () => {
    host.aboutModalOpen = true;
    host.startModalOpen = false;
    host.paletteOpen = false;
    host.syncUi();
  };

  actions.append(newBtn, openBtn, undoBtn, redoBtn, saveBtn, aboutBtn);

  const exportShort = getTargetProfile(host.target).shortLabel;
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.id = 'export-target-btn';
  exportBtn.className = 'primary';
  exportBtn.textContent = `Export ${exportShort}`;
  exportBtn.title = `Export compiled bundle for ${exportShort}`;
  exportBtn.onclick = () => void host.triggerExport('target');

  topbarEl.appendChild(agentBtn);
  if (host.assets.texturePacks) {
    topbarEl.appendChild(renderTexturePackMenu({
      manager: host.assets.texturePacks,
      requestRender: () => host.syncUi(),
      onOpen: () => {
        forkMenuOpen = false;
        host.missingPopoverOpen = false;
      },
      showToast: (m) => host.showToast(m),
    }));
  }
  topbarEl.append(assetBtn, actions, exportBtn);
}
