import { listAllNodes } from '@astrolabe/core';
import { captureFocus } from '../app/focusKeeper.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import { el } from '../app/dom.ts';
import { createIconButton } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

export function renderPaletteModal(host: StudioPanelHost, paletteEl: HTMLElement): void {
  // A palette that stays open keeps its query and focus through a rebuild.
  const query = paletteEl.hidden ? '' : paletteEl.querySelector<HTMLInputElement>('#palette-search-input')?.value ?? '';
  const restoreFocus = !paletteEl.hidden && paletteEl.contains(document.activeElement) ? captureFocus(document) : null;
  paletteEl.hidden = !host.paletteOpen;
  if (!host.paletteOpen) {
    syncFocusTrap(paletteEl, false);
    return;
  }

  paletteEl.replaceChildren();
  const box = document.createElement('div');
  box.className = 'palette-box';
  const head = el('div', 'palette-head');
  head.appendChild(el('span', 'drawer-head-title', 'Command Palette'));
  const closeBtn = createIconButton('x', {
    id: 'palette-close-btn',
    title: 'Close Command Palette',
    className: 'icon-btn sm',
    iconSize: 14,
  });
  closeBtn.onclick = () => {
    host.paletteOpen = false;
    host.syncUi();
  };
  head.appendChild(closeBtn);
  const input = document.createElement('input');
  input.id = 'palette-search-input';
  input.placeholder = 'Search commands or nodes...';
  input.value = query;
  box.append(head, input);

  const list = document.createElement('div');
  list.className = 'palette-results';
  list.style.display = 'flex';
  list.style.flexDirection = 'column';
  list.style.gap = '4px';

  const quickCommands: Array<{ id: string; label: string; run: () => void }> = [
    {
      id: 'cmd-light-torch',
      label: 'Lighting: Torchlight Preview',
      run: () => {
        host.session.setReadability({ lightingMode: 'torchlight' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-light-fullbright',
      label: 'Lighting: Fullbright Inspection',
      run: () => {
        host.session.setReadability({ lightingMode: 'fullbright' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-light-lit',
      label: 'Lighting: Lit Classic',
      run: () => {
        host.session.setReadability({ lightingMode: 'lit' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-markers-silhouettes',
      label: 'Markers: Silhouettes (Default)',
      run: () => {
        host.session.setReadability({ markerStyle: 'silhouettes' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-markers-frameless',
      label: 'Markers: Frameless Icons',
      run: () => {
        host.session.setReadability({ markerStyle: 'frameless' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-heraldic',
      label: 'Palette: Earthy Heraldic (Default)',
      run: () => {
        host.session.setReadability({ markerPalette: 'heraldic' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-core4',
      label: 'Palette: Core 4',
      run: () => {
        host.session.setReadability({ markerPalette: 'core4' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-vivid',
      label: 'Palette: Vivid Game-Engine',
      run: () => {
        host.session.setReadability({ markerPalette: 'vivid' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-colorblind',
      label: 'Palette: Colorblind-Safe (Okabe-Ito)',
      run: () => {
        host.session.setReadability({ markerPalette: 'colorblind' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-a11y-high-contrast',
      label: 'Accessibility: Toggle High Contrast',
      run: () => {
        host.session.setReadability({ highContrast: !host.session.readability.highContrast });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-a11y-reduced-motion',
      label: 'Accessibility: Toggle Reduced Motion',
      run: () => {
        host.session.setReadability({ reducedMotion: !host.session.readability.reducedMotion });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-a11y-axis-labels',
      label: 'Accessibility: Toggle Always Show Axis Labels',
      run: () => {
        host.session.setReadability({ alwaysShowAxisLabels: !host.session.readability.alwaysShowAxisLabels });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-audit',
      label: 'Run Playability Audit',
      run: () => {
        host.agentPanelOpen = true;
        host.runInlineAudit();
      },
    },
    {
      id: 'cmd-start-screen',
      label: 'Open Start Screen',
      run: () => {
        host.startModalOpen = true;
        host.aboutModalOpen = false;
      },
    },
    {
      id: 'cmd-about',
      label: 'About and Licenses',
      run: () => {
        host.aboutModalOpen = true;
        host.startModalOpen = false;
      },
    },
    {
      id: 'cmd-cycle-marker',
      label: 'Cycle Overlapping Marker (])',
      run: () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ']' }));
      },
    },
  ];

  let activeIdx = 0;
  let resultBtns: HTMLButtonElement[] = [];
  const syncActiveHighlight = () => {
    if (resultBtns.length === 0) {
      activeIdx = 0;
      return;
    }
    if (activeIdx >= resultBtns.length) activeIdx = 0;
    if (activeIdx < 0) activeIdx = resultBtns.length - 1;
    resultBtns.forEach((btn, i) => {
      const active = i === activeIdx;
      btn.classList.toggle('is-active-match', active);
      btn.setAttribute('aria-selected', String(active));
      if (active && typeof btn.scrollIntoView === 'function') {
        btn.scrollIntoView({ block: 'nearest' });
      }
    });
  };

  const renderMatches = () => {
    list.replaceChildren();
    resultBtns = [];
    const q = input.value.trim().toLowerCase();

    for (const cmd of quickCommands) {
      if (q && !cmd.label.toLowerCase().includes(q)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tree-row';
      b.setAttribute('role', 'option');
      b.dataset.paletteCommand = cmd.id;
      b.textContent = cmd.label;
      b.onclick = () => {
        host.paletteOpen = false;
        syncFocusTrap(paletteEl, false);
        cmd.run();
        host.syncUi();
      };
      resultBtns.push(b);
      list.appendChild(b);
    }

    const filteredNodes = listAllNodes(host.store.activeDoc)
      .filter((n) => !q || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q) || n.kind.toLowerCase().includes(q))
      .slice(0, 30);

    for (const n of filteredNodes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tree-row';
      b.setAttribute('role', 'option');
      b.dataset.paletteNode = n.id;
      b.textContent = `${n.name} (${n.kind})`;
      b.onclick = () => {
        host.paletteOpen = false;
        syncFocusTrap(paletteEl, false);
        host.selectNodes([n.id]);
        host.renderer.focusOnNode(n);
        host.renderer.render(host.store.activeDoc, host.compileResult);
      };
      resultBtns.push(b);
      list.appendChild(b);
    }

    if (resultBtns.length === 0) {
      list.appendChild(el('div', 'lens-diff palette-empty-state', 'No matching commands or nodes.'));
    }

    activeIdx = 0;
    syncActiveHighlight();
  };

  input.oninput = renderMatches;
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx++;
      syncActiveHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx--;
      syncActiveHighlight();
    } else if (e.key === 'Enter' && resultBtns.length > 0) {
      e.preventDefault();
      resultBtns[activeIdx]?.click();
    }
  };
  list.setAttribute('role', 'listbox');
  renderMatches();

  box.append(list);
  paletteEl.appendChild(box);
  paletteEl.onclick = (e) => {
    if (e.target === paletteEl) {
      host.paletteOpen = false;
      host.syncUi();
    }
  };
  syncFocusTrap(paletteEl, true, {
    initialSelector: '#palette-search-input',
    role: 'dialog',
    ariaLabel: 'Command Palette',
    onEscape: () => {
      host.paletteOpen = false;
      host.syncUi();
    },
  });
  restoreFocus?.();
}
