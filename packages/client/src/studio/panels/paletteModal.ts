import { canonicalJson, listAllNodes } from '@astrolabe/core';
import { captureFocus } from '../app/focusKeeper.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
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
  const input = document.createElement('input');
  input.id = 'palette-search-input';
  input.placeholder = 'Jump to node or run command (type and click)...';
  input.value = query;
  box.appendChild(input);

  const list = document.createElement('div');
  list.className = 'palette-results';
  list.style.display = 'flex';
  list.style.flexDirection = 'column';
  list.style.gap = '4px';

  const quickCommands: Array<{ id: string; label: string; run: () => void }> = [
    {
      id: 'cmd-light-torch',
      label: 'Command: Lighting -> Torchlight Preview',
      run: () => {
        host.session.setReadability({ lightingMode: 'torchlight' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-light-fullbright',
      label: 'Command: Lighting -> Fullbright Inspection',
      run: () => {
        host.session.setReadability({ lightingMode: 'fullbright' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-light-lit',
      label: 'Command: Lighting -> Lit Classic',
      run: () => {
        host.session.setReadability({ lightingMode: 'lit' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-markers-silhouettes',
      label: 'Command: Markers -> Silhouettes (Default)',
      run: () => {
        host.session.setReadability({ markerStyle: 'silhouettes' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-markers-frameless',
      label: 'Command: Markers -> Frameless Icons',
      run: () => {
        host.session.setReadability({ markerStyle: 'frameless' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-heraldic',
      label: 'Command: Palette -> Earthy Heraldic (Default)',
      run: () => {
        host.session.setReadability({ markerPalette: 'heraldic' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-core4',
      label: 'Command: Palette -> Core 4 (Direction 1)',
      run: () => {
        host.session.setReadability({ markerPalette: 'core4' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-vivid',
      label: 'Command: Palette -> Vivid Game-Engine',
      run: () => {
        host.session.setReadability({ markerPalette: 'vivid' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-palette-colorblind',
      label: 'Command: Palette -> Colorblind-Safe (Okabe-Ito)',
      run: () => {
        host.session.setReadability({ markerPalette: 'colorblind' });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-a11y-high-contrast',
      label: 'Command: Accessibility -> Toggle High Contrast',
      run: () => {
        host.session.setReadability({ highContrast: !host.session.readability.highContrast });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-a11y-reduced-motion',
      label: 'Command: Accessibility -> Toggle Reduced Motion',
      run: () => {
        host.session.setReadability({ reducedMotion: !host.session.readability.reducedMotion });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-a11y-axis-labels',
      label: 'Command: Accessibility -> Toggle Always Show Axis Labels',
      run: () => {
        host.session.setReadability({ alwaysShowAxisLabels: !host.session.readability.alwaysShowAxisLabels });
        host.renderer.render(host.store.activeDoc, host.compileResult);
      },
    },
    {
      id: 'cmd-audit',
      label: 'Command: Run Playability Audit',
      run: () => {
        host.agentPanelOpen = true;
        host.runInlineAudit();
      },
    },
    {
      id: 'cmd-start-screen',
      label: 'Command: Open Start Screen',
      run: () => {
        host.startModalOpen = true;
        host.aboutModalOpen = false;
      },
    },
    {
      id: 'cmd-about',
      label: 'Command: About and Licenses',
      run: () => {
        host.aboutModalOpen = true;
        host.startModalOpen = false;
      },
    },
    {
      id: 'cmd-cycle-marker',
      label: 'Command: Cycle Overlapping Marker (])',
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

    activeIdx = 0;
    syncActiveHighlight();

    const canonInfo = document.createElement('div');
    canonInfo.style.fontSize = '12px';
    canonInfo.style.color = 'var(--dim)';
    canonInfo.textContent = `Canonical size: ${canonicalJson(host.store.activeDoc).length} B`;
    list.appendChild(canonInfo);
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

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'solid';
  closeBtn.textContent = 'Close Palette';
  closeBtn.onclick = () => {
    host.paletteOpen = false;
    host.syncUi();
  };
  box.append(list, closeBtn);
  paletteEl.appendChild(box);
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
