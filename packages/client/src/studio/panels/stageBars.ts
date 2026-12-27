import { el } from '../app/dom.ts';
import { nextSnapStep, snapStepLabel } from '../render/worldGrid.ts';
import type { SubSelectMode, ToolMode } from '../viewport/types.ts';
import { createIcon, createIconButton } from './icons.ts';
import { setTexTablePopoverOpen } from './texTablePopoverState.ts';
import type { StudioPanelHost } from './types.ts';

let lensExpandedOverride: boolean | null = null;
let viewportDrawerOpen = false;

export function isViewportDrawerOpen(): boolean {
  return viewportDrawerOpen;
}

export function setViewportDrawerOpen(open: boolean): void {
  viewportDrawerOpen = open;
}

export function resetLensExpanded(): void {
  lensExpandedOverride = null;
}

export function renderLensCard(host: StudioPanelHost, lensEl: HTMLElement): void {
  const res = host.compileResult;
  if (host.libraryOpen || host.renderer.walkMode || !res) {
    lensEl.hidden = true;
    return;
  }
  lensEl.hidden = false;
  lensEl.replaceChildren();
  const warnDiags = res.diagnostics.filter((d) => d.severity === 'warn' || d.severity === 'error');
  const hasAttention = warnDiags.length > 0 || res.summary.adaptedCount > 0;
  const expanded = lensExpandedOverride === true;

  lensEl.classList.toggle('has-warning', warnDiags.length > 0);
  lensEl.classList.toggle('is-collapsed', !expanded);

  if (!expanded) {
    const pillBtn = document.createElement('button');
    pillBtn.type = 'button';
    pillBtn.className = 'lens-pill-btn';
    pillBtn.title = 'Expand target compile status and output actions';
    if (warnDiags.length > 0) {
      const warnSq = el('span', 'lens-warn-sq');
      warnSq.setAttribute('aria-hidden', 'true');
      pillBtn.appendChild(warnSq);
    }
    const isBlank =
      res.summary.nativeCount === 0 && res.summary.adaptedCount === 0 && res.summary.unsupportedCount === 0;
    const statusText = isBlank
      ? res.label
      : hasAttention
        ? `${res.label} · ${res.summary.adaptedCount} adapted`
        : `${res.label} · ${res.summary.nativeCount} native · ${res.summary.unsupportedCount} drops`;
    pillBtn.append(
      el('span', 'lens-pill-title', statusText),
      createIcon('chevron-down', 13, 'lens-pill-chev'),
    );
    pillBtn.onclick = () => {
      lensExpandedOverride = true;
      host.syncUi();
    };
    lensEl.appendChild(pillBtn);
    return;
  }

  const head = el('div', 'lens-head');
  const titleWrap = el('div', 'drawer-head-left');
  titleWrap.append(
    el('span', 'lens-title', res.label),
    el('span', 'lens-meta-inline', `· ${res.summary.adaptedCount} adapted`),
  );
  const collapseBtn = createIconButton('chevron-down', {
    title: 'Collapse lens card to compact pill',
    className: 'icon-btn sm lens-collapse-btn',
    iconSize: 13,
  });
  collapseBtn.onclick = () => {
    lensExpandedOverride = false;
    host.syncUi();
  };
  head.append(titleWrap, collapseBtn);
  lensEl.appendChild(head);

  const totalCount = Math.max(1, res.summary.nativeCount + res.summary.adaptedCount + res.summary.unsupportedCount);
  const progress = el('div', 'lens-progress');
  const progressFill = el('div', 'lens-progress-fill');
  progressFill.style.width = `${Math.max(20, Math.round((res.summary.nativeCount / totalCount) * 100))}%`;
  progress.appendChild(progressFill);
  lensEl.appendChild(progress);

  const trigEntry = res.ledger.find((e) => e.componentKind === 'trigger');
  const diffBox = el('div', 'lens-diff');
  if (trigEntry && trigEntry.areaFromM2 !== undefined && trigEntry.areaToM2 !== undefined) {
    const warnHead = el('div', 'lens-warn-head');
    const warnSq = el('span', 'lens-warn-sq');
    warnSq.setAttribute('aria-hidden', 'true');
    warnHead.append(warnSq, document.createTextNode('Trigger grid snap'));
    const readout = el(
      'div',
      'lens-mono-readout',
      `${trigEntry.areaFromM2.toFixed(2)} → ${trigEntry.areaToM2.toFixed(2)} m² (authored vs ${res.target.toUpperCase()} classic grid).`,
    );
    diffBox.append(warnHead, readout);
  } else {
    diffBox.textContent = `${res.files.length} target artifacts ready (${res.summary.scoreLabel}).`;
  }
  lensEl.appendChild(diffBox);
  if (warnDiags.length > 0) lensEl.appendChild(el('div', 'lens-diff', warnDiags[0]!.message));

  const actions = el('div', 'lens-actions');
  const seenLabels = new Set<string>();
  for (const d of warnDiags) {
    if (!d.remediation || seenLabels.has(d.remediation.label)) continue;
    seenLabels.add(d.remediation.label);
    const fixBtn = document.createElement('button');
    fixBtn.type = 'button';
    fixBtn.className = 'solid';
    fixBtn.textContent = d.remediation.label;
    fixBtn.onclick = () => {
      const nextDoc = d.remediation!.apply(host.store.activeDoc);
      host.store.transact(d.remediation!.label, (draft) => {
        draft.nodes = nextDoc.nodes;
        draft.rootOrder = nextDoc.rootOrder;
        draft.children = nextDoc.children;
      });
      host.showToast(`Applied: ${d.remediation!.label}`);
    };
    actions.appendChild(fixBtn);
  }
  const inspectFilesBtn = document.createElement('button');
  inspectFilesBtn.type = 'button';
  inspectFilesBtn.className = 'lens-outputs-link';
  inspectFilesBtn.textContent = 'View Outputs';
  inspectFilesBtn.onclick = () => {
    host.inspectorOpen = true;
    host.inspectorTab = 'files';
    host.syncUi();
  };
  actions.appendChild(inspectFilesBtn);
  lensEl.appendChild(actions);
}

