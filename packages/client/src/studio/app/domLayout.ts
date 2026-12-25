import { listAllNodes, type ProjectStore } from '@astrolabe/core';
import { grantedKeysInOtherStages, validatePlayability } from '@astrolabe/simulation';
import type { CompileResult } from '@astrolabe/targets';

export interface ShellDomRefs {
  canvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  stageEl: HTMLElement;
  topbarEl: HTMLElement;
  lensEl: HTMLElement;
  breadcrumbEl: HTMLElement;
  walkHudEl: HTMLElement;
  walkDebugCardEl: HTMLElement;
  walkCrosshairEl: HTMLElement;
  walkPromptEl: HTMLElement;
  viewCubeEl: HTMLElement;
  minimapEl: HTMLElement;
  artifactModalEl: HTMLElement;
  startModalEl: HTMLElement;
  aboutModalEl: HTMLElement;
  onboardingBannerEl: HTMLElement;
  placementBannerEl: HTMLElement;
  libraryEl: HTMLElement;
  inspectorEl: HTMLElement;
  agentPanelEl: HTMLElement;
  readabilityEl: HTMLElement;
  easyBuildEl: HTMLElement;
  dockEl: HTMLElement;
  paletteEl: HTMLElement;
  toastEl: HTMLElement;
}

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  id: string,
  hidden = false,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.id = id;
  if (hidden) node.hidden = true;
  return node;
}

/** Builds and mounts the static topbar, viewport stage, drawers, and modal containers. */
export function createShellDom(root: HTMLElement): ShellDomRefs {
  root.replaceChildren();
  const topbarEl = makeEl('header', 'topbar');
  const stageEl = makeEl('main', 'stage-wrap');
  const canvas = makeEl('canvas', 'viewport-canvas');
  const overlayCanvas = makeEl('canvas', 'overlay-canvas');
  const breadcrumbEl = makeEl('div', 'breadcrumb-bar');
  const walkHudEl = makeEl('div', 'walk-hud', true);
  const walkDebugCardEl = makeEl('aside', 'walk-debug-card', true);
  const walkCrosshairEl = makeEl('div', 'walk-crosshair', true);
  const walkPromptEl = makeEl('div', 'walk-prompt', true);
  const viewCubeEl = makeEl('div', 'view-cube-widget');
  const minimapEl = makeEl('aside', 'minimap-widget');
  const artifactModalEl = makeEl('div', 'artifact-preview-modal', true);
  const startModalEl = makeEl('div', 'start-screen-modal', true);
  const aboutModalEl = makeEl('div', 'about-modal', true);
  const onboardingBannerEl = makeEl('div', 'arena2-onboarding-banner', true);
  const placementBannerEl = makeEl('div', 'placement-banner', true);
  const lensEl = makeEl('aside', 'lens-card');
  const libraryEl = makeEl('aside', 'library-drawer');
  const inspectorEl = makeEl('aside', 'inspector-drawer');
  const agentPanelEl = makeEl('aside', 'agent-panel', true);
  const readabilityEl = makeEl('div', 'readability-strip');
  const easyBuildEl = makeEl('section', 'easy-build-bar', true);
  const dockEl = makeEl('nav', 'bottom-dock');
  const paletteEl = makeEl('div', 'palette-modal', true);
  const bottomHud = makeEl('div', 'bottom-hud-stack');
  const toastEl = document.createElement('div');
  toastEl.className = 'toast-banner';
  toastEl.hidden = true;

  bottomHud.append(toastEl, easyBuildEl, readabilityEl, dockEl);
  new ResizeObserver(() => {
    const height = readabilityEl.offsetHeight;
    stageEl.style.setProperty('--view-drawer-h', height > 0 ? `${height + 8}px` : '0px');
  }).observe(readabilityEl);
  stageEl.append(
    canvas,
    overlayCanvas,
    lensEl,
    onboardingBannerEl,
    breadcrumbEl,
    walkHudEl,
    walkDebugCardEl,
    walkCrosshairEl,
    walkPromptEl,
    viewCubeEl,
    minimapEl,
    placementBannerEl,
    libraryEl,
    inspectorEl,
    agentPanelEl,
    bottomHud,
    paletteEl,
    artifactModalEl,
    startModalEl,
    aboutModalEl,
  );
  root.append(topbarEl, stageEl);

  return {
    canvas,
    overlayCanvas,
    stageEl,
    topbarEl,
    lensEl,
    breadcrumbEl,
    walkHudEl,
    walkDebugCardEl,
    walkCrosshairEl,
    walkPromptEl,
    viewCubeEl,
    minimapEl,
    artifactModalEl,
    startModalEl,
    aboutModalEl,
    onboardingBannerEl,
    placementBannerEl,
    libraryEl,
    inspectorEl,
    agentPanelEl,
    readabilityEl,
    easyBuildEl,
    dockEl,
    paletteEl,
    toastEl,
  };
}

/** Runs the real playability validator and target compilation check displayed in the Agent panel. */
export function runInlineDocumentAudit(
  store: Pick<ProjectStore, 'activeDoc' | 'snapshot' | 'currentStageId'>,
  compileResult: CompileResult | null,
): string {
  const doc = store.activeDoc;
  const play = validatePlayability(doc, { externalKeyIds: grantedKeysInOtherStages(store.snapshot, store.currentStageId) });
  const targetErrs = compileResult
    ? compileResult.diagnostics.filter((d) => d.severity === 'error')
    : [];
  const parts: string[] = [];
  if (play.ok) {
    const all = listAllNodes(doc);
    const spawns = all.filter((n) => n.kind === 'spawn' || n.components.some((c) => c.kind === 'spawn')).length;
    const exits = all.filter((n) => n.kind === 'exit' || n.components.some((c) => c.kind === 'exit')).length;
    parts.push(`Playability passed (${spawns} spawn, ${exits} exit, ${play.triggerCount} trigger)`);
  } else {
    parts.push(`Playability issues: ${play.issues.join('; ')}`);
  }
  if (!compileResult) {
    parts.push('Target compile unavailable');
  } else if (targetErrs.length > 0) {
    parts.push(`Target errors (${compileResult.target}): ${targetErrs.map((e) => e.message).join('; ')}`);
  } else {
    parts.push(`Target (${compileResult.target}): ${compileResult.summary.scoreLabel}`);
  }
  return `${parts.join(' · ')}.`;
}
