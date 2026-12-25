import { listAllNodes, type AstrolabeDocument, type DocNode } from '@astrolabe/core';
import {
  buildFlowGraph,
  grantedKeysInOtherStages,
  wireFlowConnection,
  type FlowGraphEdge,
  type FlowGraphNode,
  type FlowNodeKind,
  type WireConnectionKind,
} from '@astrolabe/simulation';
import { el } from '../app/dom.ts';
import { captureFocus } from '../app/focusKeeper.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import {
  CARD_RADIUS,
  computeLayoutPositions,
  createRoutingLanes,
  DETAIL_MAX_CHARS,
  EDGE_LABEL_MAX_CHARS,
  LABEL_PILL_H,
  labelPillWidth,
  NODE_H,
  NODE_W,
  placeEdgeLabel,
  r1,
  routeEdgePath,
  TITLE_MAX_CHARS,
  truncateText,
  type LabelBox,
  type NodeRect,
} from './flowGraphRouter.ts';
import { createIconButton } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PAD_X = 28;
const PAD_Y = 24;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const ZOOM_STEP = 0.25;

export type FlowCategoryFilter = 'all' | 'triggers' | 'scripts' | 'actors' | 'portals';

const FILTER_OPTIONS: ReadonlyArray<{ id: FlowCategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'triggers', label: 'Triggers' },
  { id: 'scripts', label: 'Scripts' },
  { id: 'actors', label: 'Actors' },
  { id: 'portals', label: 'Portals' },
];

const WIRE_KIND_OPTIONS: ReadonlyArray<{ value: WireConnectionKind; label: string }> = [
  { value: 'actionLink', label: 'Action Link' },
  { value: 'trigger', label: 'Trigger Target' },
  { value: 'scriptSource', label: 'Script Source' },
  { value: 'scriptAction', label: 'Script Action' },
  { value: 'patrol', label: 'Encounter Patrol' },
  { value: 'npcRoute', label: 'NPC Route' },
  { value: 'beatTarget', label: 'Beat Target' },
];

const NODE_COLORS: Record<FlowNodeKind, { fill: string; stroke: string; badge: string }> = {
  trigger: { fill: '#25211C', stroke: '#B5894A', badge: 'TRIG' },
  actionLink: { fill: '#26201B', stroke: '#B5654A', badge: 'ACT' },
  scriptRule: { fill: '#1D2220', stroke: '#6E9C86', badge: 'SCR' },
  scenarioBeat: { fill: '#22201E', stroke: '#8E867A', badge: 'BEAT' },
  encounter: { fill: '#281E1B', stroke: '#B5654A', badge: 'ENC' },
  loot: { fill: '#25221B', stroke: '#B89B62', badge: 'LOOT' },
  npc: { fill: '#1C2420', stroke: '#6E9C86', badge: 'NPC' },
  waypointPath: { fill: '#1D2321', stroke: '#7A9E8E', badge: 'PATH' },
  portalLink: { fill: '#1C2322', stroke: '#6E9C86', badge: 'PORT' },
  sound: { fill: '#23201E', stroke: '#9C8A78', badge: 'SFX' },
  target: { fill: '#211F1C', stroke: '#8E867A', badge: 'TGT' },
};

let activeFilter: FlowCategoryFilter = 'all';
let pendingWireSourceId: string | null = null;
/** The project and stage the pending wire started in; node ids repeat across them. */
let pendingWireScope = '';
const SCROLLERS = ['.flow-canvas-wrap', '.flow-diag-list'] as const;
let lastSourceSelection = '';
let lastTargetSelection = '';
let lastWireKind: WireConnectionKind = 'actionLink';
let graphZoom = 1;
let fitMode = true;

/** Resets transient modal filter, zoom, and port-wiring state (used by tests). */
export function resetFlowGraphModalState(): void {
  activeFilter = 'all';
  pendingWireSourceId = null;
  pendingWireScope = '';
  lastSourceSelection = '';
  lastTargetSelection = '';
  lastWireKind = 'actionLink';
  graphZoom = 1;
  fitMode = true;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function matchesCategory(kind: FlowNodeKind, filter: FlowCategoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'triggers') return kind === 'trigger' || kind === 'actionLink';
  if (filter === 'scripts') return kind === 'scriptRule' || kind === 'scenarioBeat' || kind === 'loot' || kind === 'sound';
  if (filter === 'actors') return kind === 'encounter' || kind === 'npc' || kind === 'waypointPath';
  if (filter === 'portals') return kind === 'portalLink' || kind === 'target';
  return true;
}

