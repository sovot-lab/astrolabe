// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createShellDom } from '../src/studio/app/domLayout.ts';

afterEach(() => vi.unstubAllGlobals());

it('the Grid Map moves up by the height of the View drawer', () => {
  const observed = new Map<Element, () => void>();
  vi.stubGlobal('ResizeObserver', class {
    constructor(private readonly cb: () => void) {}
    observe(target: Element): void { observed.set(target, this.cb); }
    disconnect(): void {}
  });
  const { stageEl, readabilityEl } = createShellDom(document.createElement('div'));
  let height = 74;
  Object.defineProperty(readabilityEl, 'offsetHeight', { get: () => height });
  observed.get(readabilityEl)?.();
  expect(stageEl.style.getPropertyValue('--view-drawer-h')).toBe('82px');
  height = 0;
  observed.get(readabilityEl)?.();
  expect(stageEl.style.getPropertyValue('--view-drawer-h')).toBe('0px');
});
