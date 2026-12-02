// Thin wrapper over Tauri's global API. Outside Tauri (plain browser) it falls back to a mock
// backend so the UI can be developed and tested without the desktop shell.

const T = window.__TAURI__;
export const isTauri = Boolean(T && T.core);

let mock = null;
async function getMock() {
  if (!mock) mock = (await import('./mock.js')).createMock();
  return mock;
}

export async function invoke(cmd, args = {}) {
  if (isTauri) return T.core.invoke(cmd, args);
  return (await getMock()).invoke(cmd, args);
}

export async function listen(event, cb) {
  if (isTauri) return T.event.listen(event, (e) => cb(e.payload));
  return (await getMock()).listen(event, cb);
}

/** URL the webview can load for a local file (images, video, audio). */
export function fileSrc(path) {
  if (!path) return '';
  if (/^(https?:|data:|blob:|asset:)/i.test(path)) return path;
  if (isTauri && T.core.convertFileSrc) return T.core.convertFileSrc(path);
  return path;
}

/** Native drag-and-drop (gives real file paths). */
export async function onDragDrop(cb) {
  if (isTauri && T.webview?.getCurrentWebview) {
    return T.webview.getCurrentWebview().onDragDropEvent((e) => cb(e.payload));
  }
  return () => {};
}
