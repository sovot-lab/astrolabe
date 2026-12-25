// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';

/** What is selected on the page. A number input has no selection range, so the page text is all a browser reports. */
let selected: { field: HTMLInputElement; text: string } | null = null;
const selectedText = (): string => (selected?.field.isConnected && selected.field === document.activeElement ? selected.text : '');

beforeEach(() => {
  localStorage.clear();
  selected = null;
  vi.spyOn(HTMLInputElement.prototype, 'select').mockImplementation(function (this: HTMLInputElement) {
    selected = { field: this, text: this.value };
  });
  vi.spyOn(document, 'getSelection').mockImplementation(() => ({ toString: selectedText }) as Selection);
});
afterEach(() => vi.restoreAllMocks());

const pixelX = (): HTMLInputElement => document.querySelector<HTMLInputElement>('#overworld-pixel-x')!;

/** Types one digit the way a browser does: it replaces the selection, or goes at the end. */
function typeDigit(digit: string): string {
  const field = document.activeElement as HTMLInputElement;
  const text = selectedText();
  field.value = text ? field.value.replace(text, digit) : field.value + digit;
  return field.value;
}

/** Focuses Pixel X with the value 15, selects `text` in it, and lets an agent edit rebuild the panel. */
async function rebuildWithSelection(text: string): Promise<void> {
  const shell = await makeShell();
  const node = (id: string): DocNode => ({ id, parentId: null, name: id, kind: 'prim', t: [1, 0, 2], r: [0, 0, 0], s: [1, 1, 1], components: [] }) as DocNode;
  shell.store.addNode(node('crate'));
  shell.store.addNode(node('barrel'));
  shell.updateOverworldSlot({ pixelX: 15 });
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  shell.selectNodes(['crate']);
  const before = pixelX();
  before.focus();
  selected = text ? { field: before, text } : null;
  shell.store.updateNode('barrel', { name: 'keg' }, 'Rename', { origin: 'agent' });
  shell.syncUi();
  expect(before.isConnected).toBe(false);
  expect(document.activeElement).toBe(pixelX());
}

describe('a number field rebuilt by an agent edit', () => {
  it('keeps a fully selected number selected, so typing replaces it', async () => {
    await rebuildWithSelection('15');
    expect(typeDigit('7')).toBe('7');
  });

  it('selects nothing when nothing or only a part was selected', async () => {
    await rebuildWithSelection('');
    expect(selectedText()).toBe('');
    await rebuildWithSelection('5');
    expect(selectedText()).toBe('');
  });
});