function inferWireKind(source: FlowGraphNode | undefined, target: FlowGraphNode | undefined): WireConnectionKind {
  if (source?.kind === 'scriptRule') return 'scriptAction';
  if (target?.kind === 'scriptRule') return 'scriptSource';
  if (source?.kind === 'encounter' && target?.kind === 'waypointPath') return 'patrol';
  if (source?.kind === 'npc' && target?.kind === 'waypointPath') return 'npcRoute';
  if (source?.kind === 'scenarioBeat') return 'beatTarget';
  if (source?.kind === 'trigger') return 'trigger';
  return 'actionLink';
}

function wireScope(host: StudioPanelHost): string {
  return `${host.store.activeDoc.id}:${host.store.currentStageId}`;
}

function selectAndFocusNode(host: StudioPanelHost, nodeId: string, modalEl: HTMLElement): void {
  const docNode: DocNode | undefined = host.store.activeDoc.nodes[nodeId];
  host.selectNodes([nodeId]);
  if (docNode) {
    host.renderer.focusOnNode(docNode);
    host.renderer.render(host.store.activeDoc, host.compileResult);
  }
  renderFlowGraphModal(host, modalEl);
}

function performWire(
  host: StudioPanelHost,
  sourceNodeId: string,
  targetNodeId: string,
  wireKind: WireConnectionKind,
  modalEl: HTMLElement,
): void {
  if (!sourceNodeId || !targetNodeId) {
    host.showToast('Choose both source and target nodes to connect.', 'warn');
    return;
  }
  const res = wireFlowConnection(host.store, {
    sourceNodeId,
    targetNodeId,
    wireKind,
    origin: 'human',
  });
  if (!res.ok) {
    host.showToast(res.error ?? 'Could not wire connection.', 'error');
    return;
  }
  pendingWireSourceId = null;
  host.renderer.invalidateScene();
  host.showToast(`Wired ${wireKind}: ${sourceNodeId} -> ${targetNodeId}`);
  host.syncUi();
  renderFlowGraphModal(host, modalEl);
}

function resolveModalElement(modalEl?: HTMLElement | null, createIfMissing = false): HTMLElement | null {
  if (modalEl) return modalEl;
  const existing = document.getElementById('flow-graph-modal');
  if (existing) return existing;
  if (!createIfMissing) return null;
  const created = document.createElement('div');
  created.id = 'flow-graph-modal';
  created.hidden = true;
  const parent = document.getElementById('stage-wrap') ?? document.body;
  parent.appendChild(created);
  return created;
}

function applySvgZoom(modalEl: HTMLElement): void {
  const svg = modalEl.querySelector('#flow-graph-svg') as SVGSVGElement | null;
  if (svg) {
    const vbW = Number(svg.dataset.vbWidth || 760);
    const vbH = Number(svg.dataset.vbHeight || 420);
    svg.dataset.zoom = String(graphZoom);
    svg.dataset.fit = fitMode ? 'true' : 'false';
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    if (fitMode) {
      svg.style.width = '100%';
      svg.style.height = '100%';
      svg.style.minWidth = '0';
      svg.style.minHeight = '0';
    } else {
      const scaledW = Math.round(vbW * graphZoom);
      const scaledH = Math.round(vbH * graphZoom);
      svg.style.width = `${scaledW}px`;
      svg.style.height = `${scaledH}px`;
      svg.style.minWidth = `${scaledW}px`;
      svg.style.minHeight = `${scaledH}px`;
    }
  }
  const resetBtn = modalEl.querySelector('#flow-zoom-reset') as HTMLButtonElement | null;
  if (resetBtn) {
    resetBtn.textContent = `${Math.round(graphZoom * 100)}%`;
  }
  const fitBtn = modalEl.querySelector('#flow-zoom-fit') as HTMLButtonElement | null;
  if (fitBtn) {
    fitBtn.classList.toggle('active', fitMode);
  }
}

