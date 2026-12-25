import type { ProjectStore } from '@astrolabe/core';
import { flushDesktopStorage, isDesktopRuntime, reportUnsavedState } from '../desktopBridge.ts';
import type { LiveConsent } from '../liveHandshake.ts';
import type { AutosaveManager } from './autosave.ts';
import { askDialog } from './confirmDialog.ts';

export interface GuardedSession {
  readonly store: ProjectStore;
  readonly autosave: AutosaveManager;
  showToast(msg: string): void;
}

/** True at once when nothing would be lost; otherwise asks and resolves with the answer. */
export function confirmReplace(host: GuardedSession): true | Promise<boolean> {
  if (!host.autosave.hasUnsaved(host.store.snapshot)) return true;
  // A browser download cannot be confirmed, so it does not count as a save.
  const note = isDesktopRuntime() ? '' : ' If you downloaded a copy, check that it is in your downloads folder.';
  return askDialog({
    title: 'Discard unsaved changes?',
    message: `This replaces the open project. Unsaved changes will be lost, and this cannot be undone.${note}`,
    choices: [
      { id: 'cancel', label: 'Cancel' },
      { id: 'discard', label: 'Discard changes', primary: true },
    ],
    cancelId: 'cancel',
  }).then((id) => id === 'discard');
}

/** Runs a session replacement now, or after the user agrees to lose unsaved work. */
export function replaceWhenConfirmed(host: GuardedSession, run: () => void): void {
  const answer = confirmReplace(host);
  if (answer === true) return run();
  void answer.then((ok) => (ok ? run() : undefined)).catch((err) => host.showToast(`Load failed: ${err instanceof Error ? err.message : String(err)}`));
}

/** Flushes autosave when the page goes away, and tells the desktop shell whether work is unsaved. */
export function bindSessionGuards(host: GuardedSession): void {
  const { store, autosave } = host;
  window.addEventListener('pagehide', () => autosave.flushPending());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') autosave.flushPending();
  });
  let reported: boolean | null = null;
  const report = (): void => {
    const unsaved = autosave.hasUnsaved(store.snapshot);
    if (unsaved === reported) return;
    reported = unsaved;
    reportUnsavedState(unsaved);
  };
  store.subscribe(report);
  autosave.onStateChange = report;
  autosave.onStored = flushDesktopStorage;
  report();
}

/** The questions the live bridge asks before an agent project meets local work. */
export function liveConsent(host: GuardedSession & { disconnectLiveBridge(): void }): LiveConsent {
  return {
    hasUnsaved: () => host.autosave.hasUnsaved(host.store.snapshot),
    chooseProject: ({ localTitle, agentTitle }, signal) =>
      askDialog({
        title: 'Which project should be kept?',
        message: `Open here: "${localTitle}". Open on the agent: "${agentTitle}". Keep mine sends it to the agent and replaces the agent copy. Use the agent project replaces the matching stages here, and stages that exist only here are kept.`,
        choices: [
          { id: 'cancel', label: 'Disconnect' },
          { id: 'agent', label: 'Use the agent project' },
          { id: 'local', label: 'Keep mine', primary: true },
        ],
        cancelId: 'cancel',
        signal,
      }),
    cancel: () => host.disconnectLiveBridge(),
    sentLocal: () => host.showToast('Sent the open project to the agent'),
    notify: (text) => host.showToast(text),
  };
}
