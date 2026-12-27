import { copyText } from '../app/copyText.ts';
import { el } from '../app/dom.ts';
import { syncFocusTrap } from '../app/focusTrap.ts';
import type { StudioPanelHost } from './types.ts';

const dec = new TextDecoder('utf-8', { fatal: true });

/** Null for bytes that are not text. */
function decodeText(bytes: Uint8Array): string | null {
  try {
    const text = dec.decode(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

/** Renders a read-only JSON/text preview modal for any compiled target output file. */
export function renderArtifactModal(host: StudioPanelHost, modalEl: HTMLElement): void {
  const path = host.artifactPreviewPath;
  if (!path || !host.compileResult) {
    modalEl.hidden = true;
    syncFocusTrap(modalEl, false);
    return;
  }
  const file = host.compileResult.files.find((f) => f.path === path);
  if (!file) {
    // The keyboard guard reads this path, so a preview that cannot show must not stay open.
    host.artifactPreviewPath = null;
    modalEl.hidden = true;
    syncFocusTrap(modalEl, false);
    return;
  }

  modalEl.hidden = false;
  modalEl.replaceChildren();

  const card = el('div', 'artifact-modal-card');
  const head = el('div', 'palette-head');
  const title = el('span', 'drawer-head-title artifact-head-title', file.path);
  title.title = file.path;
  const meta = el('div', 'artifact-meta-group');
  meta.append(
    el('span', 'artifact-meta-badge', `${file.bytes.byteLength} B`),
    el('span', 'artifact-meta-badge', file.mime),
  );

  const btnGroup = el('div', 'pin-btn-row artifact-btn-row');
  const copyBtn = document.createElement('button');
  copyBtn.id = 'artifact-copy-btn';
  copyBtn.className = 'solid';
  copyBtn.textContent = 'Copy';

  const closeBtn = document.createElement('button');
  closeBtn.id = 'artifact-close-btn';
  closeBtn.className = 'solid';
  closeBtn.textContent = 'Close';
  closeBtn.onclick = () => host.closeArtifactPreview();
  btnGroup.append(copyBtn, closeBtn);
  head.append(title, meta, btnGroup);

  const raw = decodeText(file.bytes);
  let decodedText = raw ?? `[Binary payload: ${file.bytes.byteLength} bytes]`;
  if (raw !== null && file.mime.includes('json')) {
    try {
      decodedText = JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      // Malformed JSON is still text.
    }
  }
  copyBtn.disabled = raw === null;
  const clipped = decodedText.length > 36000 ? `${decodedText.slice(0, 36000)}\n... (truncated for preview)` : decodedText;
  copyBtn.onclick = () => void copyText(host, decodedText, `Copied ${file.path}`);

  const pre = document.createElement('pre');
  pre.id = 'artifact-preview-pre';
  pre.className = 'artifact-preview-pre';
  pre.textContent = clipped;

  const ledgerEntries = host.compileResult.ledger.filter((e) => e.outputPaths.includes(file.path));
  card.append(head);
  if (ledgerEntries.length > 0) {
    const count = ledgerEntries.length;
    const summary = el(
      'div',
      'lens-diff',
      count === 1 ? '1 scene item writes to this file.' : `${count} scene items write to this file.`,
    );
    card.appendChild(summary);
  }
  card.appendChild(pre);
  modalEl.appendChild(card);

  modalEl.onclick = (e) => {
    if (e.target === modalEl) host.closeArtifactPreview();
  };
  syncFocusTrap(modalEl, true, {
    initialSelector: '#artifact-close-btn',
    role: 'dialog',
    ariaLabel: `Artifact Preview: ${file.path}`,
    onEscape: () => host.closeArtifactPreview(),
  });
}
