import { bindNumberField } from './numberField.ts';
import {
  CLASSIC_BLOCK_METRES,
  listAllNodes,
  REGION_NAMES,
  type AstrolabeDocument,
  type EdgeAxis,
  type GridPlacementComponent,
  type StageLocation,
} from '@astrolabe/core';
import { edgeOffset, validateSpatialConnectivity } from '@astrolabe/spatial';
import { clampNum, el } from '../app/dom.ts';
import { createIconButton } from './icons.ts';
import { buildTextureTableControls } from './textureTableControls.ts';
import type { StudioPanelHost } from './types.ts';

let minimapUserToggled = false;
let gridMetaExpanded = false;

export function markMinimapUserToggled(): void {
  minimapUserToggled = true;
}

export function setGridMetadataExpanded(expanded: boolean): void {
  gridMetaExpanded = expanded;
}

export interface GridMatrixCell {
  key: string;
  x: number;
  z: number;
  nodeIds: string[];
  primaryNodeId: string;
  label: string;
  hasBlockName: boolean;
  starting: boolean;
  waterLevel: number | undefined;
  castleBlock: boolean;
}

export interface GridEmptySlot {
  key: string;
  x: number;
  z: number;
  anchorNodeId: string;
  edge: EdgeAxis;
}

interface MinimapCellHit {
  kind: 'cell';
  nodeId: string;
  cx: number;
  cz: number;
  px: number;
  py: number;
  pw: number;
  ph: number;
}

interface MinimapSlotHit {
  kind: 'slot';
  anchorNodeId: string;
  edge: EdgeAxis;
  px: number;
  py: number;
  pw: number;
  ph: number;
}

type MinimapHit = MinimapCellHit | MinimapSlotHit;

const MATRIX_HITS = new WeakMap<HTMLCanvasElement, MinimapHit[]>();
const CARDINAL_EDGES: readonly EdgeAxis[] = ['N', 'E', 'S', 'W'];
const CANVAS_PX = 192;

