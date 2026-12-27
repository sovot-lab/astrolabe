import { commitActiveField } from './focusKeeper.ts';
import type { ProjectStore } from '@astrolabe/core';
import type { PortalTransitionRequest } from '@astrolabe/simulation';
import type { CompileResult } from '@astrolabe/targets';
import type { ToolMode } from '../viewport/types.ts';
import type { WebGL2DungeonViewport } from '../webglViewport.ts';
import type { EasyBuildController } from './easyBuildController.ts';
import type { EditorSessionStore } from './editorSessionStore.ts';
import { nextSnapStep } from '../render/worldGrid.ts';
import { deleteSelection } from './deleteSelection.ts';
import { duplicateSelection } from './duplicateSelection.ts';
import { cycleOverlappingNode, type MarkerCycleState } from './markerCycler.ts';

export interface KeyboardControllerHost {
  readonly store: ProjectStore;
  readonly renderer: WebGL2DungeonViewport;
  readonly easyBuild: EasyBuildController;
  readonly session: EditorSessionStore;
  compileResult: CompileResult | null;
  readonly selectedNodeId: string | null;
  readonly selectedNodeIds: ReadonlySet<string>;
  paletteOpen: boolean;
  startModalOpen: boolean;
  aboutModalOpen: boolean;
  flowGraphOpen?: boolean;
  libraryOpen: boolean;
  artifactPreviewPath: string | null;
  hasPendingTargetPick(): boolean;
  hasPendingPlacement(): boolean;
  selectNodes(ids: string[]): void;
  copySelection(): number;
  pasteClipboard(): string[];
  setTool(tool: ToolMode): void;
  toggleWalkMode(): void;
  /** Redraws the Walk Mode HUD with the shell as its host. */
  renderWalkHud(): void;
  toggleFlowGraph?(open?: boolean): void;
  closeArtifactPreview(): void;
  cancelTargetPick(): void;
  cancelPlacement(): void;
  onPortalTraverse?: (req: PortalTransitionRequest) => boolean;
  syncUi(): void;
  showToast(msg: string): void;
  triggerExport(kind: 'astrolabe'): Promise<void> | void;
}

const CONTROL_INPUTS = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file', 'image']);

