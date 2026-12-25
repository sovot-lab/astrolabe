// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { createTwoRoomCryptFixture, ProjectStore } from '@astrolabe/core';
import { EasyBuildController } from '../src/studio/app/easyBuildController.ts';
import { captureFocus } from '../src/studio/app/focusKeeper.ts';
import { syncFocusTrap } from '../src/studio/app/focusTrap.ts';
import { bindShellKeyboard, type KeyboardControllerHost } from '../src/studio/app/keyboardController.ts';
import { createPanelHost } from './support/panelHost.ts';

const store = new ProjectStore(createTwoRoomCryptFixture());
const commitPiece = vi.fn();
const host = {
  store,
  renderer: { walkMode: false, invalidateScene: vi.fn(), walkRuntime: { heldKeys: new Set<string>() } },
  easyBuild: { enabled: false, hasMagneticPlacement: () => false, commitPiece, toggle: vi.fn(), handleHotkey: () => false },
  session: { clearSelection: vi.fn() },
  selectedNodeId: null as string | null,
  selectedNodeIds: new Set<string>(),
  paletteOpen: false,
  startModalOpen: false,
  aboutModalOpen: false,
  flowGraphOpen: false,
  libraryOpen: false,
  artifactPreviewPath: null,
  hasPendingTargetPick: () => false,
  hasPendingPlacement: () => false,
  setTool: vi.fn(),
  toggleWalkMode: vi.fn(),
  syncUi: vi.fn(),
  showToast: vi.fn(),
} as unknown as KeyboardControllerHost;
bindShellKeyboard(host);

function press(target: EventTarget, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('bughunt v030 keyboard, focus, and Easy Build controls', () => {
  it('C-P1-21: Delete and letter shortcuts do nothing behind an open modal', () => {
    const btn = document.createElement('button');
    document.body.append(btn);
    btn.focus();
    host.aboutModalOpen = true;
    (host as { selectedNodeId: string | null }).selectedNodeId = 'room-b-pedestal';
    press(btn, 'Delete');
    expect(store.activeDoc.nodes['room-b-pedestal']).toBeTruthy();
    press(btn, 'f');
    press(btn, 'b');
    expect((host.toggleWalkMode as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    expect((host.easyBuild.toggle as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    host.aboutModalOpen = false;
    (host as { selectedNodeId: string | null }).selectedNodeId = null;
  });

  it('C-P1-38: focus and caret return to the equivalent field after a rebuild', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const build = (): void => {
      root.replaceChildren();
      for (const id of ['f-a', 'f-b']) {
        const input = document.createElement('input');
        input.id = id;
        input.value = 'hello';
        root.append(input);
      }
    };
    build();
    const a = root.querySelector<HTMLInputElement>('#f-a')!;
    a.focus();
    a.setSelectionRange(2, 4);
    const restore = captureFocus(document);
    build();
    expect(document.activeElement).toBe(document.body);
    restore();
    const now = document.activeElement as HTMLInputElement;
    expect(now.id).toBe('f-a');
    expect(now).not.toBe(a);
    expect([now.selectionStart, now.selectionEnd]).toEqual([2, 4]);
  });

  it('C-P1-38: restores focus to anonymous inspector inputs and incoming Tab target', () => {
    const panel = document.createElement('div');
    panel.id = 'inspector-panel';
    document.body.append(panel);
    const build = (): HTMLInputElement[] => {
      panel.replaceChildren();
      const row = document.createElement('div');
      row.className = 'vec3-row';
      const out: HTMLInputElement[] = [];
      for (let i = 0; i < 3; i++) {
        const inp = document.createElement('input');
        inp.type = 'number';
        inp.value = String(i);
        row.append(inp);
        out.push(inp);
      }
      panel.append(row);
      return out;
    };
    const [x1, y1] = build();
    x1!.focus();
    const restoreSame = captureFocus(document);
    const [x2] = build();
    expect(document.activeElement).toBe(document.body);
    restoreSame();
    expect(document.activeElement).toBe(x2);

    // Simulate Chromium Tab: keydown(Tab) fires, focus drops to body before change triggers rebuild.
    const [xTab] = build();
    xTab!.focus();
    xTab!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    xTab!.blur();
    const restoreTab = captureFocus(document);
    const [, y3] = build();
    restoreTab();
    expect(document.activeElement).toBe(y3);
    (host as { selectedNodeId: string | null }).selectedNodeId = 'room-b-pedestal';
    press(y3!, 'Backspace');
    expect(store.activeDoc.nodes['room-b-pedestal']).toBeTruthy();
    (host as { selectedNodeId: string | null }).selectedNodeId = null;
    panel.remove();
  });

  it('C-P2-35: Enter on a focused button does not commit an Easy Build piece', () => {
    const btn = document.createElement('button');
    document.body.append(btn);
    btn.focus();
    (host.easyBuild as { enabled: boolean }).enabled = true;
    press(btn, 'Enter');
    expect(commitPiece).not.toHaveBeenCalled();
    press(document.body, 'Enter');
    expect(commitPiece).toHaveBeenCalledTimes(1);
    (host.easyBuild as { enabled: boolean }).enabled = false;
  });

  it('C-P2-36: closing a trap refocuses the opener by id after the opener was rebuilt', () => {
    const modal = document.createElement('div');
    const inner = document.createElement('button');
    modal.append(inner);
    const old = document.createElement('button');
    old.id = 'brand-start-btn';
    document.body.append(old, modal);
    old.focus();
    syncFocusTrap(modal, true);
    const fresh = document.createElement('button');
    fresh.id = 'brand-start-btn';
    old.replaceWith(fresh);
    syncFocusTrap(modal, false);
    expect(document.activeElement).toBe(fresh);
  });

  it('C-P1-22: step back refuses when Easy Build placed nothing', () => {
    const { host: ph, store: s } = createPanelHost();
    s.updateNode('room-b-guardian', { name: 'Earlier Edit' }, 'Earlier edit');
    const eb = new EasyBuildController(ph);
    expect(eb.stepBackUndo()).toBe(false);
    expect(s.activeDoc.nodes['room-b-guardian']!.name).toBe('Earlier Edit');
  });

  it('C-P2-41: agent settings accept the exterior kit', () => {
    const { host: ph } = createPanelHost();
    const eb = new EasyBuildController(ph);
    eb.applyAgentSettings({ kit: 'exterior' });
    expect(eb.kit).toBe('exterior');
  });
});
