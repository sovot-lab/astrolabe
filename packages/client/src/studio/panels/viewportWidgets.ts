import { el } from '../app/dom.ts';
import type { StudioPanelHost } from './types.ts';

export { markMinimapUserToggled, renderMinimap } from './gridMatrixPanel.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

function compassSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

/** The needle's transform for the orbit camera yaw. */
function needleTransform(yaw: number): string {
  return `rotate(${Math.round(((yaw - Math.PI * 0.5) * 180) / Math.PI)}deg)`;
}

/** Turns the needle of a rendered compass without rebuilding the card. */
export function updateCompassNeedle(host: StudioPanelHost, cubeEl: HTMLElement): void {
  const needle = cubeEl.querySelector<SVGGElement>('.compass-needle-group');
  if (needle) needle.style.transform = needleTransform(host.renderer.camera.yaw);
}

/** Renders the circular Cartographer's Compass Rose orientation gizmo in the bottom-left corner. */
export function renderViewCube(host: StudioPanelHost, cubeEl: HTMLElement): void {
  if (host.renderer.walkMode) {
    cubeEl.hidden = true;
    return;
  }
  cubeEl.hidden = false;
  cubeEl.replaceChildren();

  const card = el('div', 'compass-card');
  const dial = el('div', 'compass-dial');

  const svg = compassSvgEl('svg', { viewBox: '0 0 92 92', class: 'compass-svg', 'aria-hidden': 'true' });
  svg.appendChild(compassSvgEl('circle', { cx: 46, cy: 46, r: 41, fill: 'none', stroke: 'rgba(142,134,122,0.35)', 'stroke-width': 1 }));
  svg.appendChild(compassSvgEl('circle', { cx: 46, cy: 46, r: 28, fill: 'none', stroke: 'rgba(110,156,134,0.22)', 'stroke-width': 1 }));

  for (let i = 0; i < 12; i++) {
    const a = (i * 30 * Math.PI) / 180;
    const r0 = i % 3 === 0 ? 35 : 37;
    const r1 = 41;
    svg.appendChild(compassSvgEl('line', {
      x1: (46 + Math.cos(a) * r0).toFixed(1),
      y1: (46 + Math.sin(a) * r0).toFixed(1),
      x2: (46 + Math.cos(a) * r1).toFixed(1),
      y2: (46 + Math.sin(a) * r1).toFixed(1),
      stroke: i % 3 === 0 ? 'rgba(142,134,122,0.65)' : 'rgba(142,134,122,0.25)',
      'stroke-width': i % 3 === 0 ? 1.3 : 1,
    }));
  }

  const needleGroup = compassSvgEl('g', {
    class: 'compass-needle-group',
    style: `transform: ${needleTransform(host.renderer.camera.yaw)}`,
  });
  needleGroup.appendChild(compassSvgEl('polygon', { points: '46,16 50,46 42,46', fill: '#6E9C86' }));
  needleGroup.appendChild(compassSvgEl('polygon', { points: '46,76 50,46 42,46', fill: '#4B453D' }));
  svg.appendChild(needleGroup);
  dial.appendChild(svg);

  const dirButtons: Array<{ id: string; label: string; cls: string; title: string; onClick: () => void }> = [
    { id: 'view-cube-n', label: 'N', cls: 'compass-dir-btn is-n', title: 'Look North', onClick: () => host.renderer.setCameraView(Math.PI * 0.5, 0.45) },
    { id: 'view-cube-e', label: 'E', cls: 'compass-dir-btn is-e', title: 'Look East', onClick: () => host.renderer.setCameraView(0, 0.45) },
    { id: 'view-cube-s', label: 'S', cls: 'compass-dir-btn is-s', title: 'Look South', onClick: () => host.renderer.setCameraView(-Math.PI * 0.5, 0.45) },
    { id: 'view-cube-w', label: 'W', cls: 'compass-dir-btn is-w', title: 'Look West', onClick: () => host.renderer.setCameraView(Math.PI, 0.45) },
    { id: 'view-cube-top', label: 'Top', cls: 'compass-dir-btn is-top', title: 'Top-down plan view', onClick: () => host.renderer.setCameraView(host.renderer.camera.yaw, 1.38) },
  ];

  for (const p of dirButtons) {
    const b = document.createElement('button');
    b.type = 'button';
    b.id = p.id;
    b.className = p.cls;
    b.textContent = p.label;
    b.title = p.title;
    b.onclick = p.onClick;
    dial.appendChild(b);
  }

  const fitBtn = document.createElement('button');
  fitBtn.type = 'button';
  fitBtn.id = 'view-cube-fit';
  fitBtn.className = 'compass-fit-btn';
  fitBtn.textContent = 'Fit';
  fitBtn.title = 'Frame active stage in viewport';
  fitBtn.onclick = () => {
    host.renderer.frameDocument(host.store.activeDoc);
    host.renderer.render(host.store.activeDoc, host.compileResult);
  };

  card.append(dial, fitBtn);
  cubeEl.appendChild(card);
}
