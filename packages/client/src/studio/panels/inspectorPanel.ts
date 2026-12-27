import {
  listAllNodes,
  type ClassicPinComponent,
  type DocNode,
  type EdgeAxis,
  type PoimMeshComponent,
  type PrimComponent,
} from '@astrolabe/core';
import { getNeighborCellCoords, listStitchCandidatesForNode } from '../app/classicStitcher.ts';
import { el } from '../app/dom.ts';
import { bindTablistArrows } from '../app/focusTrap.ts';
import { closeInputGesture } from './inputGesture.ts';
import { createAccordionSection } from './accordion.ts';
import { buildBatchInspectorSection } from './batchInspector.ts';
import { buildClassic199Section } from './classic199Inspector.ts';
import { keepDrawerScroll } from './drawerScroll.ts';
import { createIconButton } from './icons.ts';
import {
  buildActionLinkSection,
  buildClassicPinSection,
  buildFacePainterSection,
  buildPrimShapeSection,
  buildSelectionActionsSection,
  buildTransformSection,
} from './inspectorSections.ts';
import { buildScenarioSections } from './scenarioInspector.ts';
import { buildPoimMeshSection } from './liquidSculptPanel.ts';
import { buildDfuQrcEditorSection } from './qrcEditorPanel.ts';
import { buildMultiStageNodeSections, buildStageEnvironmentSection } from './stageInspectorSection.ts';
import type { StudioPanelHost } from './types.ts';

const HIERARCHY_PAGE_SIZE = 80;

const HIERARCHY_KIND_GROUPS: ReadonlyArray<{ id: string; label: string; kinds?: ReadonlySet<string> }> = [
  { id: '', label: 'All' },
  { id: 'meshes', label: 'Meshes', kinds: new Set(['mesh', 'prim', 'poim', 'block', 'room', 'rmbBlock', 'flat', 'pin']) },
  { id: 'actors', label: 'Actors', kinds: new Set(['encounter', 'npc', 'loot']) },
  { id: 'triggers', label: 'Triggers', kinds: new Set(['trigger', 'script', 'scenario', 'waypoint', 'spawn', 'exit', 'doorSocket', 'portal']) },
  { id: 'lights', label: 'Lights', kinds: new Set(['light']) },
];

function buildStitcherSection(host: StudioPanelHost, sel: DocNode): HTMLElement {
  const { section: sec, body } = createAccordionSection('stitcher', 'Classic Doorway Stitcher', 'door-open');

  const edgeSel = document.createElement('select');
  edgeSel.id = 'stitch-edge-select';
  (['N', 'E', 'S', 'W'] as EdgeAxis[]).forEach((edge) => {
    const opt = document.createElement('option');
    opt.value = edge;
    opt.textContent = `Edge: ${edge}`;
    if (host.stitchEdge === edge) opt.selected = true;
    edgeSel.appendChild(opt);
  });

  const blockSel = document.createElement('select');
  blockSel.id = 'stitch-block-select';

  const statusLbl = document.createElement('div');
  statusLbl.style.fontSize = '12px';
  statusLbl.style.color = 'var(--dim)';

  const snapBtn = document.createElement('button');
  snapBtn.id = 'snap-chamber-btn';
  snapBtn.className = 'solid';

  const refreshCandidates = () => {
    const neighbor = getNeighborCellCoords(host.store.activeDoc, sel.id, host.stitchEdge);
    const cands = listStitchCandidatesForNode(host.store.activeDoc, host.assets, sel.id, host.stitchEdge);
    blockSel.replaceChildren();
    if (cands.length > 0 && !neighbor.occupied) {
      for (const c of cands.slice(0, 40)) {
        const opt = document.createElement('option');
        opt.value = c.blockName;
        opt.textContent = `${c.blockName} (score ${c.score})`;
        blockSel.appendChild(opt);
      }
      blockSel.hidden = false;
      statusLbl.textContent = `Target grid (${neighbor.x}, ${neighbor.z}) open`;
      snapBtn.textContent = `Stitch Classic Block (${host.stitchEdge})`;
      snapBtn.disabled = false;
    } else if (neighbor.occupied && host.assets.connected) {
      blockSel.hidden = true;
      statusLbl.textContent = `Cell (${neighbor.x}, ${neighbor.z}) already occupied`;
      snapBtn.textContent = 'Adjacent Cell Occupied';
      snapBtn.disabled = true;
    } else {
      blockSel.hidden = true;
      statusLbl.textContent = 'ARENA2 disconnected (fallback chamber)';
      snapBtn.textContent = `Snap New Chamber (${host.stitchEdge})`;
      snapBtn.disabled = false;
    }
  };

  edgeSel.onchange = () => {
    host.stitchEdge = edgeSel.value as EdgeAxis;
    refreshCandidates();
  };
  snapBtn.onclick = () => {
    const preferred = blockSel.hidden ? undefined : blockSel.value || undefined;
    host.stitchClassicBlock(sel, host.stitchEdge, preferred);
  };
  refreshCandidates();
  body.append(edgeSel, blockSel, statusLbl, snapBtn);
  return sec;
}

