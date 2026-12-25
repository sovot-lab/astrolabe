// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionLinkComponent, DocComponent, DocNode, FlatComponent, LightComponent } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { loadUserKitsFromStorage } from '../src/studio/panels/kitsPanel.ts';
import { click, firstNodeId, makeShell } from './support/shellHarness.ts';

const $ = <T extends HTMLElement = HTMLInputElement>(q: string): T => document.querySelector(q) as unknown as T;

function fire(el: HTMLInputElement | HTMLTextAreaElement, value: string, event: 'input' | 'change'): void {
  el.value = value;
  el.dispatchEvent(new Event(event, { bubbles: true }));
}

function addNode(shell: AstrolabeV2Shell, id: string, components: DocComponent[]): void {
  shell.store.addNode({ id, parentId: null, name: id, kind: 'prop', t: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1], components } as unknown as DocNode);
}

function show(shell: AstrolabeV2Shell, id: string): void {
  shell.inspectorOpen = true;
  shell.selectNodes([id]);
  shell.syncUi();
}

function comp<T extends DocComponent>(shell: AstrolabeV2Shell, id: string, kind: T['kind']): T {
  return shell.store.activeDoc.nodes[id]!.components.find((c) => c.kind === kind) as T;
}

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('one light color drag', () => {
  async function dragged(): Promise<AstrolabeV2Shell> {
    const shell = await makeShell();
    addNode(shell, 'lamp', [{ kind: 'light', radius: 8, color: '#111111' }]);
    show(shell, 'lamp');
    const picker = $('#light-color-input');
    for (let i = 0; i < 120; i++) fire(picker, `#0000${(i + 16).toString(16).padStart(2, '0')}`, 'input');
    return shell;
  }

  function expectOneStep(shell: AstrolabeV2Shell): void {
    expect(shell.store.undoLabel).toBe('Set light color on lamp');
    shell.store.undo();
    expect(comp<LightComponent>(shell, 'lamp', 'light').color).toBe('#111111');
  }

  it('is one undo step', async () => {
    const shell = await dragged();
    fire($('#light-color-input'), '#00ff00', 'change');
    expectOneStep(shell);
  });

  it.each([
    ['the field loses focus', () => $('#light-color-input').dispatchEvent(new Event('blur'))],
    ['the pointer goes elsewhere', () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))],
    ['the panel is rebuilt', (shell: AstrolabeV2Shell) => shell.syncUi()],
  ])('ends without a change event when %s', async (_name, leave) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const shell = await dragged();
    const recompile = vi.spyOn(shell as unknown as { recompile: () => Promise<void> }, 'recompile');
    leave(shell);
    // The shell skips recompiles and history commits while a gesture is open.
    expect(recompile).toHaveBeenCalled();
    expectOneStep(shell);
    vi.advanceTimersByTime(20_000);
    expect(localStorage.getItem('astrolabe.v2.autosave')).toContain('lamp');
  });
});

describe('retargeting an action link', () => {
  const link: ActionLinkComponent = {
    kind: 'actionLink', triggerFlag: 6, actionFlag: 0x77, axis: 5, magnitude: 200, duration: 55, lockLevel: 12, targetNodeId: 'door-a',
  };

  async function setup(): Promise<AstrolabeV2Shell> {
    const shell = await makeShell();
    addNode(shell, 'door-a', []);
    addNode(shell, 'door-b', []);
    addNode(shell, 'lever', [link, { ...link, targetNodeId: 'door-b', label: 'second' }]);
    show(shell, 'lever');
    return shell;
  }

  const links = (shell: AstrolabeV2Shell) =>
    shell.store.activeDoc.nodes['lever']!.components.filter((c): c is ActionLinkComponent => c.kind === 'actionLink');

  it('changes only the target through Wire and keeps the other link', async () => {
    const shell = await setup();
    $<HTMLSelectElement>('#action-target-select').value = 'door-b';
    click('action-wire-btn');
    expect(links(shell)).toHaveLength(2);
    expect(links(shell)[0]).toMatchObject({ ...link, targetNodeId: 'door-b' });
    expect(links(shell)[1]!.label).toBe('second');
  });

  it('changes only the target through Pick in 3D', async () => {
    const shell = await setup();
    let picked: (id: string) => void = () => {};
    vi.spyOn(shell, 'startTargetPick').mockImplementation((_label, onPicked) => { picked = onPicked; });
    click('action-pick-target-btn');
    picked('door-b');
    expect(links(shell)).toHaveLength(2);
    expect(links(shell)[0]).toMatchObject({ ...link, targetNodeId: 'door-b' });
  });

  it('shows a stored target that is past the list limit', async () => {
    const shell = await makeShell();
    for (let i = 0; i < 300; i++) addNode(shell, `n${i}`, []);
    addNode(shell, 'lever', [{ ...link, targetNodeId: 'n290' }]);
    show(shell, 'lever');
    expect($<HTMLSelectElement>('#action-target-select').value).toBe('n290');
    expect($('#action-target-note').textContent).toContain('Use Pick in 3D');
  });
});