function buildSvgCanvas(
  host: StudioPanelHost,
  visibleNodes: readonly FlowGraphNode[],
  visibleEdges: readonly FlowGraphEdge[],
  diagNodeIds: ReadonlySet<string>,
  modalEl: HTMLElement,
  allNodes: readonly FlowGraphNode[],
): SVGSVGElement {
  const posMap = computeLayoutPositions(visibleNodes);
  const allRects: NodeRect[] = visibleNodes.map((n) => {
    const p = posMap.get(n.id)!;
    return { id: n.id, x: p.x, y: p.y, w: NODE_W, h: NODE_H };
  });

  let minX = 0;
  let minY = 0;
  let maxX = 680;
  let maxY = 340;
  if (allRects.length > 0) {
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
    for (const r of allRects) {
      minX = Math.min(minX, r.x - 8);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w + 8);
      maxY = Math.max(maxY, r.y + r.h);
    }
  }

  const includePoint = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  const includeRect = (x: number, y: number, w: number, h: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };

  const svg = svgEl('svg', {
    id: 'flow-graph-svg',
    role: 'group',
    'aria-label': 'Scenario and action flow graph',
  });
  svg.classList.add('flow-graph-svg');

  const defs = svgEl('defs');
  const dotPattern = svgEl('pattern', {
    id: 'flow-dot-grid',
    width: 24,
    height: 24,
    patternUnits: 'userSpaceOnUse',
  });
  dotPattern.appendChild(svgEl('circle', { cx: 12, cy: 12, r: 1, fill: '#2B2823' }));
  defs.appendChild(dotPattern);

  const makeMarker = (id: string, color: string) => {
    const marker = svgEl('marker', {
      id,
      viewBox: '0 0 10 10',
      refX: 8,
      refY: 5,
      markerWidth: 7,
      markerHeight: 7,
      orient: 'auto-start-reverse',
    });
    marker.appendChild(svgEl('path', { d: 'M 0 1.5 L 8.5 5 L 0 8.5 z', fill: color }));
    return marker;
  };
  defs.append(
    makeMarker('flow-arrow-normal', '#6E9C86'),
    makeMarker('flow-arrow-broken', '#C26B63'),
    makeMarker('flow-arrow-amber', '#B5654A'),
  );

  const glow = svgEl('filter', { id: 'flow-node-glow', x: '-30%', y: '-30%', width: '160%', height: '160%' });
  const blur = svgEl('feGaussianBlur', { stdDeviation: 4, result: 'blur' });
  const merge = svgEl('feMerge');
  merge.append(svgEl('feMergeNode', { in: 'blur' }), svgEl('feMergeNode', { in: 'SourceGraphic' }));
  glow.append(blur, merge);
  defs.appendChild(glow);
  svg.appendChild(defs);

  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const edgeLayer = svgEl('g', { class: 'flow-edges-layer' });
  const lanes = createRoutingLanes();
  const placedLabels: LabelBox[] = [];

  for (const edge of visibleEdges) {
    const srcPos = posMap.get(edge.sourceId);
    if (!srcPos) continue;
    const tgtPos = posMap.get(edge.targetId);
    const isBroken = Boolean(edge.broken) || !tgtPos;
    const stroke = isBroken ? '#C26B63' : edge.kind === 'keyFlow' || edge.kind === 'actionLink' ? '#B5654A' : '#6E9C86';
    const markerUrl = isBroken ? 'url(#flow-arrow-broken)' : stroke === '#B5654A' ? 'url(#flow-arrow-amber)' : 'url(#flow-arrow-normal)';

    const routed = routeEdgePath(edge, srcPos, tgtPos, allRects, lanes);
    for (const [px, py] of routed.points) {
      includePoint(px, py);
    }

    const isDelayed = typeof edge.delaySec === 'number' && edge.delaySec > 0;
    const gAttrs: Record<string, string | number> = {
      class: isBroken ? 'flow-edge is-broken' : isDelayed ? 'flow-edge is-delayed' : 'flow-edge',
      'data-edge-id': edge.id,
      'data-edge-kind': edge.kind,
      'data-route-kind': routed.routeKind,
    };
    if (isDelayed) gAttrs['data-delay-sec'] = String(edge.delaySec);
    const g = svgEl('g', gAttrs);
    const pathAttrs: Record<string, string | number> = {
      d: routed.d,
      fill: 'none',
      stroke,
      'stroke-width': isBroken ? 1.8 : 1.7,
      'marker-end': markerUrl,
    };
    if (isBroken) pathAttrs['stroke-dasharray'] = '5 4';
    g.appendChild(svgEl('path', pathAttrs));

    const labelText = edge.label || edge.kind;
    if (labelText) {
      const displayLabel = truncateText(labelText, EDGE_LABEL_MAX_CHARS);
      const pillW = labelPillWidth(displayLabel);
      const pillH = LABEL_PILL_H;
      const spot = placeEdgeLabel(routed, pillW, allRects, placedLabels, pillH);
      const pillX = r1(spot.x - pillW / 2);
      const pillY = r1(spot.y - pillH / 2);
      includeRect(pillX, pillY, pillW, pillH);

      g.appendChild(svgEl('rect', {
        x: pillX,
        y: pillY,
        width: pillW,
        height: pillH,
        rx: CARD_RADIUS,
        ry: CARD_RADIUS,
        fill: isBroken ? '#2B1D19' : isDelayed ? '#2A2316' : '#1A1816',
        stroke: isBroken ? '#B5654A' : isDelayed ? '#D4A45B' : '#34302A',
        'stroke-width': 0.9,
        class: 'flow-edge-label-bg',
      }));

      const txt = svgEl('text', {
        x: r1(spot.x),
        y: r1(spot.y + 3.4),
        'text-anchor': 'middle',
        fill: isBroken ? '#E8B8B3' : isDelayed ? '#F3D8A8' : '#E6E0D4',
        'font-size': 10,
        class: 'flow-edge-label',
      });
      txt.textContent = displayLabel;
      g.appendChild(txt);
    }
    edgeLayer.appendChild(g);
  }

  const vbX = Math.floor(minX - PAD_X);
  const vbY = Math.floor(minY - PAD_Y);
  const vbW = Math.max(760, Math.ceil(maxX - minX + PAD_X * 2));
  const vbH = Math.max(420, Math.ceil(maxY - minY + PAD_Y * 2));
  svg.setAttribute('viewBox', `${vbX} ${vbY} ${vbW} ${vbH}`);
  svg.dataset.vbWidth = String(vbW);
  svg.dataset.vbHeight = String(vbH);

  svg.appendChild(svgEl('rect', {
    x: vbX,
    y: vbY,
    width: vbW,
    height: vbH,
    fill: 'url(#flow-dot-grid)',
    class: 'flow-grid-bg',
  }));
  svg.appendChild(edgeLayer);

  const nodeLayer = svgEl('g', { class: 'flow-nodes-layer' });
  for (const node of visibleNodes) {
    const pos = posMap.get(node.id)!;
    const palette = NODE_COLORS[node.kind] ?? NODE_COLORS.target;
    const isSelected = host.selectedNodeId === node.id;
    const isArmed = pendingWireSourceId === node.id;
    const hasWarn = Boolean(node.hasWarning) || diagNodeIds.has(node.id);

    const g = svgEl('g', {
      class: `flow-node${isSelected ? ' is-selected' : ''}${hasWarn ? ' has-warning' : ''}${isArmed ? ' is-wire-source' : ''}`,
      'data-node-id': node.id,
      'data-node-kind': node.kind,
      transform: `translate(${pos.x}, ${pos.y})`,
      tabindex: 0,
      role: 'button',
      'aria-label': `Flow node ${node.label}`,
    });

    const rectAttrs: Record<string, string | number> = {
      width: NODE_W,
      height: NODE_H,
      rx: CARD_RADIUS,
      ry: CARD_RADIUS,
      fill: palette.fill,
      stroke: isSelected ? '#E6E0D4' : isArmed ? '#6E9C86' : palette.stroke,
      'stroke-width': isSelected || isArmed ? 2.2 : 1.4,
      class: 'flow-node-box',
    };
    if (isSelected) rectAttrs.filter = 'url(#flow-node-glow)';
    g.appendChild(svgEl('rect', rectAttrs));

    const badgeText = svgEl('text', {
      x: 12,
      y: 15,
      'text-anchor': 'start',
      fill: palette.stroke,
      'font-size': 9,
      'font-weight': 700,
      'letter-spacing': '0.5px',
      class: 'flow-node-badge',
    });
    badgeText.textContent = palette.badge;
    g.appendChild(badgeText);

    const titleText = svgEl('text', {
      x: 12,
      y: 32,
      fill: '#E6E0D4',
      'font-size': 12,
      'font-weight': 600,
      class: 'flow-node-title',
    });
    titleText.textContent = truncateText(node.label, TITLE_MAX_CHARS);
    g.appendChild(titleText);

    if (node.detail) {
      const subText = svgEl('text', {
        x: 12,
        y: 45,
        fill: '#8E867A',
        'font-size': 9.8,
        class: 'flow-node-detail',
      });
      subText.textContent = truncateText(node.detail, DETAIL_MAX_CHARS);
      g.appendChild(subText);
    }

    if (hasWarn) {
      g.appendChild(svgEl('circle', {
        cx: NODE_W - 11,
        cy: 13.5,
        r: 4.5,
        fill: '#C26B63',
        stroke: '#151311',
        'stroke-width': 1.2,
        class: 'flow-warn-dot',
      }));
    }

    const inPort = svgEl('circle', {
      cx: 0,
      cy: NODE_H / 2,
      r: 5.5,
      fill: pendingWireSourceId && pendingWireSourceId !== node.id ? '#6E9C86' : '#151311',
      stroke: palette.stroke,
      'stroke-width': 1.6,
      class: 'flow-port flow-port-in',
      'data-port': 'in',
      'data-node-id': node.id,
    });
    inPort.addEventListener('click', (e) => {
      e.stopPropagation();
      if (pendingWireSourceId && pendingWireSourceId !== node.id) {
        const srcNode = nodeById.get(pendingWireSourceId);
        const kind = inferWireKind(srcNode, node);
        performWire(host, pendingWireSourceId, node.id, kind, modalEl);
      }
    });

    const outPort = svgEl('circle', {
      cx: NODE_W,
      cy: NODE_H / 2,
      r: 5.5,
      fill: isArmed ? '#6E9C86' : '#151311',
      stroke: isArmed ? '#90BCA7' : palette.stroke,
      'stroke-width': 1.6,
      class: isArmed ? 'flow-port flow-port-out is-armed' : 'flow-port flow-port-out',
      'data-port': 'out',
      'data-node-id': node.id,
    });
    outPort.addEventListener('click', (e) => {
      e.stopPropagation();
      pendingWireSourceId = pendingWireSourceId === node.id ? null : node.id;
      pendingWireScope = wireScope(host);
      renderFlowGraphModal(host, modalEl);
    });

    g.addEventListener('click', () => selectAndFocusNode(host, node.id, modalEl));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectAndFocusNode(host, node.id, modalEl);
      }
    });

    g.append(inPort, outPort);
    nodeLayer.appendChild(g);
  }
  svg.appendChild(nodeLayer);
  return svg;
}