function fitCellLabel(ctx: CanvasRenderingContext2D, raw: string, maxWidth: number): string {
  const clean = raw.replace(/\.(RDB|RMB)$/i, '');
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let cut = clean;
  while (cut.length > 2 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut.length >= clean.length ? clean : `${cut}...`;
}

function findRootId(doc: AstrolabeDocument, nodeId: string | null): string | null {
  if (!nodeId) return null;
  let cur = doc.nodes[nodeId];
  if (!cur) return null;
  while (cur.parentId && doc.nodes[cur.parentId]) {
    cur = doc.nodes[cur.parentId]!;
  }
  return cur.id;
}

/** Groups root nodes that share an `(x, z)` cell coordinate into one deduplicated tile. */
export function buildDeduplicatedGridCells(doc: AstrolabeDocument): GridMatrixCell[] {
  const map = new Map<string, GridMatrixCell>();
  for (const rid of doc.rootOrder) {
    const n = doc.nodes[rid];
    if (!n) continue;
    const gc = n.components.find((c) => c.kind === 'gridCell') as GridPlacementComponent | undefined;
    const x = gc ? gc.x : Math.floor(n.t[0] / CLASSIC_BLOCK_METRES);
    const z = gc ? gc.z : Math.floor(n.t[2] / CLASSIC_BLOCK_METRES);
    const key = `${x},${z}`;
    const hasBlockName = Boolean(gc?.blockName);
    const label = gc?.blockName ?? n.name;
    const isStarting = Boolean(gc?.isStartingBlock);
    const water = typeof gc?.waterLevel === 'number' && Number.isFinite(gc.waterLevel) ? gc.waterLevel : undefined;
    const isCastle = Boolean(gc?.castleBlock);

    const existing = map.get(key);
    if (!existing) {
      map.set(key, {
        key,
        x,
        z,
        nodeIds: [n.id],
        primaryNodeId: n.id,
        label,
        hasBlockName,
        starting: isStarting,
        waterLevel: water,
        castleBlock: isCastle,
      });
      continue;
    }

    existing.nodeIds.push(n.id);
    if (isStarting && !existing.starting) {
      existing.primaryNodeId = n.id;
      existing.label = label;
      existing.hasBlockName = hasBlockName;
      existing.starting = true;
      if (water !== undefined) existing.waterLevel = water;
    } else if (!existing.hasBlockName && hasBlockName) {
      existing.primaryNodeId = n.id;
      existing.label = label;
      existing.hasBlockName = true;
    }
    if (existing.waterLevel === undefined && water !== undefined) {
      existing.waterLevel = water;
    }
    if (isCastle) {
      existing.castleBlock = true;
    }
  }
  return [...map.values()];
}

/** Computes unique empty grid coordinates cardinally adjacent to occupied cells. */
export function computeAdjacentEmptySlots(cells: readonly GridMatrixCell[]): GridEmptySlot[] {
  const occupied = new Set(cells.map((c) => c.key));
  const slots = new Map<string, GridEmptySlot>();
  for (const cell of cells) {
    for (const edge of CARDINAL_EDGES) {
      const { dx, dz } = edgeOffset(edge);
      const nx = cell.x + dx;
      const nz = cell.z + dz;
      const key = `${nx},${nz}`;
      if (occupied.has(key) || slots.has(key)) continue;
      slots.set(key, {
        key,
        x: nx,
        z: nz,
        anchorNodeId: cell.primaryNodeId,
        edge,
      });
    }
  }
  return [...slots.values()];
}

function hasSpawn(doc: AstrolabeDocument, id: string): boolean {
  return Boolean(doc.nodes[id]?.components.some((c) => c.kind === 'spawn')) || (doc.children[id] ?? []).some((child) => hasSpawn(doc, child));
}

/** Block placements for freeform cells. The first one placed also places every other cell, so no room is left without a block. */
function placeFreeformCells(doc: AstrolabeDocument, cell: GridMatrixCell): Map<string, GridPlacementComponent> {
  const used = new Set(Object.values(doc.nodes).flatMap((n) => n.components.flatMap((c) => (c.kind === 'gridCell' ? [c.blockName] : []))));
  const cells = used.size > 0 ? [cell] : buildDeduplicatedGridCells(doc);
  const start = used.size > 0 ? undefined : cells.find((c) => c.nodeIds.some((id) => hasSpawn(doc, id))) ?? cells[0];
  const placed = new Map<string, GridPlacementComponent>();
  let n = 1;
  for (const c of cells) {
    let blockName = '';
    do blockName = `NBF${String(n++).padStart(5, '0')}.RDB`;
    while (used.has(blockName));
    placed.set(c.primaryNodeId, { kind: 'gridCell', x: c.x, z: c.z, isStartingBlock: c.key === start?.key, blockName });
  }
  return placed;
}

function updateGridCellProps(
  host: StudioPanelHost,
  cell: GridMatrixCell,
  patch: Partial<Pick<GridPlacementComponent, 'isStartingBlock' | 'waterLevel' | 'castleBlock'>>,
  label: string,
): void {
  const doc = host.store.activeDoc;
  const targetNode = doc.nodes[cell.primaryNodeId];
  if (!targetNode) return;

  const placed = targetNode.components.some((c) => c.kind === 'gridCell') ? new Map<string, GridPlacementComponent>() : placeFreeformCells(doc, cell);
  const inCell = new Set(cell.nodeIds);
  const idsToUpdate = new Set<string>([...cell.nodeIds, ...placed.keys()]);
  if (patch.isStartingBlock === true) {
    for (const rid of doc.rootOrder) {
      if (doc.nodes[rid]?.components.some((c) => c.kind === 'gridCell' && c.isStartingBlock)) idsToUpdate.add(rid);
    }
  }

  host.store.batchUpdateNodes(
    [...idsToUpdate],
    (node) => {
      const base = placed.get(node.id);
      const components = base ? [...node.components, base] : node.components;
      return {
        ...node,
        components: components.map((c) => {
          if (c.kind !== 'gridCell') return c;
          if (!inCell.has(node.id)) return patch.isStartingBlock === true ? { ...c, isStartingBlock: false } : c;
          const next: GridPlacementComponent = { ...c, ...patch };
          // Rooms that share a cell share its flags, but only one of them marks the start.
          if (patch.isStartingBlock === true && node.id !== targetNode.id) next.isStartingBlock = false;
          if ('waterLevel' in patch && patch.waterLevel === undefined) delete next.waterLevel;
          return next;
        }),
      };
    },
    label,
  );
  host.renderer.invalidateScene();
  host.syncUi();
}

function buildCellInspectorBar(host: StudioPanelHost, cell: GridMatrixCell): HTMLElement {
  const bar = el('div', 'grid-cell-bar');
  bar.id = 'grid-cell-bar';

  const summary = el('div', 'grid-cell-summary');
  const titleText = cell.nodeIds.length > 1
    ? `(${cell.x}, ${cell.z}) ${cell.label.replace(/\.(RDB|RMB)$/i, '')} +${cell.nodeIds.length - 1}`
    : `(${cell.x}, ${cell.z}) ${cell.label.replace(/\.(RDB|RMB)$/i, '')}`;
  summary.appendChild(el('span', 'grid-cell-coord', titleText));

  const startBtn = document.createElement('button');
  startBtn.type = 'button';
  startBtn.id = 'grid-cell-start-btn';
  startBtn.className = cell.starting ? 'mini-btn teal-on' : 'mini-btn';
  startBtn.textContent = cell.starting ? 'Start: On' : 'Start Block';
  startBtn.title = 'Toggle starting block for this dungeon cell';
  startBtn.onclick = () => {
    updateGridCellProps(
      host,
      cell,
      { isStartingBlock: !cell.starting },
      cell.starting ? `Clear starting block (${cell.x}, ${cell.z})` : `Set starting block (${cell.x}, ${cell.z})`,
    );
  };
  summary.appendChild(startBtn);

  const controls = el('div', 'grid-cell-controls');
  const waterWrap = document.createElement('label');
  waterWrap.className = 'grid-mini-field';
  const waterM = cell.waterLevel !== undefined && cell.waterLevel !== 10000 ? ` (${(-cell.waterLevel * 0.025).toFixed(1)}m)` : '';
  waterWrap.appendChild(el('span', undefined, `Water${waterM}`));
  const waterIn = document.createElement('input');
  waterIn.id = 'grid-cell-water-input';
  waterIn.type = 'number';
  waterIn.step = '8';
  waterIn.placeholder = '10000 (dry)';
  waterIn.value = cell.waterLevel !== undefined ? String(cell.waterLevel) : '';
  waterIn.onchange = () => {
    const raw = waterIn.value.trim();
    const nextWater = raw === '' ? undefined : Number(raw);
    if (nextWater !== undefined && !Number.isFinite(nextWater)) return;
    updateGridCellProps(host, cell, { waterLevel: nextWater }, `Set water level (${cell.x}, ${cell.z})`);
    host.renderer.invalidateScene();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };
  waterWrap.appendChild(waterIn);

  const isFlooded = cell.waterLevel !== undefined && cell.waterLevel !== 10000;
  const floodBtn = document.createElement('button');
  floodBtn.type = 'button';
  floodBtn.id = 'grid-cell-water-toggle-btn';
  floodBtn.className = isFlooded ? 'mini-btn teal-on' : 'mini-btn';
  floodBtn.textContent = isFlooded ? 'Dry' : 'Flood';
  floodBtn.title = isFlooded ? 'Set classic waterLevel to 10000 (dry)' : 'Flood block at -80 classic units (+2.0 m)';
  floodBtn.onclick = () => {
    updateGridCellProps(host, cell, { waterLevel: isFlooded ? 10000 : -80 }, isFlooded ? `Dry block (${cell.x}, ${cell.z})` : `Flood block (${cell.x}, ${cell.z})`);
    host.renderer.invalidateScene();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const castleWrap = document.createElement('label');
  castleWrap.className = 'insp-check-row grid-castle-check';
  const castleIn = document.createElement('input');
  castleIn.id = 'grid-cell-castle-check';
  castleIn.type = 'checkbox';
  castleIn.checked = cell.castleBlock;
  castleIn.onchange = () => {
    updateGridCellProps(host, cell, { castleBlock: castleIn.checked }, `Toggle castle flag (${cell.x}, ${cell.z})`);
  };
  castleWrap.append(castleIn, el('span', undefined, 'Castle'));

  controls.append(waterWrap, floodBtn, castleWrap);
  bar.append(summary, controls);
  return bar;
}

function makeMetaField(label: string, input: HTMLElement): HTMLElement {
  const row = el('div', 'grid-meta-row');
  row.append(el('span', 'grid-meta-label', label), input);
  return row;
}

function makeMetaNumber(
  id: string,
  value: number,
  min: number,
  max: number,
  onCommit: (num: number) => void,
): HTMLInputElement {
  const inp = document.createElement('input');
  inp.id = id;
  inp.type = 'number';
  inp.min = String(min);
  inp.max = String(max);
  inp.step = '1';
  inp.value = String(value);
  bindNumberField(inp, (n) => {
    const clamped = Math.round(clampNum(n, min, max));
    onCommit(clamped);
    return clamped;
  });
  return inp;
}

function buildMetadataPanel(host: StudioPanelHost): HTMLElement {
  const st = host.store.activeDoc.stage;
  const applyMeta = (patch: Partial<StageLocation>) => {
    host.store.updateStageMetadata(patch);
    host.syncUi();
  };

  // Map pixel, entrance, region, and climate go through the Overworld Slot rules.
  const panel = el('div', 'grid-meta-panel');
  panel.id = 'grid-meta-panel';

  const nameIn = document.createElement('input');
  nameIn.id = 'grid-meta-name';
  nameIn.type = 'text';
  nameIn.value = st.name;
  nameIn.onchange = () => {
    const v = nameIn.value.trim();
    if (v) applyMeta({ name: v });
    else nameIn.value = host.store.activeDoc.stage.name;
  };

  const regionSel = document.createElement('select');
  regionSel.id = 'grid-meta-region';
  REGION_NAMES.forEach((name, idx) => {
    const opt = document.createElement('option');
    opt.value = String(idx);
    opt.textContent = `${idx}: ${name}`;
    if (idx === st.regionIndex) opt.selected = true;
    regionSel.appendChild(opt);
  });
  regionSel.onchange = () => host.updateOverworldSlot({ regionIndex: Number(regionSel.value) });

  const entranceIn = document.createElement('input');
  entranceIn.id = 'grid-meta-entrance-block';
  entranceIn.type = 'text';
  entranceIn.value = st.entranceBlock;
  entranceIn.placeholder = 'CUSTAA30.RMB';
  entranceIn.onchange = () => host.updateOverworldSlot({ entranceBlock: entranceIn.value });

  const discLabel = document.createElement('label');
  discLabel.className = 'insp-check-row grid-castle-check';
  const discIn = document.createElement('input');
  discIn.id = 'grid-meta-discovered';
  discIn.type = 'checkbox';
  discIn.checked = Boolean(st.discovered);
  discIn.onchange = () => applyMeta({ discovered: discIn.checked });
  discLabel.append(discIn, el('span', undefined, 'Discovered'));

  const pairType = el('div', 'grid-meta-pair');
  pairType.append(
    makeMetaField('Loc Type', makeMetaNumber('grid-meta-location-type', st.locationType, 0, 255, (v) => applyMeta({ locationType: v }))),
    makeMetaField('Dung Type', makeMetaNumber('grid-meta-dungeon-type', st.dungeonType, 0, 255, (v) => applyMeta({ dungeonType: v }))),
  );

  const pairPixel = el('div', 'grid-meta-pair');
  pairPixel.append(
    makeMetaField('Pixel X', makeMetaNumber('grid-meta-pixel-x', st.pixelX, 0, 999, (v) => host.updateOverworldSlot({ pixelX: v }))),
    makeMetaField('Pixel Y', makeMetaNumber('grid-meta-pixel-y', st.pixelY, 0, 499, (v) => host.updateOverworldSlot({ pixelY: v }))),
  );

  const pairMisc = el('div', 'grid-meta-pair');
  pairMisc.append(
    makeMetaField('Climate', makeMetaNumber('grid-meta-climate', st.worldClimate, 0, 255, (v) => host.updateOverworldSlot({ worldClimate: v }))),
    makeMetaField('Dung #', makeMetaNumber('grid-meta-dungeon-number', st.dungeonNumber, 0, 65535, (v) => applyMeta({ dungeonNumber: v }))),
  );

  panel.append(
    makeMetaField('Name', nameIn),
    makeMetaField('Region', regionSel),
    pairType,
    pairPixel,
    pairMisc,
    makeMetaField('Entrance', entranceIn),
    discLabel,
    el('div', 'overlay-section-head', 'Dungeon Texture Table'),
    buildTextureTableControls(host, { idPrefix: 'grid-tex-table' }),
  );
  return panel;
}

/** Renders the interactive 2D RDB Block Matrix, selected cell controls, and StageLocation metadata drawer. */
export function renderMinimap(host: StudioPanelHost, wrapEl: HTMLElement): void {
  if (!host.minimapOpen || host.renderer.walkMode) {
    wrapEl.hidden = true;
    return;
  }

  const doc = host.store.activeDoc;
  const cells = buildDeduplicatedGridCells(doc);
  const stageKind = host.getStagesSnapshot().currentStage.kind;
  const autoHidden = !minimapUserToggled && (cells.length <= 1 || stageKind === 'outdoor_parcel' || stageKind === 'classic_exterior');
  if (autoHidden) {
    wrapEl.hidden = true;
    return;
  }

  wrapEl.hidden = false;
  wrapEl.replaceChildren();

  const card = el('div', 'minimap-card');
  const head = el('div', 'minimap-head');
  const headLeft = el('div', 'minimap-head-left');
  headLeft.append(el('span', undefined, 'Grid Map'));
  const closeBtn = createIconButton('x', {
    id: 'minimap-close-btn',
    title: 'Hide Grid Map',
    className: 'icon-btn sm',
    iconSize: 12,
  });
  closeBtn.onclick = () => {
    markMinimapUserToggled();
    host.minimapOpen = false;
    host.syncUi();
  };
  head.append(headLeft, closeBtn);

  const canvas = document.createElement('canvas');
  canvas.id = 'minimap-canvas';
  canvas.width = CANVAS_PX;
  canvas.height = CANVAS_PX;

  const emptySlots = computeAdjacentEmptySlots(cells);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of cells) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.z < minZ) minZ = c.z;
    if (c.z > maxZ) maxZ = c.z;
  }
  for (const s of emptySlots) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.z < minZ) minZ = s.z;
    if (s.z > maxZ) maxZ = s.z;
  }
  if (!Number.isFinite(minX)) {
    minX = 0; maxX = 2; minZ = 0; maxZ = 2;
  }

  const spanCells = Math.max(3, maxX - minX + 1, maxZ - minZ + 1);
  const pad = 10;
  const cellPx = Math.floor((CANVAS_PX - pad * 2) / spanCells);
  const offsetX = pad + Math.floor((CANVAS_PX - pad * 2 - (maxX - minX + 1) * cellPx) * 0.5);
  const offsetZ = pad + Math.floor((CANVAS_PX - pad * 2 - (maxZ - minZ + 1) * cellPx) * 0.5);
  const hits: MinimapHit[] = [];

  const selRootId = findRootId(doc, host.selectedNodeId);
  const selectedCell =
    cells.find((c) => selRootId !== null && c.nodeIds.includes(selRootId))
    ?? cells.find((c) => c.starting)
    ?? cells[0]
    ?? null;

  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#151311';
    ctx.fillRect(0, 0, CANVAS_PX, CANVAS_PX);

    for (const s of emptySlots) {
      const px = offsetX + (s.x - minX) * cellPx;
      const py = offsetZ + (s.z - minZ) * cellPx;
      ctx.save();
      ctx.strokeStyle = 'rgba(142, 134, 122, 0.28)';
      ctx.fillStyle = 'rgba(33, 31, 28, 0.45)';
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.fillRect(px + 2, py + 2, cellPx - 4, cellPx - 4);
      ctx.strokeRect(px + 2, py + 2, cellPx - 4, cellPx - 4);
      ctx.restore();
      if (cellPx >= 18) {
        ctx.fillStyle = 'rgba(142, 134, 122, 0.65)';
        ctx.font = `600 ${Math.max(9, Math.min(13, Math.floor(cellPx * 0.34)))}px "Segoe UI", system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('+', px + cellPx * 0.5, py + cellPx * 0.5);
      }
      hits.push({ kind: 'slot', anchorNodeId: s.anchorNodeId, edge: s.edge, px, py, pw: cellPx, ph: cellPx });
    }

    for (const c of cells) {
      const px = offsetX + (c.x - minX) * cellPx;
      const py = offsetZ + (c.z - minZ) * cellPx;
      const isSel = selectedCell !== null && c.key === selectedCell.key && selRootId !== null && c.nodeIds.includes(selRootId);

      ctx.fillStyle = isSel
        ? 'rgba(181, 101, 74, 0.22)'
        : c.starting
          ? 'rgba(110, 156, 134, 0.20)'
          : '#211F1C';
      ctx.strokeStyle = isSel ? '#B5654A' : c.starting ? '#6E9C86' : '#34302A';
      ctx.lineWidth = isSel ? 2 : c.starting ? 1.5 : 1;
      ctx.fillRect(px + 2, py + 2, cellPx - 4, cellPx - 4);
      ctx.strokeRect(px + 2, py + 2, cellPx - 4, cellPx - 4);

      if (c.waterLevel !== undefined) {
        ctx.fillStyle = '#6F93B3';
        ctx.beginPath();
        ctx.moveTo(px + 3, py + 3);
        ctx.lineTo(px + 11, py + 3);
        ctx.lineTo(px + 3, py + 11);
        ctx.closePath();
        ctx.fill();
      }

      if (c.castleBlock) {
        ctx.fillStyle = '#B5654A';
        ctx.font = '700 8px "Cascadia Mono", ui-monospace, Consolas, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText('C', px + cellPx - 5, py + 4);
      }

      if (c.nodeIds.length > 1) {
        const badgeText = `+${c.nodeIds.length - 1}`;
        ctx.font = '700 8px "Cascadia Mono", ui-monospace, Consolas, monospace';
        const bw = Math.max(14, ctx.measureText(badgeText).width + 5);
        ctx.fillStyle = 'rgba(21, 19, 17, 0.92)';
        ctx.fillRect(px + cellPx - bw - 3, py + cellPx - 13, bw, 10);
        ctx.fillStyle = '#90BCA7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, px + cellPx - bw * 0.5 - 3, py + cellPx - 8);
      }

      ctx.fillStyle = c.starting ? '#E6E0D4' : '#B8B0A4';
      const fontPx = Math.max(8, Math.min(10, Math.floor(cellPx * 0.2)));
      ctx.font = `600 ${fontPx}px "Cascadia Mono", ui-monospace, Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitCellLabel(ctx, c.label, Math.max(14, cellPx - 10)), px + cellPx * 0.5, py + cellPx * 0.5);

      hits.push({
        kind: 'cell',
        nodeId: c.primaryNodeId,
        cx: (c.x + 0.5) * CLASSIC_BLOCK_METRES,
        cz: (c.z + 0.5) * CLASSIC_BLOCK_METRES,
        px,
        py,
        pw: cellPx,
        ph: cellPx,
      });
    }

    try {
      const report = validateSpatialConnectivity(doc, host.renderer.spatialWorld);
      for (const op of report.openPortals) {
        const gx = op.worldPos[0] / CLASSIC_BLOCK_METRES;
        const gz = op.worldPos[2] / CLASSIC_BLOCK_METRES;
        const px = offsetX + (gx - minX) * cellPx;
        const py = offsetZ + (gz - minZ) * cellPx;
        ctx.fillStyle = '#B5654A';
        ctx.beginPath();
        ctx.arc(px, py, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }
    } catch {
      // Ignore spatial world lookup errors in headless mocks.
    }

    const camX = offsetX + (host.renderer.camera.target[0] / CLASSIC_BLOCK_METRES - minX) * cellPx;
    const camZ = offsetZ + (host.renderer.camera.target[2] / CLASSIC_BLOCK_METRES - minZ) * cellPx;
    const fx = Math.cos(host.renderer.camera.yaw);
    const fz = Math.sin(host.renderer.camera.yaw);
    ctx.strokeStyle = '#6E9C86';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(camX, camZ);
    ctx.lineTo(camX + fx * 12, camZ + fz * 12);
    ctx.stroke();
    ctx.fillStyle = '#E6E0D4';
    ctx.beginPath();
    ctx.arc(camX, camZ, 2.8, 0, Math.PI * 2);
    ctx.fill();

    for (const n of listAllNodes(doc)) {
      if (!n.components.some((c) => c.kind === 'encounter')) continue;
      const ex = offsetX + (n.t[0] / CLASSIC_BLOCK_METRES - minX) * cellPx;
      const ez = offsetZ + (n.t[2] / CLASSIC_BLOCK_METRES - minZ) * cellPx;
      ctx.fillStyle = '#C26B63';
      ctx.fillRect(ex - 2, ez - 2, 4, 4);
    }
  }

  MATRIX_HITS.set(canvas, hits);
  canvas.onclick = (ev) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    const x = (ev.clientX - rect.left) * scaleX;
    const y = (ev.clientY - rect.top) * scaleY;
    const list = MATRIX_HITS.get(canvas) ?? [];
    const hit = list.find((h) => x >= h.px && x <= h.px + h.pw && y >= h.py && y <= h.py + h.ph);
    if (!hit) return;
    if (hit.kind === 'cell') {
      host.selectNodes([hit.nodeId]);
      host.renderer.camera.target[0] = hit.cx;
      host.renderer.camera.target[2] = hit.cz;
      host.renderer.render(host.store.activeDoc, host.compileResult);
    } else {
      const anchor = doc.nodes[hit.anchorNodeId];
      if (anchor) host.stitchClassicBlock(anchor, hit.edge);
    }
  };

  card.append(head, canvas);

  if (selectedCell) {
    card.appendChild(buildCellInspectorBar(host, selectedCell));
  }

  const metaBtn = createIconButton(gridMetaExpanded ? 'chevron-down' : 'chevron-right', {
    id: 'grid-meta-toggle-btn',
    label: 'Metadata',
    className: gridMetaExpanded ? 'mini-btn active grid-meta-toggle' : 'mini-btn grid-meta-toggle',
    iconSize: 12,
  });
  metaBtn.onclick = () => {
    gridMetaExpanded = !gridMetaExpanded;
    host.syncUi();
  };
  card.appendChild(metaBtn);

  if (gridMetaExpanded) {
    card.appendChild(buildMetadataPanel(host));
  }

  wrapEl.appendChild(card);
}
