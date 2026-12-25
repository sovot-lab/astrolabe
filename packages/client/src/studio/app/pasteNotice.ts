import { cloneClipboardIntoStage, type ClipboardPayload, type PasteClipboardOptions, type ProjectStore } from '@astrolabe/core';

/** Pastes, or reports why the paste was refused and leaves the document unchanged. */
export function pasteOrReport(
  host: { store: ProjectStore; showToast(msg: string, tone?: 'error'): void },
  payload: ClipboardPayload,
  opts: PasteClipboardOptions,
): string[] {
  try {
    return cloneClipboardIntoStage(host.store, payload, opts);
  } catch (err) {
    host.showToast(`Paste failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    return [];
  }
}