function buildQuickWireBar(
  host: StudioPanelHost,
  doc: AstrolabeDocument,
  graphNodes: readonly FlowGraphNode[],
  modalEl: HTMLElement,
): HTMLElement {
  const bar = el('div', 'flow-wire-bar');
  bar.appendChild(el('span', 'flow-wire-title', 'Quick Wire'));

  const allNodes = listAllNodes(doc);
  const flowIdSet = new Set(graphNodes.map((n) => n.id));
  const orderedNodes = [
    ...allNodes.filter((n) => flowIdSet.has(n.id)),
    ...allNodes.filter((n) => !flowIdSet.has(n.id)),
  ];

  const srcSel = document.createElement('select');
  srcSel.id = 'flow-wire-source';
  srcSel.setAttribute('aria-label', 'Wire source node');

  const tgtSel = document.createElement('select');
  tgtSel.id = 'flow-wire-target';
  tgtSel.setAttribute('aria-label', 'Wire target node');

  for (const n of orderedNodes) {
    const label = `${n.name} (${n.kind})`;
    const optS = document.createElement('option');
    optS.value = n.id;
    optS.textContent = label;
    srcSel.appendChild(optS);

    const optT = document.createElement('option');
    optT.value = n.id;
    optT.textContent = label;
    tgtSel.appendChild(optT);
  }

  if (lastSourceSelection && orderedNodes.some((n) => n.id === lastSourceSelection)) {
    srcSel.value = lastSourceSelection;
  } else if (pendingWireSourceId && orderedNodes.some((n) => n.id === pendingWireSourceId)) {
    srcSel.value = pendingWireSourceId;
  } else if (host.selectedNodeId && orderedNodes.some((n) => n.id === host.selectedNodeId)) {
    srcSel.value = host.selectedNodeId;
  }

  if (lastTargetSelection && orderedNodes.some((n) => n.id === lastTargetSelection)) {
    tgtSel.value = lastTargetSelection;
  } else if (orderedNodes.length > 1) {
    tgtSel.value = orderedNodes.find((n) => n.id !== srcSel.value)?.id ?? orderedNodes[0]!.id;
  }

  const kindSel = document.createElement('select');
  kindSel.id = 'flow-wire-kind';
  kindSel.setAttribute('aria-label', 'Wire connection kind');
  for (const optDef of WIRE_KIND_OPTIONS) {
    const opt = document.createElement('option');
    opt.value = optDef.value;
    opt.textContent = optDef.label;
    if (optDef.value === lastWireKind) opt.selected = true;
    kindSel.appendChild(opt);
  }

  srcSel.onchange = () => {
    lastSourceSelection = srcSel.value;
  };
  tgtSel.onchange = () => {
    lastTargetSelection = tgtSel.value;
  };
  kindSel.onchange = () => {
    lastWireKind = kindSel.value as WireConnectionKind;
  };

  const sep1 = el('span', 'flow-wire-sep', '→');
  sep1.setAttribute('aria-hidden', 'true');
  const sep2 = el('span', 'flow-wire-sep', '→');
  sep2.setAttribute('aria-hidden', 'true');

  const connectBtn = document.createElement('button');
  connectBtn.type = 'button';
  connectBtn.id = 'flow-wire-connect-btn';
  connectBtn.className = 'primary';
  connectBtn.textContent = 'Connect';
  connectBtn.disabled = orderedNodes.length === 0;
  connectBtn.onclick = () => {
    lastSourceSelection = srcSel.value;
    lastTargetSelection = tgtSel.value;
    lastWireKind = kindSel.value as WireConnectionKind;
    performWire(host, srcSel.value, tgtSel.value, kindSel.value as WireConnectionKind, modalEl);
  };

  bar.append(srcSel, sep1, kindSel, sep2, tgtSel, connectBtn);
  return bar;
}

