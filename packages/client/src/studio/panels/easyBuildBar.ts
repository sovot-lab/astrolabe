import {
  listModularPieces,
  type ModularKitId,
  type ModularPieceDef,
} from '@astrolabe/spatial';
import { el } from '../app/dom.ts';
import { createIconButton } from './icons.ts';
import type { StudioPanelHost } from './types.ts';

const KIT_LABELS: ReadonlyArray<{ id: ModularKitId; label: string }> = [
  { id: 'crypt', label: 'Crypt' },
  { id: 'halls', label: 'Halls' },
  { id: 'cavern', label: 'Cavern' },
  { id: 'doors', label: 'Doors' },
  { id: 'exterior', label: 'Exterior' },
];

function fallbackThumbForKit(kit: ModularKitId): { archive: number; record: number } {
  if (kit === 'halls') return { archive: 72, record: 0 };
  if (kit === 'cavern') return { archive: 70, record: 0 };
  if (kit === 'doors') return { archive: 55, record: 0 };
  if (kit === 'exterior') return { archive: 317, record: 2 };
  return { archive: 74, record: 2 };
}

function updateStatusPill(pillEl: HTMLElement, host: StudioPanelHost): void {
  const eb = host.easyBuild;
  const ev = eb.evaluatePiece(eb.activeModelId());
  pillEl.classList.remove('is-ready', 'is-blocked', 'is-empty');
  if (!ev) {
    pillEl.classList.add('is-empty');
    pillEl.textContent = eb.openSockets.length === 0 ? 'All ends sealed' : 'Select doorway arrow';
    return;
  }
  if (!ev.valid) {
    pillEl.classList.add('is-blocked');
    pillEl.textContent = `Overlap Blocked: ${ev.piece.shortLabel}`;
    return;
  }
  pillEl.classList.add('is-ready');
  if (ev.isStarter) {
    pillEl.textContent = `Starter: ${ev.piece.shortLabel}`;
    return;
  }
  const active = eb.getActiveSocket();
  const dir = active ? ` -> ${active.facing}` : '';
  const openNote = `${eb.openSockets.length} open`;
  pillEl.textContent = `Snap ${ev.piece.shortLabel}${dir} | ${openNote}`;
}

function buildPieceCard(
  host: StudioPanelHost,
  piece: ModularPieceDef,
  idx: number,
  statusPill: HTMLElement,
): HTMLButtonElement {
  const eb = host.easyBuild;
  const mode = host.session.assetMode;
  const ev = eb.evaluatePiece(piece.modelId);
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'eb-piece-card';
  card.dataset.modelId = String(piece.modelId);
  if (piece.modelId === eb.previewModelId) card.classList.add('is-selected');
  if (ev && !ev.valid) card.classList.add('is-blocked');
  card.title = `${piece.label} (#${piece.modelId}) - click to snap at active doorway`;

  if (idx < 9) {
    const hk = el('span', 'eb-hotkey', String(idx + 1));
    card.appendChild(hk);
  }

  const img = document.createElement('img');
  img.alt = '';
  img.className = 'eb-piece-thumb';
  const sm = host.assets.getArch3dMesh(piece.modelId)?.subMeshes[0];
  const fb = fallbackThumbForKit(piece.kit);
  const arch = sm?.textureArchive ?? fb.archive;
  const rec = sm?.textureRecord ?? fb.record;
  void host.assets.getArch3dThumbnailUrl(piece.modelId, arch, rec, mode, piece.kit).then((url) => {
    if (img.isConnected) img.src = url;
  });

  const text = el('div', 'eb-piece-meta');
  text.append(
    el('span', 'eb-piece-label', piece.shortLabel),
    el('span', 'eb-piece-id', `#${piece.modelId}`),
  );
  card.append(img, text);

  card.onpointerenter = () => {
    eb.setHoveredModel(piece.modelId);
    updateStatusPill(statusPill, host);
  };
  card.onpointerleave = () => {
    eb.setHoveredModel(null);
    updateStatusPill(statusPill, host);
  };
  card.onclick = () => {
    eb.commitPiece(piece.modelId);
  };

  return card;
}