export function bindShellKeyboard(host: KeyboardControllerHost): void {
  let cycleState: MarkerCycleState | undefined;
  if (host.renderer.walkRuntime) host.renderer.walkRuntime.onPortal = (req) => void host.onPortalTraverse?.(req);
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      host.paletteOpen = !host.paletteOpen;
      if (host.paletteOpen) host.startModalOpen = host.aboutModalOpen = false;
      host.syncUi();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (e.repeat) return;
      commitActiveField(document);
      void host.triggerExport('astrolabe');
      return;
    }
    if (e.key === 'Escape' && host.paletteOpen) {
      e.preventDefault();
      host.paletteOpen = false;
      host.syncUi();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.target instanceof HTMLTextAreaElement) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
      // A checkbox, slider, color, or list control takes no typed text, so history and duplicate still apply.
      const typed = e.target instanceof HTMLInputElement && !CONTROL_INPUTS.has(e.target.type);
      const history = mod && (key === 'z' || key === 'y' || key === 'd');
      // Arrow keys and Space stay with the control.
      const walkKey = host.renderer.walkMode && !mod && key.length === 1 && key !== ' ';
      if (typed || (!history && !walkKey)) return;
    }
    if (e.key === 'Escape') {
      if (host.artifactPreviewPath) {
        host.closeArtifactPreview();
        return;
      }
      if (host.flowGraphOpen) {
        if (host.toggleFlowGraph) host.toggleFlowGraph(false);
        else {
          host.flowGraphOpen = false;
          host.syncUi();
        }
        return;
      }
      if (host.aboutModalOpen) {
        host.aboutModalOpen = false;
        host.syncUi();
        return;
      }
      if (host.startModalOpen) {
        host.startModalOpen = false;
        host.syncUi();
        return;
      }
      if (host.paletteOpen) {
        host.paletteOpen = false;
        host.syncUi();
        return;
      }
      if (host.hasPendingTargetPick()) {
        host.cancelTargetPick();
        return;
      }
      if (host.hasPendingPlacement()) {
        host.cancelPlacement();
        return;
      }
      if (host.easyBuild.enabled) {
        host.easyBuild.toggle(false);
        return;
      }
    }
    if (host.flowGraphOpen && key === 'g' && e.shiftKey && !mod && !e.altKey && host.toggleFlowGraph) {
      e.preventDefault();
      host.toggleFlowGraph(false);
      return;
    }
    const modal = host.paletteOpen || host.startModalOpen || host.aboutModalOpen || host.flowGraphOpen || Boolean(host.artifactPreviewPath);
    // The browser's own bookmark and address shortcuts stay off while the editor's are.
    if (mod && (key === 'd' || key === 'l') && (modal || host.renderer.walkMode)) e.preventDefault();
    if (modal) return;
    if (mod && key === 'c') {
      if (host.copySelection() > 0) e.preventDefault();
      return;
    }
    if (host.renderer.walkMode) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const wr = host.renderer.walkRuntime;
      if (wr.sim.activeDialogue) {
        if (e.code === 'Escape' && !e.repeat) {
          e.preventDefault();
          wr.closeDialogue();
          host.renderWalkHud();
          return;
        }
        const digitMatch = /^Digit([1-9])$/.exec(e.code);
        if (digitMatch && !e.repeat) {
          e.preventDefault();
          wr.selectDialogueChoice(host.store.activeDoc, Number.parseInt(digitMatch[1]!, 10) - 1);
          host.renderWalkHud();
          host.renderer.render(host.store.activeDoc, host.compileResult);
          return;
        }
        if (e.code === 'KeyF' && !e.repeat) {
          e.preventDefault();
          wr.closeDialogue();
          host.toggleWalkMode();
          return;
        }
        e.preventDefault();
        return;
      }
      if (wr.sim.activeShop) {
        if (e.code === 'Escape' && !e.repeat) {
          e.preventDefault();
          wr.closeShop();
          host.renderWalkHud();
          return;
        }
        if (e.code === 'KeyF' && !e.repeat) {
          e.preventDefault();
          wr.closeShop();
          host.toggleWalkMode();
          return;
        }
        e.preventDefault();
        return;
      }
      if (e.code === 'KeyJ' && !e.repeat) {
        e.preventDefault();
        wr.toggleJournal();
        host.renderWalkHud();
        return;
      }
      if (e.code === 'Escape' && wr.journalOpen && !e.repeat) {
        e.preventDefault();
        wr.toggleJournal(false);
        host.renderWalkHud();
        return;
      }
      wr.heldKeys.add(e.code);
      if (e.code === 'KeyN' && !e.repeat) {
        e.preventDefault();
        wr.flyMode = !wr.flyMode;
        wr.velY = 0;
        host.renderWalkHud();
        return;
      }
      if (e.code === 'KeyE' && !wr.flyMode && !e.repeat) {
        e.preventDefault();
        wr.interact(host.store.activeDoc);
        wr.applyPendingTeleport(host.renderer.spatialWorld, host.renderer.camera);
        const portal = wr.sim.consumePendingPortal();
        if (portal && host.onPortalTraverse?.(portal)) {
          return;
        }
        host.renderWalkHud();
        host.renderer.render(host.store.activeDoc, host.compileResult);
        return;
      }
      if (e.code === 'KeyX' && !wr.flyMode && !e.repeat) {
        e.preventDefault();
        wr.attack(host.store.activeDoc, host.renderer.camera.walkPos);
        host.renderWalkHud();
        host.renderer.render(host.store.activeDoc, host.compileResult);
        return;
      }
      if (e.code === 'KeyF' && !e.repeat) {
        e.preventDefault();
        host.toggleWalkMode();
        return;
      }
      if (
        e.code === 'KeyW' || e.code === 'KeyA' || e.code === 'KeyS' || e.code === 'KeyD' ||
        e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'ArrowLeft' || e.code === 'ArrowRight' ||
        e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space' || e.code === 'KeyQ' || e.code === 'KeyE' || e.code === 'KeyC'
      ) {
        e.preventDefault();
      }
      return;
    }
    // An undo in the middle of a drag would split the rest of the drag into separate steps.
    if (mod && (key === 'z' || key === 'y') && host.store.gestureOpen) {
      e.preventDefault();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')) {
      e.preventDefault();
      if (host.store.redo()) {
        host.renderer.invalidateScene();
        host.showToast('Redid change');
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (host.store.undo()) {
        host.renderer.invalidateScene();
        host.showToast('Undid last change');
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      if (!host.selectedNodeId) return;
      e.preventDefault();
      duplicateSelection(host, [...host.selectedNodeIds]);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      if (e.shiftKey) {
        const ids = host.selectedNodeIds.size > 0 ? [...host.selectedNodeIds] : host.selectedNodeId ? [host.selectedNodeId] : [];
        if (ids.length > 0) {
          host.store.unlinkNodes(ids);
          host.showToast('Unlinked selected nodes');
        }
      } else if (host.selectedNodeIds.size >= 2) {
        const ids = [...host.selectedNodeIds];
        if (host.store.linkNodes(ids)) host.showToast(`Linked ${ids.length} nodes`);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
      if (host.pasteClipboard().length > 0) e.preventDefault();
      return;
    }
    if (e.key === 'Backspace' && host.easyBuild.enabled && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      host.easyBuild.stepBackUndo();
      return;
    }
    if (e.key === 'Escape' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      host.renderer.resetCameraView?.();
      host.showToast('Camera reset');
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === '9') {
      e.preventDefault();
      host.renderer.resetCameraZoom?.();
      return;
    }
    if (
      e.altKey &&
      (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
      // With reduced motion there is no held-key loop, so each repeat is one step.
      if (!e.repeat || host.renderer.reducedMotion) {
        host.renderer.setOrbitCameraArrow?.(e.key, true, { altKey: e.altKey, ctrlKey: e.ctrlKey || e.metaKey, shiftKey: e.shiftKey });
      }
      e.preventDefault();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && (host.selectedNodeIds.size > 0 || host.selectedNodeId)) {
      const ids = host.selectedNodeIds.size > 0 ? [...host.selectedNodeIds] : [host.selectedNodeId!];
      if (deleteSelection(host, ids) > 0) e.preventDefault();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter' && host.easyBuild.enabled && !(e.target as Element | null)?.closest?.('button, a[href], [role="button"]')) {
      e.preventDefault();
      host.easyBuild.commitPiece();
      return;
    }
    const k = e.key.toLowerCase();
    if (host.easyBuild.enabled && host.easyBuild.handleHotkey(k)) {
      e.preventDefault();
      return;
    }
    if (k === 'v') host.setTool('select');
    else if (k === 'g' && e.shiftKey) {
      e.preventDefault();
      if (host.toggleFlowGraph) host.toggleFlowGraph();
      else {
        host.flowGraphOpen = !host.flowGraphOpen;
        host.syncUi();
      }
    } else if (k === 'g') host.setTool('move');
    else if (k === 'r') {
      if (host.easyBuild.enabled || host.easyBuild.hasMagneticPlacement()) {
        host.easyBuild.cycleAttachSocket();
      } else {
        host.setTool('rotate');
      }
    } else if (k === 't') host.setTool('scale');
    else if (k === 's') {
      host.renderer.snapStepM = nextSnapStep(host.renderer.snapStepM);
      host.syncUi();
    }
    else if (k === 'b') host.easyBuild.toggle();
    else if (k === 'l') {
      host.libraryOpen = !host.libraryOpen;
      host.syncUi();
    } else if (k === 'f') {
      host.toggleWalkMode();
    } else if ((e.key === ']' || e.key === '[') && !host.paletteOpen && !host.startModalOpen && !host.aboutModalOpen && !host.flowGraphOpen && !host.artifactPreviewPath) {
      const dir: 1 | -1 = e.key === ']' ? 1 : -1;
      const res = cycleOverlappingNode(host.store.activeDoc, host.selectedNodeId, dir, cycleState);
      if (res) {
        e.preventDefault();
        cycleState = { anchorPos: res.anchorPos, clusterIds: res.clusterIds };
        host.selectNodes([res.next.id]);
        if (!res.isOverlapCluster) host.renderer.focusOnNode(res.next);
        host.renderer.render(host.store.activeDoc, host.compileResult);
        host.showToast(
          res.isOverlapCluster
            ? `Overlapping ${res.index + 1}/${res.total}: ${res.next.name} (${res.next.kind})`
            : `Marker ${res.index + 1}/${res.total}: ${res.next.name} (${res.next.kind})`,
        );
      }
    }
  });
  window.addEventListener('keyup', (e) => {
    host.renderer.walkRuntime.heldKeys.delete(e.code);
    if (e.key === 'Alt') host.renderer.clearOrbitCameraArrows?.();
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      host.renderer.setOrbitCameraArrow?.(e.key, false, { altKey: e.altKey, ctrlKey: e.ctrlKey || e.metaKey, shiftKey: e.shiftKey });
    }
  });
  window.addEventListener('blur', () => {
    host.renderer.walkRuntime.heldKeys.clear();
    host.renderer.clearOrbitCameraArrows?.();
  });
}