describe('the QRC script editor', () => {
  it('keeps an unsaved edit across panel switches until it is reverted', async () => {
    const shell = await makeShell();
    shell.inspectorOpen = true;
    shell.inspectorTab = 'files';
    shell.syncUi();
    const original = $<HTMLTextAreaElement>('#qrc-source-editor').value;
    fire($<HTMLTextAreaElement>('#qrc-source-editor'), `${original}\n-- my edit`, 'input');
    click('dock-library-btn');
    shell.selectNodes([firstNodeId(shell)]);
    shell.inspectorTab = 'files';
    shell.syncUi();
    expect($<HTMLTextAreaElement>('#qrc-source-editor').value).toContain('-- my edit');
    click('qrc-reset-override-btn');
    expect($<HTMLTextAreaElement>('#qrc-source-editor').value).not.toContain('-- my edit');
  });
});

describe('saved kits', () => {
  it('keeps both kits when two names give the same id', async () => {
    const shell = await makeShell();
    shell.libraryOpen = true;
    shell.libraryTab = 'kits';
    shell.selectNodes([firstNodeId(shell)]);
    shell.syncUi();
    for (const name of ['Gate Set', 'gate set!']) {
      $('#kit-name-input').value = name;
      click('kit-save-selection-btn');
    }
    expect(loadUserKitsFromStorage().map((k) => [k.id, k.name])).toEqual([
      ['gate-set-2', 'gate set!'],
      ['gate-set', 'Gate Set'],
    ]);
  });
});

describe('the Add Stage menu', () => {
  it('sits outside the element that scrolls the stage pills', async () => {
    const shell = await makeShell();
    click('add-stage-btn');
    const pills = $('.tb-stage-pills');
    expect(pills.querySelector('[data-stage-id]')).not.toBeNull();
    expect(pills.contains($('#stage-add-popover'))).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement?.closest('#stage-add-popover')).not.toBeNull();
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect((document.activeElement as HTMLElement).id).toBe('add-stage-btn');
  });
});

describe('classic fixed-monster markers', () => {
  it.each([15, 16])('reads record %i mobile ids from magnitude alone', async (record) => {
    const shell = await makeShell();
    addNode(shell, 'marker', [{ kind: 'flat', textureArchive: 199, textureRecord: record, magnitude: 1, soundIndex: 2 }]);
    show(shell, 'marker');
    expect($<HTMLSelectElement>('#classic-199-mobile-select').value).toBe('1');
    fire($<HTMLSelectElement>('#classic-199-mobile-select') as unknown as HTMLInputElement, '3', 'change');
    expect(comp<FlatComponent>(shell, 'marker', 'flat')).toMatchObject({ magnitude: 3, soundIndex: 2 });
    click('promote-classic-199-btn');
    expect(comp<Extract<DocComponent, { kind: 'encounter' }>>(shell, 'marker', 'encounter').enemyId).toBe(3);
  });

  it('lists an id that has no name', async () => {
    const shell = await makeShell();
    addNode(shell, 'marker', [{ kind: 'flat', textureArchive: 199, textureRecord: 16, magnitude: 99 }]);
    show(shell, 'marker');
    expect($<HTMLSelectElement>('#classic-199-mobile-select').value).toBe('99');
  });
});
