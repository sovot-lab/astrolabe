// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocNode } from '@astrolabe/core';
import type { AstrolabeV2Shell } from '../src/studio/app/shell.ts';
import { AssetSource } from '../src/studio/assetSource.ts';
import { makeShell } from './support/shellHarness.ts';

AssetSource.prototype.getTextureThumbnailUrl = async () => '';
beforeEach(() => localStorage.clear());

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
const $ = (q: string): HTMLInputElement => {
  const found = document.querySelector<HTMLInputElement>(q);
  if (!found) throw new Error(`No element ${q}`);
  return found;
};
const send = (target: Element | Window, type: string, extra = {}): boolean => target.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { button: 0, buttons: 1, ...extra }));

/** The browser's order for a press on `next` while `edited` holds typed text. */
async function pressAwayFrom(edited: HTMLInputElement, next: HTMLElement): Promise<void> {
  send(next, 'pointerdown');
  send(next, 'mousedown');
  await Promise.resolve();
  edited.blur();
  send(edited, 'change');
  if (next.isConnected) next.focus();
}

function release(target: HTMLElement): void {
  send(target, 'pointerup', { buttons: 0 });
  send(target, 'mouseup', { buttons: 0 });
  if (target.isConnected) target.click();
}

async function editing(): Promise<AstrolabeV2Shell> {
  const shell = await makeShell();
  shell.store.addNode({ id: 'crate', parentId: null, name: 'crate', kind: 'prim', t: [1, 0, 2], r: [0, 0, 0], s: [1, 1, 1], components: [] } as DocNode);
  shell.inspectorOpen = true;
  shell.inspectorTab = 'props';
  shell.selectNodes(['crate']);
  return shell;
}

describe('a press that commits another field', () => {
  it('leaves focus in the clicked field', async () => {
    await editing();
    const x = $('#overworld-pixel-x');
    x.focus();
    x.value = '77';
    send(x, 'input');
    const y = $('#overworld-pixel-y');
    await pressAwayFrom(x, y);
    release(y);
    await tick();
    expect($('#overworld-pixel-x').value).toBe('77');
    expect(document.activeElement).toBe($('#overworld-pixel-y'));
  });

  it('still clicks the pressed button once', async () => {
    const shell = await editing();
    shell.selectNodes([]);
    shell.syncUi();
    const name = $('[data-accordion-id="stage-env"] input[type="text"]');
    name.focus();
    name.value = 'Lower Halls';
    send(name, 'input');
    const button = $('#asset-mode-toggle');
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    await pressAwayFrom(name, button);
    release(button);
    expect(clicked).toHaveBeenCalledTimes(1);
    await tick();
    expect(shell.store.currentStage.name).toBe('Lower Halls');
    expect(button.isConnected).toBe(false);
  });

  it('does not hold the panels back once the pointer is up, canceled, or gone', async () => {
    const shell = await editing();
    for (const end of ['pointerup', 'pointercancel', 'pointermove', 'blur'] as const) {
      const x = $('label[title="Position X (m)"] input');
      send(x, 'pointerdown');
      shell.syncUi();
      expect(x.isConnected, end).toBe(true);
      send(end === 'blur' ? window : x, end, { buttons: 0 });
      await tick();
      expect(x.isConnected, end).toBe(false);
    }
  });

  it('keeps focus on a target field focused directly when the previous field commits', async () => {
    await editing();
    const x = $('#overworld-pixel-x');
    x.focus();
    x.value = '42';
    send(x, 'input');
    const y = $('#overworld-pixel-y');
    x.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: y }));
    send(x, 'change');
    if (y.isConnected) y.focus();
    await tick();
    expect($('#overworld-pixel-x').value).toBe('42');
    expect(document.activeElement).toBe($('#overworld-pixel-y'));
  });
});

describe('the Walk Mode bar', () => {
  async function walking(): Promise<AstrolabeV2Shell> {
    const shell = await makeShell();
    shell.toggleWalkMode();
    return shell;
  }

  it('keeps a pressed button while health changes, and catches up after the release', async () => {
    const shell = await walking();
    const fly = $('#walk-fly-toggle');
    send(fly, 'pointerdown');
    shell.renderer.walkRuntime.sim.playerHp -= 10;
    shell.syncUi();
    expect(fly.isConnected).toBe(true);
    release(fly);
    expect(shell.renderer.walkRuntime.flyMode).toBe(true);
    await tick();
    expect($('#walk-player-hp').textContent).toMatch(/^HP 90\//);
  });

  it('answers walk keys while the volume slider has focus, and leaves the arrow keys to it', async () => {
    const shell = await walking();
    const press = (code: string, key: string): Event => {
      const slider = $('#walk-audio-volume');
      slider.focus();
      const e = new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true });
      slider.dispatchEvent(e);
      return e;
    };
    press('KeyN', 'n');
    expect(shell.renderer.walkRuntime.flyMode).toBe(true);
    expect(press('ArrowLeft', 'ArrowLeft').defaultPrevented).toBe(false);
    press('KeyF', 'f');
    expect(shell.renderer.walkMode).toBe(false);
  });
});
