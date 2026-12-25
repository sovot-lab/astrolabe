// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { firstNodeId, makeShell } from './support/shellHarness.ts';

beforeEach(() => localStorage.clear());

type Shell = Awaited<ReturnType<typeof makeShell>>;

function press(key: string, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}
const count = (shell: Shell) => Object.keys(shell.store.activeDoc.nodes).length;

/** A shell with one edit to undo, a selection, and a filled clipboard. */
async function prepared() {
  const shell = await makeShell();
  const id = shell.store.activeDoc.rootOrder.at(-1)!;
  shell.selectNodes([id]);
  shell.copySelection();
  shell.store.updateNode(firstNodeId(shell), { name: 'Edited' });
  return shell;
}
const edited = (shell: Shell) => shell.store.activeDoc.nodes[firstNodeId(shell)]!.name === 'Edited';

describe('shortcuts that edit the project stay off behind modals and in Walk Mode', () => {
  it.each(['aboutModalOpen', 'startModalOpen', 'flowGraphOpen'] as const)('%s', async (flag) => {
    const shell = await prepared();
    shell[flag] = true;
    shell.syncUi();
    const before = count(shell);
    for (const key of ['v', 'd', 'l', 'z', 'y']) press(key);
    expect(count(shell)).toBe(before);
    expect(edited(shell)).toBe(true);
    expect(press('d').defaultPrevented).toBe(true);
    expect(press('k').defaultPrevented).toBe(true);
    expect(shell.paletteOpen).toBe(true);
  });

  it('Walk Mode', async () => {
    const shell = await prepared();
    shell.toggleWalkMode();
    expect(shell.renderer.walkMode).toBe(true);
    const before = count(shell);
    for (const key of ['v', 'd', 'l', 'z']) press(key);
    expect(count(shell)).toBe(before);
    expect(edited(shell)).toBe(true);
  });
});

describe('history shortcuts work while a non-text control has focus', () => {
  const focused = (tag: 'input' | 'select' | 'textarea', type?: string) => {
    const control = document.createElement(tag);
    if (type) control.setAttribute('type', type);
    document.body.appendChild(control);
    control.focus();
    return control;
  };

  it.each([['input', 'checkbox'], ['input', 'range'], ['input', 'color'], ['select', undefined]] as const)('%s %s', async (tag, type) => {
    const shell = await prepared();
    press('z', focused(tag, type));
    expect(edited(shell)).toBe(false);
  });

  it.each([['input', 'text'], ['input', 'number'], ['input', 'search'], ['textarea', undefined]] as const)('leaves %s %s alone', async (tag, type) => {
    const shell = await prepared();
    const event = press('z', focused(tag, type));
    expect(edited(shell)).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });

  it('keeps plain hotkeys off on a checkbox', async () => {
    const shell = await prepared();
    const open = shell.libraryOpen;
    focused('input', 'checkbox').dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
    expect(shell.libraryOpen).toBe(open);
  });
});
