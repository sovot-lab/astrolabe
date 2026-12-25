import type { StudioPanelHost } from './types.ts';

let finishOpen: (() => void) | null = null;

/** Ends a slider or color drag that sent no change event, as before the panel that owns it is rebuilt. */
export function closeInputGesture(): void {
  finishOpen?.();
}

/**
 * Makes one slider or color drag one undo step. The gesture opens on the first input, and every way of
 * leaving the control ends it. A color picker stays open across pointer releases; a slider does not.
 */
export function bindInputGesture(
  host: StudioPanelHost,
  input: HTMLInputElement,
  label: string,
  apply: () => void,
): void {
  const isColor = input.type === 'color';
  const doc = input.ownerDocument;
  const view = doc.defaultView;
  let open = false;
  const onPointerDown = (e: Event): void => {
    if (e.target !== input) finish();
  };
  const listen = (on: boolean): void => {
    const method = on ? 'addEventListener' : 'removeEventListener';
    doc[method]('pointerdown', onPointerDown, true);
    if (!isColor) {
      doc[method]('pointerup', finish, true);
      doc[method]('pointercancel', finish, true);
    }
    view?.[method]('blur', finish);
  };
  const finish = (): void => {
    if (!open) return;
    open = false;
    finishOpen = null;
    listen(false);
    host.endGesture();
  };
  input.oninput = () => {
    // A removed control cannot report its release, so it never opens a gesture.
    if (!input.isConnected) {
      if (!isColor) apply();
      return;
    }
    if (!open) {
      closeInputGesture();
      open = true;
      finishOpen = finish;
      listen(true);
      host.beginGesture(label);
    }
    apply();
  };
  input.onchange = () => {
    // A picker can send change without input. A slider's change only ends the drag.
    if (isColor) apply();
    finish();
  };
  input.onblur = finish;
}