export function renderBreadcrumbBar(host: StudioPanelHost, breadcrumbEl: HTMLElement): void {
  if (!host.selectedNodeId || host.renderer.walkMode) {
    breadcrumbEl.hidden = true;
    return;
  }
  const node = host.store.activeDoc.nodes[host.selectedNodeId];
  if (!node) {
    breadcrumbEl.hidden = true;
    return;
  }
  breadcrumbEl.hidden = false;
  breadcrumbEl.replaceChildren();
  breadcrumbEl.appendChild(el('span', 'crumb-label', node.name));
  (
    [
      { id: 'whole', label: 'Whole Object' },
      { id: 'linked', label: 'Edit Linked' },
      { id: 'face', label: 'Select Face' },
    ] as ReadonlyArray<{ id: SubSelectMode; label: string }>
  ).forEach((m) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = m.label;
    if (host.renderer.subSelect === m.id) b.classList.add('teal-on');
    b.onclick = () => {
      host.renderer.subSelect = m.id;
      host.syncUi();
      host.renderer.render(host.store.activeDoc, host.compileResult);
    };
    breadcrumbEl.appendChild(b);
  });
}

export function renderBottomDock(host: StudioPanelHost, dockEl: HTMLElement): void {
  if (host.renderer.walkMode) {
    dockEl.hidden = true;
    return;
  }
  dockEl.hidden = false;
  dockEl.replaceChildren();

  const makeDockBtn = (
    label: string,
    opts: { id?: string; title?: string; className?: string } = {},
  ): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (opts.id) b.id = opts.id;
    if (opts.title) b.title = opts.title;
    if (opts.className) b.className = opts.className;
    return b;
  };

  const libBtn = makeDockBtn('Library', {
    id: 'dock-library-btn',
    title: 'Library (L)',
    className: host.libraryOpen ? 'on' : undefined,
  });
  libBtn.onclick = () => {
    host.libraryOpen = !host.libraryOpen;
    host.syncUi();
  };
  dockEl.appendChild(libBtn);

  const easyBtn = makeDockBtn('Easy Build', {
    id: 'dock-easy-build-btn',
    title: 'Easy Build (B)',
    className: host.easyBuild.enabled ? 'on' : undefined,
  });
  easyBtn.onclick = () => host.easyBuild.toggle();
  dockEl.appendChild(easyBtn);

  dockEl.appendChild(el('div', 'dock-divider'));

  (
    [
      { id: 'select', label: 'Select' },
      { id: 'move', label: 'Move' },
      { id: 'rotate', label: 'Rotate' },
      { id: 'scale', label: 'Scale' },
      { id: 'walk', label: 'Walk' },
    ] as Array<{ id: ToolMode; label: string }>
  ).forEach((t) => {
    const active = (t.id === 'walk' && host.renderer.walkMode) || (!host.renderer.walkMode && host.renderer.tool === t.id);
    const b = makeDockBtn(t.label, {
      className: active ? (t.id === 'walk' ? 'teal-on' : 'on') : undefined,
    });
    b.dataset.tool = t.id;
    b.onclick = () => host.setTool(t.id);
    dockEl.appendChild(b);
  });

  const snapBtn = makeDockBtn(snapStepLabel(host.renderer.snapStepM), {
    id: 'dock-snap-cycle',
    title: 'Cycle transform snap step (0.2m, 0.8m, 1.6m, 3.2m, Off)',
    className: host.renderer.snapStepM > 0 ? 'teal-on' : undefined,
  });
  snapBtn.onclick = () => {
    host.renderer.snapStepM = nextSnapStep(host.renderer.snapStepM);
    host.syncUi();
  };
  dockEl.appendChild(snapBtn);

  const r = host.session.readability;
  const anyViewportCustom = r.sliceEnabled || r.cutaway || r.soloBlock || r.showBorders || r.lightingMode !== 'lit';
  const vpClasses = [
    viewportDrawerOpen ? 'teal-on' : '',
    anyViewportCustom && !viewportDrawerOpen ? 'has-custom' : '',
  ].filter(Boolean).join(' ');
  const vpBtn = makeDockBtn('View', {
    id: 'dock-viewport-btn',
    title: 'Toggle viewport visibility, slice, surroundings, and lighting drawer',
    className: vpClasses || undefined,
  });
  vpBtn.onclick = () => {
    viewportDrawerOpen = !viewportDrawerOpen;
    if (!viewportDrawerOpen) {
      host.overlayPopoverOpen = false;
      setTexTablePopoverOpen(false);
    }
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };
  dockEl.appendChild(vpBtn);

  dockEl.appendChild(el('div', 'dock-divider'));

  const inspBtn = makeDockBtn('Inspector', {
    id: 'dock-inspector-btn',
    className: host.inspectorOpen ? 'on' : undefined,
  });
  inspBtn.onclick = () => {
    host.inspectorOpen = !host.inspectorOpen;
    if (host.inspectorOpen && window.innerWidth < 1024) host.agentPanelOpen = false;
    host.syncUi();
  };
  dockEl.appendChild(inspBtn);

  const flowBtn = makeDockBtn('Flow', {
    id: 'flow-graph-btn',
    title: 'Toggle Scenario & Action Flow Graph (Shift+G)',
    className: host.flowGraphOpen ? 'teal-on' : undefined,
  });
  flowBtn.onclick = () => {
    if (host.toggleFlowGraph) {
      host.toggleFlowGraph();
    } else {
      host.flowGraphOpen = !host.flowGraphOpen;
      host.syncUi();
    }
  };
  dockEl.appendChild(flowBtn);
}
