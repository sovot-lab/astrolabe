// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setTexturePackMenuOpen } from '../src/studio/panels/texturePackMenu.ts';
import { click, makeShell } from './support/shellHarness.ts';

beforeEach(() => localStorage.clear());
afterEach(() => setTexturePackMenuOpen(false));

const escape = (): void => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

it('the fork menu keeps focus when nearby forks arrive, and Escape closes it', async () => {
  const shell = await makeShell();
  let arrive = (): void => {};
  vi.spyOn(shell.assets.forks, 'refreshNearby').mockReturnValue(new Promise<void>((done) => (arrive = done)) as never);
  document.getElementById('add-fork-btn')!.focus();
  click('add-fork-btn');
  await Promise.resolve();
  const menu = () => document.getElementById('fork-add-popover');
  menu()!.querySelector<HTMLElement>('button')!.focus();
  arrive();
  await new Promise((r) => setTimeout(r, 0));
  expect(menu()!.contains(document.activeElement)).toBe(true);
  escape();
  expect(menu()).toBeNull();
});

it('the Textures menu keeps focus when the focused pack is removed, and Escape closes it', async () => {
  const shell = await makeShell();
  const manager = shell.assets.texturePacks;
  const base = manager.getState();
  const pack = { id: 'p1', label: 'Pack', priority: 1, enabled: true, active: true, source: 'user', kind: 'loose' };
  let packs = [pack];
  vi.spyOn(manager, 'getState').mockImplementation(() => ({ ...base, packs }) as never);
  vi.spyOn(manager, 'removeUserPack').mockImplementation(async () => {
    packs = [];
    shell.syncUi();
    return true;
  });
  document.getElementById('texture-pack-btn')!.focus();
  click('texture-pack-btn');
  await Promise.resolve();
  const remove = document.querySelector<HTMLButtonElement>('[data-remove-texture-pack]')!;
  remove.focus();
  remove.click();
  await new Promise((r) => setTimeout(r, 0));
  const menu = () => document.getElementById('texture-pack-popover');
  expect(document.querySelector('[data-remove-texture-pack]')).toBeNull();
  expect(menu()!.contains(document.activeElement)).toBe(true);
  escape();
  expect(menu()).toBeNull();
});
