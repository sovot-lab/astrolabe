// @ts-check
'use strict';

/**
 * Forwards WebSocket events to the renderer only while the socket is still the current one,
 * so a late close from a replaced connection cannot mark the new one closed.
 * @param {EventTarget} ws
 * @param {(event: { type: string, data?: string }) => void} send
 * @param {() => boolean} isCurrent
 */
function bindLiveSocket(ws, send, isCurrent) {
  for (const type of ['open', 'close', 'error']) {
    ws.addEventListener(type, () => {
      if (isCurrent()) send({ type });
    });
  }
  ws.addEventListener('message', (/** @type {any} */ msg) => {
    if (isCurrent()) send({ type: 'message', data: String(msg.data) });
  });
}

module.exports = { bindLiveSocket };
