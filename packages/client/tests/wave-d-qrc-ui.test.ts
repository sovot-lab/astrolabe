// @vitest-environment happy-dom
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import type { DfuQrcValidationResult, TargetId } from '@astrolabe/targets';

vi.mock('@astrolabe/targets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@astrolabe/targets')>();
  return {
    ...actual,
    validateDfuQrcSource: vi.fn(actual.validateDfuQrcSource),
  };
});

import * as targets from '@astrolabe/targets';
import { renderInspectorPanel } from '../src/studio/panels/inspectorPanel.ts';
import type { StudioPanelHost } from '../src/studio/panels/types.ts';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTsFiles(full));
    else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function createInspectorHarness(target: TargetId = 'dfu') {
  const store = new ProjectStore(createTwoRoomCryptFixture());
  const toasts: string[] = [];
  const inspectorEl = document.createElement('div');
  const setOverrideSpy = vi.fn((source?: string) => {
    store.setQrcOverride(source);
    const cleared = source === undefined || source.trim() === '';
    host.syncUi();
    host.showToast(cleared ? 'Reverted DFU QRC quest to auto' : 'Saved DFU QRC override');
  });

  const host = {
    store,
    target,
    compileResult: {
      target,
      files: [{ path: 'Handoff/dfu-scenario-quest.txt', bytes: new Uint8Array([65, 66]) }],
      diagnostics: [],
      summary: { runtimeRequiredCount: 0 },
    },
    selectedNodeId: null,
    selectedNodeIds: new Set<string>(),
    inspectorOpen: true,
    inspectorTab: 'files' as const,
    openArtifactPreview: vi.fn(),
    showToast: (msg: string) => toasts.push(msg),
    syncUi: () => renderInspectorPanel(host, inspectorEl),
    setQrcOverride: setOverrideSpy,
  } as unknown as StudioPanelHost;

  renderInspectorPanel(host, inspectorEl);
  return { store, host, inspectorEl, toasts, setOverrideSpy };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave D: DFU QRC quest editor panel and hygiene budgets', () => {
  it('renders auto-generated QRC quest in Outputs tab with Auto badge and inert JSON note', () => {
    const { store, inspectorEl } = createInspectorHarness('dfu');
    const generated = targets.generateDfuQrcQuest(store.activeDoc);

    const accs = Array.from(inspectorEl.querySelectorAll('[data-accordion-id]')).map((n) =>
      n.getAttribute('data-accordion-id'),
    );
    expect(accs).toContain('target-output');
    expect(accs).toContain('dfu-qrc-editor');
    expect(accs.indexOf('dfu-qrc-editor')).toBeGreaterThan(accs.indexOf('target-output'));

    const qrcSection = inspectorEl.querySelector('[data-accordion-id="dfu-qrc-editor"]');
    expect(qrcSection?.classList.contains('is-dfu-target')).toBe(true);
    expect(qrcSection?.querySelector('.insp-acc-badge')?.textContent).toBe('Auto');

    const editor = inspectorEl.querySelector('#qrc-source-editor') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    expect(editor.value).toBe(generated.source);

    const statusPill = inspectorEl.querySelector('#qrc-status-pill');
    expect(statusPill?.textContent).toBe('Valid QRC');
    expect(statusPill?.classList.contains('is-valid')).toBe(true);

    const resetBtn = inspectorEl.querySelector('#qrc-reset-override-btn') as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(true);

    const symbols = inspectorEl.querySelector('#qrc-symbols-summary')?.textContent ?? '';
    expect(symbols).toContain('Messages:');
    expect(symbols).toContain('Variables:');
    expect(symbols).toContain('Tasks:');

    const note = inspectorEl.querySelector('.qrc-note')?.textContent ?? '';
    expect(note).toContain('AstrolabeScripts/*.json');
    expect(note).toContain('AstrolabeRuntime');
  });

  it('keeps the DFU QRC section visible on non-DFU targets without the DFU target highlight', () => {
    const { inspectorEl } = createInspectorHarness('dfo');
    const qrcSection = inspectorEl.querySelector('[data-accordion-id="dfu-qrc-editor"]');
    expect(qrcSection).not.toBeNull();
    expect(qrcSection?.classList.contains('is-dfu-target')).toBe(false);
  });

  it('renders live line-numbered validation errors and warnings and preserves draft edits across Validate clicks', () => {
    const { inspectorEl } = createInspectorHarness('dfu');
    const editor = inspectorEl.querySelector('#qrc-source-editor') as HTMLTextAreaElement;
    const validateBtn = inspectorEl.querySelector('#qrc-validate-btn') as HTMLButtonElement;
    const statusPill = inspectorEl.querySelector('#qrc-status-pill') as HTMLElement;
    const diagList = inspectorEl.querySelector('#qrc-diagnostics-list') as HTMLElement;
    const symbolsBar = inspectorEl.querySelector('#qrc-symbols-summary') as HTMLElement;

    const brokenSource = 'Quest: bad-id!\nQBN:\n_entry_ task:\n  say 1099\n';
    const mockResult: DfuQrcValidationResult = {
      ok: false,
      errors: [
        { severity: 'error', line: 1, code: 'QRC001', message: 'Invalid Quest ID' },
        { severity: 'error', line: 4, code: 'QRC007', message: 'Undefined message 1099' },
      ],
      warnings: [
        { severity: 'warn', line: 3, code: 'QRC009', message: 'Empty trigger clause' },
      ],
      symbols: { messages: [1000], variables: ['_dungeon_'], tasks: ['_entry_'] },
    };
    const mockedValidate = vi.mocked(targets.validateDfuQrcSource);
    mockedValidate.mockReturnValueOnce(mockResult);

    editor.value = brokenSource;
    validateBtn.click();

    expect(mockedValidate).toHaveBeenCalledWith(brokenSource);
    expect(editor.value).toBe(brokenSource);
    expect(statusPill.textContent).toBe('2 error(s)');
    expect(statusPill.classList.contains('is-error')).toBe(true);

    const rows = Array.from(diagList.querySelectorAll('.qrc-diag-row'));
    expect(rows.length).toBe(3);
    expect(rows[0]?.textContent).toBe('L1 [QRC001]: Invalid Quest ID');
    expect(rows[0]?.classList.contains('is-error')).toBe(true);
    expect(rows[1]?.textContent).toBe('L4 [QRC007]: Undefined message 1099');
    expect(rows[2]?.textContent).toBe('L3 [QRC009]: Empty trigger clause');
    expect(rows[2]?.classList.contains('is-warn')).toBe(true);

    expect(symbolsBar.textContent).toContain('Messages: 1');
    expect(symbolsBar.textContent).toContain('Variables: 1');
    expect(symbolsBar.textContent).toContain('Tasks: 1');
  });

  it('saves an override into ProjectStore and reverts back to auto quest script cleanly', () => {
    const { store, inspectorEl, toasts, setOverrideSpy } = createInspectorHarness('dfu');
    const autoSource = targets.generateDfuQrcQuest(store.activeDoc).source;
    const customSource = 'Quest: CUSTOM01\nDisplayName: Custom Quest\nQRC:\nQBN:\n';

    const editor = inspectorEl.querySelector('#qrc-source-editor') as HTMLTextAreaElement;
    const saveBtn = inspectorEl.querySelector('#qrc-save-override-btn') as HTMLButtonElement;
    editor.value = customSource;
    saveBtn.click();

    expect(setOverrideSpy).toHaveBeenCalledWith(customSource);
    expect(store.activeDoc.qrcOverride).toBe(customSource);
    expect(toasts.at(-1)).toBe('Saved DFU QRC override');

    const sectionAfterSave = inspectorEl.querySelector('[data-accordion-id="dfu-qrc-editor"]');
    expect(sectionAfterSave?.querySelector('.insp-acc-badge')?.textContent).toBe('Override');
    expect((inspectorEl.querySelector('#qrc-source-editor') as HTMLTextAreaElement).value).toBe(customSource);

    const resetBtn = inspectorEl.querySelector('#qrc-reset-override-btn') as HTMLButtonElement;
    expect(resetBtn.disabled).toBe(false);
    resetBtn.click();

    expect(setOverrideSpy).toHaveBeenLastCalledWith(undefined);
    expect(store.activeDoc.qrcOverride).toBeUndefined();
    expect(toasts.at(-1)).toBe('Reverted DFU QRC quest to auto');

    const sectionAfterReset = inspectorEl.querySelector('[data-accordion-id="dfu-qrc-editor"]');
    expect(sectionAfterReset?.querySelector('.insp-acc-badge')?.textContent).toBe('Auto');
    expect((inspectorEl.querySelector('#qrc-source-editor') as HTMLTextAreaElement).value).toBe(autoSource);
    expect((inspectorEl.querySelector('#qrc-reset-override-btn') as HTMLButtonElement).disabled).toBe(true);

    // Undo restores the saved override undoably via ProjectStore.
    expect(store.undo()).toBe(true);
    expect(store.activeDoc.qrcOverride).toBe(customSource);
  });

  it('enforces zero innerHTML and LOC budgets across studio', () => {
    const protoDir = path.resolve(__dirname, '../src/studio');
    const files = collectTsFiles(protoDir);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, `innerHTML found in ${file}`).not.toMatch(/innerHTML/);
      const lineCount = text.split(/\r?\n/).length;
      expect(lineCount, `${file} exceeds 1200 LOC`).toBeLessThanOrEqual(1200);
    }

    const shellPath = path.resolve(protoDir, 'app/shell.ts');
    const shellLines = fs.readFileSync(shellPath, 'utf8').split(/\r?\n/).length;
    expect(shellLines).toBeLessThanOrEqual(920);
  });
});
