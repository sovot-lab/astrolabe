export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function clampNum(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}

export const ACTION_FLAG_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0x01, label: '0x01 Translation' },
  { value: 0x08, label: '0x08 Rotation' },
  { value: 0x0e, label: '0x0E Teleport' },
  { value: 0x10, label: '0x10 Lock Door' },
  { value: 0x11, label: '0x11 Unlock Door' },
  { value: 0x12, label: '0x12 Open Door' },
  { value: 0x14, label: '0x14 Close Door' },
  { value: 0x1e, label: '0x1E Activate' },
];

/** Adds `suffix` to every element id under `root`, so repeated sections never share an id. */
export function suffixIds(root: HTMLElement, suffix: string): void {
  if (!suffix) return;
  for (const item of root.querySelectorAll('[id]')) item.id += suffix;
}
