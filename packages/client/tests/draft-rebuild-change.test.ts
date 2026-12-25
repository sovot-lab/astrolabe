// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { captureFocus, commitActiveField } from '../src/studio/app/focusKeeper.ts';

let saved: string[];
let name: string;
let removals: number;

function field(value: string, id = 'name-in'): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'text';
  el.id = id;
  el.value = value;
  el.onchange = () => {
    name = el.value.trim();
    saved.push(name);
  };
  return el;
}

/** Rebuilds the panel. Chromium sends change to a focused, edited field as it is removed; happy-dom does not. */
function rebuild(host: HTMLElement, make: () => HTMLElement): void {
  const restore = captureFocus(document);
  const old = document.activeElement;
  if (old instanceof HTMLInputElement) {
    removals++;
    old.dispatchEvent(new Event('change', { bubbles: true }));
  }
  host.replaceChildren(make());
  restore();
}

function type(text: string): void {
  const el = document.activeElement as HTMLInputElement;
  el.value += text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function mount(): HTMLElement {
  saved = [];
  name = '';
  removals = 0;
  const host = document.createElement('div');
  document.body.append(host);
  rebuild(host, () => field(name));
  (host.firstElementChild as HTMLElement).focus();
  return host;
}

afterEach(() => document.body.replaceChildren());

describe('text typed while the panel is rebuilt', () => {
  it('keeps a trailing space and saves once, on leaving the field', () => {
    const host = mount();
    for (const c of 'Tall Altar') {
      type(c);
      rebuild(host, () => field(name));
    }
    const el = document.activeElement as HTMLInputElement;
    expect(removals).toBe(10);
    expect(el.value).toBe('Tall Altar');
    expect(saved).toEqual([]);
    el.blur();
    expect(saved).toEqual(['Tall Altar']);
  });

  it('saves the text when the rebuilt panel no longer has the field', () => {
    const host = mount();
    type('Altar');
    rebuild(host, () => document.createElement('p'));
    expect(saved).toEqual(['Altar']);
  });

  it('still saves on request, as before a file save', () => {
    mount();
    type('Altar');
    commitActiveField(document);
    expect(saved).toEqual(['Altar']);
  });
});
