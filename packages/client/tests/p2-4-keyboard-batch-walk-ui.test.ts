// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createBlankDungeonDocument, rotationFields, type DocNode } from '@astrolabe/core';
import { bindTablistArrows, syncFocusTrap } from '../src/studio/app/focusTrap.ts';
import { cycleOverlappingNode } from '../src/studio/app/markerCycler.ts';
import { buildBatchInspectorSection } from '../src/studio/panels/batchInspector.ts';
import { renderPaletteModal } from '../src/studio/panels/paletteModal.ts';
import { renderWalkHud } from '../src/studio/panels/walkHud.ts';
import { computeTorchFlicker } from '../src/studio/render/gpuResources.ts';
import { createPanelHost } from './support/panelHost.ts';

function makePrim(id: string, t: [number, number, number], size: [number, number, number] = [2, 2, 2]): DocNode {
  const rot = rotationFields([0, 256, 0]);
  return {
    id,
    parentId: null,
    name: id,
    kind: 'prim',
    t,
    r: rot.r,
    q: rot.q,
    s: [1, 1, 1],
    components: [{ kind: 'prim', shape: 'box', size, textureArchive: 120, textureRecord: 2 }],
  };
}

describe('P2.4 keyboard focus traps, marker cycling, batch layout UI, and Walk Mode polish', () => {
  it('traps Tab/Shift+Tab inside open dialogs, closes on Escape, and restores prior focus', () => {
    const trigger = document.createElement('button');
    trigger.id = 'open-btn';
    const modal = document.createElement('div');
    const a = document.createElement('button');
    a.id = 'm-a';
    const b = document.createElement('button');
    b.id = 'm-b';
    modal.append(a, b);
    document.body.append(trigger, modal);
    trigger.focus();

    let escaped = false;
    syncFocusTrap(modal, true, { initialSelector: '#m-a', role: 'dialog', ariaLabel: 'Test', onEscape: () => { escaped = true; } });
    expect(document.activeElement).toBe(a);
    expect(modal.getAttribute('aria-modal')).toBe('true');

    b.focus();
    modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(a);

    modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(b);

    modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(escaped).toBe(true);

    syncFocusTrap(modal, false);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
    modal.remove();
  });

  it('supports arrow-key tablist navigation and Command Palette ArrowDown/Enter selection', () => {
    const tablist = document.createElement('div');
    const t1 = document.createElement('button');
    t1.className = 'active';
    t1.dataset.libTab = 'a';
    const t2 = document.createElement('button');
    t2.dataset.libTab = 'b';
    let clicked = '';
    t2.onclick = () => { clicked = 'b'; };
    tablist.append(t1, t2);
    document.body.appendChild(tablist);
    bindTablistArrows(tablist);
    t1.focus();
    tablist.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(clicked).toBe('b');
    tablist.remove();

    const { host } = createPanelHost();
    host.paletteOpen = true;
    const pal = document.createElement('div');
    document.body.appendChild(pal);
    renderPaletteModal(host, pal);
    const input = pal.querySelector('#palette-search-input') as HTMLInputElement;
    expect(pal.querySelectorAll('.palette-results button.is-active-match').length).toBe(1);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const activeAfter = pal.querySelector('.palette-results button.is-active-match') as HTMLButtonElement;
    expect(activeAfter.dataset.paletteCommand).toBe('cmd-light-fullbright');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(host.session.readability.lightingMode).toBe('fullbright');
    expect(host.paletteOpen).toBe(false);
    pal.remove();
  });

  it('cycles overlapping markers cleanly without leaving the stack', () => {
    const doc = createBlankDungeonDocument({ title: 'Overlap' });
    doc.nodes['m1'] = { id: 'm1', parentId: null, name: 'Light 1', kind: 'light', t: [2, 1, 2], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'light', radius: 6 }] };
    doc.nodes['m2'] = { id: 'm2', parentId: null, name: 'Trigger 1', kind: 'trigger', t: [2.2, 1, 2.1], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'trigger', shape: 'sphere', halfExtents: [1, 1, 1], radius: 1, action: { kind: 'message', message: 'Hi' } }] };
    doc.nodes['m3'] = { id: 'm3', parentId: null, name: 'Far Sound', kind: 'sound', t: [20, 1, 20], r: [0, 0, 0], s: [1, 1, 1], components: [{ kind: 'ambientSound', soundIndex: 1, radius: 5, volume: 0.5, loop: true }] };
    doc.rootOrder.push('m1', 'm2', 'm3');
    doc.children.m1 = [];
    doc.children.m2 = [];
    doc.children.m3 = [];

    const first = cycleOverlappingNode(doc, 'm1', 1);
    expect(first?.isOverlapCluster).toBe(true);
    expect(first?.next.id).toBe('m2');
    const second = cycleOverlappingNode(doc, first!.next.id, 1, { anchorPos: first!.anchorPos, clusterIds: first!.clusterIds });
    expect(second?.next.id).toBe('m1');
  });

  it('wires Batch Inspector Align Floor, Ground Snap, and Mirror X buttons', () => {
    const { host, store } = createPanelHost();
    store.transact('seed prims', (draft) => {
      draft.nodes.p1 = makePrim('p1', [-4, 4, 0]);
      draft.nodes.p2 = makePrim('p2', [4, 1, 0]);
      draft.rootOrder.push('p1', 'p2');
      draft.children.p1 = [];
      draft.children.p2 = [];
    });
    host.selectNodes(['p1', 'p2']);

    const sec = buildBatchInspectorSection(host);
    (sec.querySelector('#batch-align-floor-btn') as HTMLButtonElement).click();
    expect(store.activeDoc.nodes.p1!.t[1]).toBe(1);
    expect(store.activeDoc.nodes.p2!.t[1]).toBe(1);

    (sec.querySelector('#batch-ground-snap-btn') as HTMLButtonElement).click();
    expect(store.activeDoc.nodes.p1!.t[1]).toBe(0);

    (sec.querySelector('#batch-mirror-x-btn') as HTMLButtonElement).click();
    expect(store.activeDoc.nodes.p1!.t[0]).toBe(4);
    expect(store.activeDoc.nodes.p2!.t[0]).toBe(-4);
    expect(store.activeDoc.nodes.p1!.r[1]).toBe(-256);
  });

  it('renders Walk Mode locked prompt, hurt HP badge, damage vignette, and deterministic torchlight flicker', () => {
    const { host } = createPanelHost();
    const wrap = document.createElement('div');
    const promptEl = document.createElement('div');
    promptEl.id = 'walk-prompt';
    const hud = document.createElement('div');
    wrap.append(promptEl, hud);
    document.body.appendChild(wrap);

    Object.assign(host.renderer, {
      walkMode: true,
      walkRuntime: {
        journalOpen: false,
        toggleJournal: () => false,
        selectDialogueChoice: () => false,
        closeDialogue: () => undefined,
        ambientMixer: { getAudioSettings: () => ({ volume: 0.75, muted: false }), toggleMute: () => false, setMasterVolume: () => undefined },
        snapshotHud: () => ({
          flyMode: false,
          pointerLocked: false,
          grounded: true,
          keys: [],
          completedBeats: [],
          killedCount: 0,
          prompt: "Locked: Iron Chest (Needs 'crypt-key')",
          promptLocked: true,
          damageFlash: 0.8,
          message: 'Trap dealt 15 damage.',
          canSimulateKill: false,
          canSimulateTrigger: false,
          playerHp: 85,
          playerMaxHp: 100,
        }),
      },
    });

    renderWalkHud(host, hud, undefined, undefined, true);
    expect(promptEl.querySelector('.walk-hud-prompt.is-locked')?.textContent).toContain('[LOCKED]');
    expect(hud.querySelector('#walk-player-hp')?.classList.contains('is-hurt')).toBe(true);
    const vig = wrap.querySelector('#walk-damage-vignette') as HTMLElement;
    expect(vig.hidden).toBe(false);
    expect(Number(vig.style.opacity)).toBeGreaterThan(0.2);

    const staticFlicker = computeTorchFlicker(2.5, true);
    expect(staticFlicker).toEqual({ scale: 1, radiusScale: 1, jitterX: 0, jitterY: 0 });
    const liveA = computeTorchFlicker(0.3, false);
    const liveB = computeTorchFlicker(1.1, false);
    expect(liveA.scale).not.toBe(liveB.scale);
    expect(liveA.scale).toBeGreaterThanOrEqual(0.85);
    expect(liveA.scale).toBeLessThanOrEqual(1.15);
    wrap.remove();
  });
});
