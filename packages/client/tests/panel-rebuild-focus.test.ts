// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocNode, ScenarioBeatComponent } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { click, makeShell } from './support/shellHarness.ts';

const $ = <T extends HTMLElement = HTMLInputElement>(q: string): T => document.querySelector(q) as unknown as T;
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function beatNode(shell: AstrolabeV2Shell): DocNode {
  return Object.values(shell.store.activeDoc.nodes).find((n) => n.components.some((c) => c.kind === 'scenarioBeat'))!;
}

function beatTitle(shell: AstrolabeV2Shell, id: string): string {
  return shell.store.activeDoc.nodes[id]!.components.find((c): c is ScenarioBeatComponent => c.kind === 'scenarioBeat')!.title;
}

function type(field: HTMLInputElement, value: string): void {
  field.focus();
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function agentEdit(shell: AstrolabeV2Shell, skip: string): void {
  const other = Object.values(shell.store.activeDoc.nodes).find((n) => n.id !== skip)!;
  shell.store.updateNode(other.id, { name: 'Agent renamed' }, 'agent rename', { origin: 'agent' });
  shell.syncUi();
}

async function editingBeat(): Promise<{ shell: AstrolabeV2Shell; id: string }> {
  const shell = await makeShell();
  const id = beatNode(shell).id;
  shell.inspectorOpen = true;
  shell.selectNodes([id]);
  shell.syncUi();
  return { shell, id };
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('drafts survive a background UI sync', () => {
  it('keeps the typed text and caret, then commits it when the field is left', async () => {
    const { shell, id } = await editingBeat();
    type($('#beat-title-input'), 'A long line');
    $('#beat-title-input').setSelectionRange(2, 6);
    agentEdit(shell, id);
    const field = $('#beat-title-input');
    expect(field.value).toBe('A long line');
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 6]);
    field.blur();
    expect(beatTitle(shell, id)).toBe('A long line');
  });

  it('does not move a draft to another object', async () => {
    const { shell, id } = await editingBeat();
    type($('#beat-title-input'), 'Only for the first node');
    const copy = shell.store.duplicateNode(id)!;
    shell.selectNodes([copy]);
    shell.syncUi();
    expect($('#beat-title-input').value).not.toBe('Only for the first node');
  });

  it('keeps the command palette query and its matches', async () => {
    const shell = await makeShell();
    shell.paletteOpen = true;
    shell.syncUi();
    await tick();
    type($('#palette-search-input'), 'pede');
    const count = document.querySelectorAll('[data-palette-node]').length;
    agentEdit(shell, '');
    expect($('#palette-search-input').value).toBe('pede');
    expect(document.activeElement).toBe($('#palette-search-input'));
    expect(document.querySelectorAll('[data-palette-node]').length).toBe(count);
  });

  it('waits for an IME composition to end before rebuilding', async () => {
    const { shell, id } = await editingBeat();
    const field = $('#beat-title-input');
    type(field, 'ni');
    field.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    agentEdit(shell, id);
    expect(field.isConnected).toBe(true);
    field.dispatchEvent(new Event('compositionend', { bubbles: true }));
    await tick();
    expect(field.isConnected).toBe(false);
    expect($('#beat-title-input').value).toBe('ni');
  });
});

describe('Ctrl+S commits the field being typed in', () => {
  it('commits once and saves the new text', async () => {
    const { shell, id } = await editingBeat();
    const saved: string[] = [];
    vi.spyOn(shell, 'triggerExport').mockImplementation(async () => { saved.push(beatTitle(shell, id)); });
    const updates = vi.spyOn(shell.store, 'updateNode');
    type($('#beat-title-input'), 'My new long text');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }));
    expect(saved).toEqual(['My new long text']);
    expect(updates).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe($('#beat-title-input'));
  });

  it('commits a textarea that applies on change', async () => {
    const { shell } = await editingBeat();
    vi.spyOn(shell, 'triggerExport').mockImplementation(async () => {});
    const area = document.createElement('textarea');
    const changes: string[] = [];
    area.onchange = () => changes.push(area.value);
    document.body.appendChild(area);
    type(area as unknown as HTMLInputElement, 'two\nlines');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }));
    expect(changes).toEqual(['two\nlines']);
  });
});

describe('open popovers leave focus where the user put it', () => {
  async function openOverlay(): Promise<{ shell: AstrolabeV2Shell; id: string }> {
    const opened = await editingBeat();
    // The View tray stays open across shells in one file.
    if (!document.getElementById('overlay-filters-btn')) click('dock-viewport-btn');
    click('overlay-filters-btn');
    await tick();
    expect(document.activeElement?.closest('#overlay-filter-popover')).not.toBeNull();
    return opened;
  }

  it('does not take focus from the inspector on a sync', async () => {
    const { shell, id } = await openOverlay();
    type($('#beat-title-input'), 'Still typing');
    agentEdit(shell, id);
    await tick();
    expect(document.activeElement).toBe($('#beat-title-input'));
  });

  it('keeps focus on the toggled control and returns it to the opener on Escape', async () => {
    await openOverlay();
    const contrast = $('#a11y-high-contrast');
    contrast.focus();
    contrast.checked = true;
    contrast.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    expect((document.activeElement as HTMLElement).id).toBe('a11y-high-contrast');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await tick();
    expect((document.activeElement as HTMLElement).id).toBe('overlay-filters-btn');
  });
});

describe('the flow graph keeps keyboard focus', () => {
  it('stays on the activated filter and node, and exposes its nodes', async () => {
    const shell = await makeShell();
    shell.toggleFlowGraph(true);
    await tick();
    const chip = document.querySelectorAll<HTMLButtonElement>('.flow-filter-chip')[0]!;
    const filter = chip.dataset.flowFilter!;
    chip.focus();
    chip.click();
    expect((document.activeElement as HTMLElement).dataset.flowFilter).toBe(filter);
    const node = document.querySelector<HTMLElement>('#flow-graph-svg [data-node-id][tabindex="0"]')!;
    const nodeId = node.getAttribute('data-node-id');
    node.focus();
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(document.activeElement?.getAttribute('data-node-id')).toBe(nodeId);
    expect(document.getElementById('flow-graph-svg')!.getAttribute('role')).toBe('group');
  });
});
