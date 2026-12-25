import {
  generateDfuQrcQuest,
  validateDfuQrcSource,
  type DfuQrcDiagnostic,
  type DfuQrcValidationResult,
} from '@astrolabe/targets';
import { el } from '../app/dom.ts';
import { createAccordionSection } from './accordion.ts';
import type { StudioPanelHost } from './types.ts';

function formatDiagnosticLine(diag: DfuQrcDiagnostic): string {
  return `L${diag.line} [${diag.code}]: ${diag.message}`;
}

/** Unsaved script edits per stage, with the override each one was typed against. */
const drafts = new WeakMap<StudioPanelHost, Map<string, { against: string | undefined; source: string }>>();

/** The generated script each override was saved against, keyed like the drafts. */
const savedOverrideBaselines = new Map<string, string>();

function isOverrideStale(stageKey: string, generatedSource: string, overrideText: string): boolean {
  const baseline = savedOverrideBaselines.get(stageKey);
  if (baseline !== undefined) return baseline !== generatedSource;
  const genSyms = new Set([...generatedSource.matchAll(/^(?:Item|Foe|Person)\s+(_[A-Za-z0-9]+_)\b/gm)].map((m) => m[1]!));
  if (genSyms.size === 0) return false;
  for (const sym of genSyms) {
    if (!overrideText.includes(sym)) return true;
  }
  return false;
}

/** Builds the DFU QRC quest script editor and validator accordion for the Outputs tab. */
export function buildDfuQrcEditorSection(host: StudioPanelHost): HTMLElement {
  const doc = host.store.activeDoc;
  const generated = generateDfuQrcQuest(doc);
  const isOverridden = doc.qrcOverride !== undefined && doc.qrcOverride.trim() !== '';
  const stored = isOverridden ? doc.qrcOverride! : generated.source;
  const hostDrafts = drafts.get(host) ?? new Map<string, { against: string | undefined; source: string }>();
  drafts.set(host, hostDrafts);
  const draftKey = `${doc.id}|${host.store.currentStageId}`;
  const kept = hostDrafts.get(draftKey);
  let draftSource = kept && kept.against === doc.qrcOverride ? kept.source : stored;
  const staleWarning = isOverridden && isOverrideStale(draftKey, generated.source, doc.qrcOverride!);

  const { section, body } = createAccordionSection(
    'dfu-qrc-editor',
    'DFU QRC Quest Script',
    'scroll',
    {
      badge: isOverridden ? (staleWarning ? 'Override (Stale)' : 'Override') : 'Auto',
      className: host.target === 'dfu' ? 'qrc-section is-dfu-target' : 'qrc-section',
    },
  );

  const metaRow = el('div', 'qrc-meta-row');
  const statusPill = el('span', 'qrc-status-pill');
  statusPill.id = 'qrc-status-pill';
  statusPill.setAttribute('role', 'status');

  const pathEl = el('span', 'qrc-path', generated.filePath);
  pathEl.title = generated.filePath;
  metaRow.append(statusPill, pathEl);

  const staleBanner = staleWarning
    ? el('div', 'qrc-diag-row is-warn', 'Override may be out of sync with recent scene edits.')
    : null;
  if (staleBanner) staleBanner.id = 'qrc-stale-warning';

  const editor = document.createElement('textarea');
  editor.id = 'qrc-source-editor';
  editor.className = 'qrc-editor';
  editor.rows = 12;
  editor.spellcheck = false;
  editor.wrap = 'off';
  editor.setAttribute('aria-label', 'DFU QRC quest script source');
  editor.value = draftSource;

  const actionsRow = el('div', 'qrc-actions');

  const validateBtn = document.createElement('button');
  validateBtn.type = 'button';
  validateBtn.id = 'qrc-validate-btn';
  validateBtn.className = 'solid';
  validateBtn.textContent = 'Validate';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.id = 'qrc-save-override-btn';
  saveBtn.className = 'solid teal-on';
  saveBtn.textContent = 'Save Override';

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.id = 'qrc-reset-override-btn';
  resetBtn.className = 'solid danger-btn';
  resetBtn.textContent = 'Revert Auto';
  resetBtn.disabled = !isOverridden && draftSource === stored;

  actionsRow.append(validateBtn, saveBtn, resetBtn);

  const symbolsBar = el('div', 'qrc-symbols');
  symbolsBar.id = 'qrc-symbols-summary';

  const diagList = el('div', 'qrc-diagnostics');
  diagList.id = 'qrc-diagnostics-list';

  const applyValidation = (res: DfuQrcValidationResult): void => {
    const errCount = res.errors.length;
    const warnCount = res.warnings.length;
    statusPill.classList.remove('is-valid', 'is-warn', 'is-error');
    if (errCount > 0) {
      statusPill.classList.add('is-error');
      statusPill.textContent = `${errCount} error(s)`;
    } else if (warnCount > 0) {
      statusPill.classList.add('is-warn');
      statusPill.textContent = 'Valid QRC';
    } else {
      statusPill.classList.add('is-valid');
      statusPill.textContent = 'Valid QRC';
    }

    symbolsBar.replaceChildren(
      el('span', 'qrc-symbol-chip', `Messages: ${res.symbols.messages.length}`),
      el('span', 'qrc-symbol-chip', `Variables: ${res.symbols.variables.length}`),
      el('span', 'qrc-symbol-chip', `Tasks: ${res.symbols.tasks.length}`),
    );

    diagList.replaceChildren();
    if (errCount === 0 && warnCount === 0) {
      diagList.appendChild(el('div', 'qrc-diag-empty', 'No syntax or symbol issues.'));
      return;
    }
    for (const err of res.errors) {
      diagList.appendChild(el('div', 'qrc-diag-row is-error', formatDiagnosticLine(err)));
    }
    for (const warn of res.warnings) {
      diagList.appendChild(el('div', 'qrc-diag-row is-warn', formatDiagnosticLine(warn)));
    }
  };

  editor.oninput = () => {
    draftSource = editor.value;
    if (draftSource === stored) hostDrafts.delete(draftKey);
    else hostDrafts.set(draftKey, { against: doc.qrcOverride, source: draftSource });
    resetBtn.disabled = !isOverridden && draftSource === stored;
    applyValidation(validateDfuQrcSource(draftSource));
  };

  validateBtn.onclick = () => {
    draftSource = editor.value;
    applyValidation(validateDfuQrcSource(draftSource));
  };

  saveBtn.onclick = () => {
    draftSource = editor.value;
    savedOverrideBaselines.set(draftKey, generated.source);
    hostDrafts.delete(draftKey);
    host.setQrcOverride(draftSource);
  };

  resetBtn.onclick = () => {
    savedOverrideBaselines.delete(draftKey);
    hostDrafts.delete(draftKey);
    host.setQrcOverride(undefined);
  };

  applyValidation(validateDfuQrcSource(draftSource));

  const note = el(
    'div',
    'insp-note qrc-note',
    'AstrolabeScripts/*.json exports remain strictly inert JSON read by the static audited AstrolabeRuntime DFU companion mod.',
  );

  if (staleBanner) body.append(metaRow, staleBanner, editor, actionsRow, symbolsBar, diagList, note);
  else body.append(metaRow, editor, actionsRow, symbolsBar, diagList, note);
  return section;
}