export function renderEasyBuildBar(host: StudioPanelHost, barEl: HTMLElement): void {
  const eb = host.easyBuild;
  if (!eb.enabled || host.renderer.walkMode) {
    barEl.hidden = true;
    return;
  }
  barEl.hidden = false;
  barEl.replaceChildren();

  const header = el('div', 'eb-header');
  const titleWrap = el('div', 'drawer-head-left');
  titleWrap.append(el('span', 'eb-title', 'Easy Build'));

  const kits = el('div', 'eb-kit-pills');
  for (const k of KIT_LABELS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'eb-kit-btn';
    if (eb.kit === k.id) btn.classList.add('on');
    btn.textContent = k.label;
    btn.onclick = () => eb.setKit(k.id);
    kits.appendChild(btn);
  }

  const styleBtn = document.createElement('button');
  styleBtn.type = 'button';
  styleBtn.id = 'eb-style-lock-btn';
  styleBtn.className = 'eb-mini-btn';
  if (eb.styleLock) styleBtn.classList.add('on');
  styleBtn.textContent = 'Style Lock';
  styleBtn.title = 'Automatically align architectural kit when picking another doorway socket';
  styleBtn.onclick = () => eb.setStyleLock(!eb.styleLock);

  const statusPill = el('span', 'eb-status-pill');
  statusPill.id = 'eb-status-pill';
  updateStatusPill(statusPill, host);

  header.append(titleWrap, kits, styleBtn, statusPill);

  if (eb.openSockets.length > 1) {
    const nextEndBtn = document.createElement('button');
    nextEndBtn.type = 'button';
    nextEndBtn.id = 'eb-next-end-btn';
    nextEndBtn.className = 'eb-mini-btn';
    nextEndBtn.textContent = 'Next End';
    nextEndBtn.title = 'Cycle active glowing doorway arrow';
    nextEndBtn.onclick = () => {
      const idx = eb.openSockets.findIndex((s) => s.socketId === eb.activeSocketId);
      const next = eb.openSockets[(idx + 1) % eb.openSockets.length];
      if (next) eb.selectSocket(next.socketId);
    };
    header.appendChild(nextEndBtn);
  }

  const strip = el('div', 'eb-piece-strip');
  const pieces = listModularPieces(eb.kit, eb.kit !== 'doors');
  pieces.forEach((piece, idx) => {
    strip.appendChild(buildPieceCard(host, piece, idx, statusPill));
  });

  const helpers = el('div', 'eb-helpers');

  const flipBtn = createIconButton('rotate', {
    id: 'eb-flip-btn',
    label: 'Flip',
    shortcut: 'R',
    title: 'Cycle piece attach socket (turn direction or stair up/down)',
    className: 'eb-helper-btn',
    iconSize: 13,
  });
  flipBtn.onclick = () => eb.cycleAttachSocket();

  const lightBtn = createIconButton('flame', {
    id: 'eb-autolight-btn',
    label: 'Auto-Light',
    title: 'Attach an amber brazier point light inside each new room or corridor',
    className: eb.autoLight ? 'eb-helper-btn on' : 'eb-helper-btn',
    iconSize: 13,
  });
  lightBtn.onclick = () => {
    eb.autoLight = !eb.autoLight;
    host.syncUi();
  };

  const overlapBtn = createIconButton('layers', {
    id: 'eb-overlap-btn',
    label: 'Allow Overlap',
    className: eb.allowOverlap ? 'eb-helper-btn on' : 'eb-helper-btn',
    iconSize: 13,
  });
  overlapBtn.onclick = () => {
    eb.allowOverlap = !eb.allowOverlap;
    eb.refresh();
    host.syncUi();
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  const sealBtn = createIconButton('check-circle', {
    id: 'eb-seal-btn',
    label: 'Seal Ends',
    className: 'eb-helper-btn',
    iconSize: 13,
  });
  sealBtn.disabled = eb.openSockets.length === 0;
  sealBtn.onclick = () => eb.sealOpenEnds();

  const backBtn = createIconButton('undo', {
    id: 'eb-back-btn',
    label: 'Step Back',
    className: 'eb-helper-btn',
    iconSize: 13,
  });
  backBtn.disabled = !eb.canStepBack();
  backBtn.onclick = () => eb.stepBackUndo();

  const buildBtn = createIconButton('plus', {
    id: 'eb-build-btn',
    label: 'Build',
    shortcut: 'Enter',
    className: 'eb-helper-btn primary',
    iconSize: 13,
  });
  const curEval = eb.evaluatePiece(eb.previewModelId);
  buildBtn.disabled = !curEval || !curEval.valid;
  buildBtn.onclick = () => eb.commitPiece();

  const closeBtn = createIconButton('x', {
    id: 'eb-close-btn',
    label: 'Close',
    shortcut: 'B',
    className: 'eb-helper-btn',
    iconSize: 13,
  });
  closeBtn.onclick = () => eb.toggle(false);

  helpers.append(flipBtn, lightBtn, overlapBtn, sealBtn, backBtn, buildBtn, closeBtn);
  barEl.append(header, strip, helpers);
}