function buildZoomControls(modalEl: HTMLElement): HTMLElement {
  const wrap = el('div', 'flow-zoom-controls');

  const outBtn = document.createElement('button');
  outBtn.type = 'button';
  outBtn.id = 'flow-zoom-out';
  outBtn.className = 'solid flow-zoom-btn';
  outBtn.textContent = '-';
  outBtn.title = 'Zoom out';
  outBtn.setAttribute('aria-label', 'Zoom out');
  outBtn.onclick = () => {
    fitMode = false;
    graphZoom = Math.max(ZOOM_MIN, Math.round((graphZoom - ZOOM_STEP) * 100) / 100);
    applySvgZoom(modalEl);
  };

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.id = 'flow-zoom-reset';
  resetBtn.className = 'solid flow-zoom-btn flow-zoom-readout';
  resetBtn.textContent = `${Math.round(graphZoom * 100)}%`;
  resetBtn.title = 'Reset zoom to 100%';
  resetBtn.setAttribute('aria-label', 'Reset zoom to 100%');
  resetBtn.onclick = () => {
    fitMode = false;
    graphZoom = 1;
    applySvgZoom(modalEl);
  };

  const inBtn = document.createElement('button');
  inBtn.type = 'button';
  inBtn.id = 'flow-zoom-in';
  inBtn.className = 'solid flow-zoom-btn';
  inBtn.textContent = '+';
  inBtn.title = 'Zoom in';
  inBtn.setAttribute('aria-label', 'Zoom in');
  inBtn.onclick = () => {
    fitMode = false;
    graphZoom = Math.min(ZOOM_MAX, Math.round((graphZoom + ZOOM_STEP) * 100) / 100);
    applySvgZoom(modalEl);
  };

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.id = 'flow-zoom-fit';
  fitBtn.className = `solid flow-zoom-btn${fitMode ? ' active' : ''}`;
  fitBtn.textContent = 'Fit';
  fitBtn.title = 'Fit graph to view';
  fitBtn.setAttribute('aria-label', 'Fit graph to view');
  fitBtn.onclick = () => {
    fitMode = true;
    graphZoom = 1;
    applySvgZoom(modalEl);
  };

  wrap.append(outBtn, resetBtn, inBtn, fitBtn);
  return wrap;
}