function renderHierarchyTab(host: StudioPanelHost, body: HTMLElement): void {
  const sec = document.createElement('div');
  sec.className = 'insp-section';
  const all = listAllNodes(host.store.activeDoc);

  const filterBar = el('div', 'tree-filter-bar');
  const filterBtns: HTMLButtonElement[] = [];

  const search = document.createElement('input');
  search.id = 'hierarchy-search';
  search.placeholder = `Search ${all.length} nodes by name or ID...`;
  search.value = host.hierarchySearch;

  const listBox = document.createElement('div');
  listBox.style.display = 'flex';
  listBox.style.flexDirection = 'column';
  listBox.style.gap = '3px';

  const pager = document.createElement('div');
  pager.className = 'hierarchy-pager';

  const fillTree = () => {
    listBox.replaceChildren();
    pager.replaceChildren();
    const q = host.hierarchySearch.trim().toLowerCase();
    const kf = host.hierarchyKindFilter;
    const grp = HIERARCHY_KIND_GROUPS.find((g) => g.id === kf);
    for (const fb of filterBtns) {
      fb.classList.toggle('active', fb.dataset.kindFilter === kf);
    }
    const matched = all.filter((n) => {
      const kindMatch = !kf || (grp?.kinds ? grp.kinds.has(n.kind) : n.kind === kf);
      const textMatch = !q || n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q);
      return kindMatch && textMatch;
    });
    const totalPages = Math.max(1, Math.ceil(matched.length / HIERARCHY_PAGE_SIZE));
    const page = Math.max(0, Math.min(host.hierarchyPage, totalPages - 1));
    host.hierarchyPage = page;
    const start = page * HIERARCHY_PAGE_SIZE;
    const slice = matched.slice(start, start + HIERARCHY_PAGE_SIZE);

    for (const n of slice) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `tree-row${n.id === host.selectedNodeId ? ' selected' : ''}`;
      row.dataset.nodeId = n.id;
      row.style.paddingLeft = `${n.parentId ? 18 : 8}px`;
      const left = el('span', 'tree-row-left');
      left.appendChild(el('span', 'tree-row-name', n.name));
      row.append(left, el('span', 'tree-row-kind', n.kind));
      row.onclick = () => {
        host.session.selectOnly(n.id);
        host.renderer.focusOnNode(n);
        host.inspectorTab = 'props';
        host.syncUi();
        host.renderer.render(host.store.activeDoc, host.compileResult);
      };
      listBox.appendChild(row);
    }

    const summary = el(
      'span',
      undefined,
      matched.length === 0 ? '0 matches' : `${start + 1}-${start + slice.length} of ${matched.length}`,
    );
    summary.style.fontSize = '12px';
    summary.style.color = 'var(--dim)';

    const prevBtn = document.createElement('button');
    prevBtn.id = 'hierarchy-prev-btn';
    prevBtn.className = 'solid';
    prevBtn.textContent = 'Prev';
    prevBtn.disabled = page <= 0;
    prevBtn.onclick = () => {
      host.hierarchyPage = Math.max(0, page - 1);
      fillTree();
    };

    const nextBtn = document.createElement('button');
    nextBtn.id = 'hierarchy-next-btn';
    nextBtn.className = 'solid';
    nextBtn.textContent = 'Next';
    nextBtn.disabled = page >= totalPages - 1;
    nextBtn.onclick = () => {
      host.hierarchyPage = Math.min(totalPages - 1, page + 1);
      fillTree();
    };

    pager.append(summary, prevBtn, nextBtn);
  };

  for (const g of HIERARCHY_KIND_GROUPS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'tree-filter-chip';
    chip.dataset.kindFilter = g.id;
    chip.textContent = g.label;
    chip.onclick = () => {
      host.hierarchyKindFilter = g.id;
      host.hierarchyPage = 0;
      fillTree();
    };
    filterBtns.push(chip);
    filterBar.appendChild(chip);
  }

  search.oninput = () => {
    host.hierarchySearch = search.value;
    host.hierarchyPage = 0;
    fillTree();
  };

  fillTree();
  sec.append(filterBar, search, pager, listBox);
  body.appendChild(sec);
}

const LOCKED_KEEPS = '#batch-inspector-section *, .insp-acc-head, #lock-node-btn, #duplicate-node-btn';

/** Leaves a locked node readable: every control is disabled except the ones that do not change it. */
function disableEditing(root: HTMLElement): void {
  for (const control of root.querySelectorAll<HTMLButtonElement>('button, input, select, textarea')) {
    if (!control.matches(LOCKED_KEEPS)) control.disabled = true;
  }
}

