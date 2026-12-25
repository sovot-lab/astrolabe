// @ts-check
'use strict';

/**
 * Asks before a window with unsaved work closes. The flag is held here, so a hung renderer is never asked,
 * and "Close without saving" destroys the window whatever the renderer is doing.
 * @param {Pick<Electron.Dialog, 'showMessageBox'>} dialog
 */
function createCloseGuard(dialog) {
  /** @type {WeakSet<object>} */
  const unsaved = new WeakSet();
  return {
    /** @param {Electron.BrowserWindow | undefined} win @param {unknown} flag */
    report(win, flag) {
      if (!win) return;
      if (flag === true) unsaved.add(win);
      else unsaved.delete(win);
    },
    /** @param {Electron.BrowserWindow} win */
    attach(win) {
      let asking = false;
      // A crashed renderer has nothing left to save.
      win.webContents.on('render-process-gone', () => unsaved.delete(win));
      win.on('close', (event) => {
        if (!unsaved.has(win) || win.webContents.isCrashed()) return;
        event.preventDefault();
        if (asking) return;
        asking = true;
        void dialog
          .showMessageBox(win, {
            type: 'warning',
            title: 'Unsaved changes',
            message: 'This project has unsaved changes.',
            detail: 'Keep editing to save them, or close and lose them.',
            buttons: ['Keep editing', 'Close without saving'],
            defaultId: 0,
            cancelId: 0,
            noLink: true,
          })
          .then(({ response }) => {
            if (response === 1) win.destroy();
          })
          .finally(() => {
            asking = false;
          });
      });
    },
  };
}

module.exports = { createCloseGuard };