/** Renders the interactive 2D SVG Scenario and Action Flow Graph modal. */
export function renderFlowGraphModal(host: StudioPanelHost, targetModalEl?: HTMLElement | null): void {
  const isOpen = Boolean(host.flowGraphOpen);
  const modalEl = resolveModalElement(targetModalEl, isOpen);
  if (!modalEl) return;

  modalEl.hidden = !isOpen;
  if (!isOpen) {
    pendingWireSourceId = null;
    syncFocusTrap(modalEl, false);
    return;
  }

  // Focus inside an open graph returns to the same control after the rebuild.
  const restoreFocus = modalEl.contains(document.activeElement) ? captureFocus(document) : null;
  const doc = host.store.activeDoc;
  if (pendingWireSourceId && (pendingWireScope !== wireScope(host) || !doc.nodes[pendingWireSourceId])) pendingWireSourceId = null;
  const scrolled = SCROLLERS.map((selector) => {
    const box = modalEl.querySelector(selector);
    return [selector, box?.scrollLeft ?? 0, box?.scrollTop ?? 0] as const;
  });
  const snapshot = host.store.snapshot;
  const stages = snapshot.stageOrder.map((id) => ({ id, name: snapshot.stages[id]?.name }));
  const report = buildFlowGraph(doc, {
    stages,
    externalKeyIds: grantedKeysInOtherStages(snapshot, host.store.currentStageId),
  });
  const diagNodeIds = new Set(report.diagnostics.map((d) => d.nodeId));
  const visibleNodes = report.nodes.filter((n) => matchesCategory(n.kind, activeFilter));
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = report.edges.filter(
    (e) => visibleIds.has(e.sourceId) && (visibleIds.has(e.targetId) || Boolean(e.broken)),
  );

  modalEl.replaceChildren();
  const card = el('div', 'flow-modal-card');

  const head = el('div', 'flow-modal-head');
  const titleWrap = el('div', 'flow-modal-title-wrap');
  titleWrap.appendChild(el('span', 'drawer-head-title', 'Scenario & Action Flow Graph'));

  const pills = el('div', 'flow-summary-pills');
  pills.append(
    el('span', 'flow-pill', `${report.summary.nodeCount} nodes`),
    el('span', 'flow-pill', `${report.summary.edgeCount} edges`),
    el(
      'span',
      `flow-pill${report.summary.warningCount + report.summary.errorCount > 0 ? ' is-warn' : ''}`,
      `${report.summary.warningCount + report.summary.errorCount} warnings`,
    ),
  );
  titleWrap.appendChild(pills);

  const headRight = el('div', 'flow-modal-head-right');
  const closeBtn = createIconButton('x', {
    id: 'flow-graph-close-btn',
    label: 'Close',
    className: 'solid',
    iconSize: 13,
  });
  closeBtn.onclick = () => {
    if (host.toggleFlowGraph) {
      host.toggleFlowGraph(false);
    } else {
      host.flowGraphOpen = false;
      host.syncUi();
    }
  };
  headRight.append(buildZoomControls(modalEl), closeBtn);
  head.append(titleWrap, headRight);

  const filterBar = el('div', 'flow-filter-bar');
  for (const opt of FILTER_OPTIONS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `flow-filter-chip${activeFilter === opt.id ? ' active' : ''}`;
    chip.dataset.flowFilter = opt.id;
    chip.textContent = opt.label;
    chip.onclick = () => {
      activeFilter = opt.id;
      renderFlowGraphModal(host, modalEl);
    };
    filterBar.appendChild(chip);
  }

  let wireBanner: HTMLElement | null = null;
  if (pendingWireSourceId) {
    const srcLabel =
      report.nodes.find((n) => n.id === pendingWireSourceId)?.label
      ?? doc.nodes[pendingWireSourceId]?.name
      ?? pendingWireSourceId;
    wireBanner = el('div', 'flow-wire-banner');
    wireBanner.id = 'flow-wire-banner';
    wireBanner.setAttribute('role', 'status');
    wireBanner.appendChild(
      el('span', 'flow-wire-banner-text', `Wiring from ${srcLabel}. Click a target node input port to connect.`),
    );
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.id = 'flow-wire-cancel-btn';
    cancelBtn.className = 'solid flow-wire-cancel-btn';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.onclick = () => {
      pendingWireSourceId = null;
      renderFlowGraphModal(host, modalEl);
    };
    wireBanner.appendChild(cancelBtn);
  }

  const body = el('div', 'flow-modal-body');
  const canvasWrap = el('div', 'flow-canvas-wrap');
  if (visibleNodes.length === 0) {
    const empty = el(
      'div',
      'flow-empty-state',
      report.nodes.length === 0
        ? 'No scenario or action nodes in this stage yet.'
        : 'No nodes match the active category filter.',
    );
    canvasWrap.appendChild(empty);
  }
  canvasWrap.appendChild(buildSvgCanvas(host, visibleNodes, visibleEdges, diagNodeIds, modalEl, report.nodes));

  const diagPanel = el('aside', 'flow-diagnostics');
  diagPanel.id = 'flow-graph-diagnostics';
  diagPanel.appendChild(el('div', 'flow-diag-heading', 'Dead-End & Orphan Diagnostics'));
  if (report.diagnostics.length === 0) {
    diagPanel.appendChild(el('div', 'flow-diag-empty', 'No dead ends or orphan links detected.'));
  } else {
    const list = el('div', 'flow-diag-list');
    for (const diag of report.diagnostics) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `flow-diag-row ${diag.severity === 'error' ? 'is-error' : 'is-warn'}`;
      row.dataset.diagNodeId = diag.nodeId;
      row.dataset.diagCode = diag.code;
      row.append(
        el('span', 'flow-diag-code', diag.code),
        el('span', 'flow-diag-msg', diag.message),
      );
      row.onclick = () => selectAndFocusNode(host, diag.nodeId, modalEl);
      list.appendChild(row);
    }
    diagPanel.appendChild(list);
  }

  body.append(canvasWrap, diagPanel);
  const wireBar = buildQuickWireBar(host, doc, report.nodes, modalEl);
  if (wireBanner) {
    card.append(head, filterBar, wireBanner, body, wireBar);
  } else {
    card.append(head, filterBar, body, wireBar);
  }
  modalEl.appendChild(card);
  applySvgZoom(modalEl);
  for (const [selector, left, top] of scrolled) {
    const box = modalEl.querySelector(selector);
    if (!box) continue;
    box.scrollLeft = left;
    box.scrollTop = top;
  }

  modalEl.onclick = (e) => {
    if (e.target === modalEl) {
      if (host.toggleFlowGraph) {
        host.toggleFlowGraph(false);
      } else {
        host.flowGraphOpen = false;
        host.syncUi();
      }
    }
  };
  syncFocusTrap(modalEl, true, {
    initialSelector: '#flow-graph-close-btn',
    role: 'dialog',
    ariaLabel: 'Scenario and Action Flow Graph',
    onEscape: () => {
      if (host.toggleFlowGraph) host.toggleFlowGraph(false);
      else {
        host.flowGraphOpen = false;
        host.syncUi();
      }
    },
  });
  restoreFocus?.();
}