export function renderInspectorPanel(host: StudioPanelHost, inspectorEl: HTMLElement): void {
  closeInputGesture();
  inspectorEl.hidden = !host.inspectorOpen;
  if (!host.inspectorOpen) return;

  const doc = host.store.activeDoc;
  inspectorEl.dataset.focusScope = [doc.id, host.store.currentStageId, host.selectedNodeId ?? '', [...host.selectedNodeIds].join(',')].join('|');
  const restoreScroll = keepDrawerScroll(inspectorEl, `${host.inspectorTab}|${inspectorEl.dataset.focusScope}`);
  inspectorEl.replaceChildren();

  const head = document.createElement('div');
  head.className = 'drawer-head';
  const sel = host.selectedNodeId ? doc.nodes[host.selectedNodeId] : undefined;
  const headLeft = el('div', 'drawer-head-left');
  headLeft.appendChild(el('span', 'drawer-head-title', sel ? sel.name : 'Scene Inspector'));
  const closeBtn = createIconButton('x', {
    title: 'Close Inspector',
    className: 'icon-btn sm',
    iconSize: 14,
  });
  closeBtn.onclick = () => {
    host.inspectorOpen = false;
    host.syncUi();
  };
  head.append(headLeft, closeBtn);

  const tabs = document.createElement('div');
  tabs.className = 'insp-tabs';
  (
    [
      { id: 'props', label: 'Properties' },
      { id: 'tree', label: 'Hierarchy' },
      { id: 'files', label: 'Outputs' },
    ] as const
  ).forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = t.label;
    if (host.inspectorTab === t.id) b.className = 'active';
    b.dataset.inspTab = t.id;
    b.onclick = () => {
      host.inspectorTab = t.id;
      host.syncUi();
    };
    tabs.appendChild(b);
  });
  bindTablistArrows(tabs);

  const body = document.createElement('div');
  body.className = 'drawer-body';

  if (host.inspectorTab === 'props') {
    if (!sel) {
      body.appendChild(buildStageEnvironmentSection(host));
      const empty = document.createElement('div');
      empty.className = 'insp-section insp-note';
      empty.textContent = 'Select a node in the viewport or Hierarchy.';
      body.appendChild(empty);
    } else {
      if (host.selectedNodeIds.size > 1) {
        body.appendChild(buildBatchInspectorSection(host));
      }
      for (const extraSec of buildMultiStageNodeSections(host, sel)) {
        body.appendChild(extraSec);
      }
      body.appendChild(buildTransformSection(host, sel));
      body.appendChild(buildSelectionActionsSection(host, sel));
      const prim = sel.components.find((c) => c.kind === 'prim') as PrimComponent | undefined;
      if (prim) {
        body.appendChild(buildPrimShapeSection(host, sel, prim));
        if (host.renderer.subSelect === 'face') {
          body.appendChild(buildFacePainterSection(host, sel, prim));
        }
      }
      const poim = sel.components.find((c) => c.kind === 'poimMesh') as PoimMeshComponent | undefined;
      if (poim) {
        body.appendChild(buildPoimMeshSection(host, sel, poim));
      }
      for (const sec of buildScenarioSections(host, sel)) {
        body.appendChild(sec);
      }
      const classic199Sec = buildClassic199Section(host, sel);
      if (classic199Sec) {
        body.appendChild(classic199Sec);
      }
      const pin = sel.components.find((c) => c.kind === 'classicPin') as ClassicPinComponent | undefined;
      if (pin) {
        body.appendChild(buildClassicPinSection(host, sel, pin));
      }
      if (sel.kind !== 'block' && sel.kind !== 'room') {
        body.appendChild(buildActionLinkSection(host, sel));
      }
      if (sel.kind === 'block' || sel.kind === 'room' || sel.components.some((c) => c.kind === 'doorSocket')) {
        body.appendChild(buildStitcherSection(host, sel));
      }
      if (sel.locked) disableEditing(body);
      body.appendChild(buildStageEnvironmentSection(host));
    }
  } else if (host.inspectorTab === 'tree') {
    renderHierarchyTab(host, body);
  } else {
    const files = host.compileResult?.files ?? [];
    const runtimeReq = host.compileResult?.summary.runtimeRequiredCount ?? 0;
    const { section: sec, body: secBody } = createAccordionSection(
      'target-output',
      `${host.target.toUpperCase()} Compiled Artifacts`,
      'file-code',
      { badge: String(files.length) },
    );
    if (runtimeReq > 0) {
      const reqInfo = el(
        'div',
        'lens-diff',
        runtimeReq === 1
          ? '1 component requires Astrolabe runtime manifest support.'
          : `${runtimeReq} components require Astrolabe runtime manifest support.`,
      );
      secBody.appendChild(reqInfo);
    }
    for (const f of files) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'artifact-row-btn';
      item.dataset.artifactPath = f.path;
      const pathEl = el('span', 'artifact-row-path', f.path);
      pathEl.title = f.path;
      const sizeEl = el('span', 'artifact-row-size', `${f.bytes.byteLength} B`);
      item.append(pathEl, sizeEl);
      item.onclick = () => host.openArtifactPreview(f.path);
      secBody.appendChild(item);
    }
    body.appendChild(sec);
    body.appendChild(buildDfuQrcEditorSection(host));
  }

  inspectorEl.append(head, tabs, body);
  restoreScroll(body);
}
