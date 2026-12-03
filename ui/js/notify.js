// Desktop notifications: Sway tells you when a task is done, needs your sign-off, asks a question, needs a
// sign-in, hits an error, or the queue finishes, and flashes its taskbar button. Only when you're not
// looking at Sway, so it never nags while you're in it.
import { invoke } from './bridge.js';

export const NOTIFY_KINDS = [
  ['done', 'A task is finished'],
  ['signoff', 'Work is ready for your sign-off'],
  ['question', 'Sway asks you something or needs a sign-in'],
  ['error', 'A task fails or gets stuck'],
  ['queue', 'The queue finishes'],
];

export class Notifier {
  constructor(app) { this.app = app; this.last = new Map(); }

  cfg() {
    const n = this.app.settings.notifications && typeof this.app.settings.notifications === 'object' ? this.app.settings.notifications : {};
    return { on: n.on !== false, kinds: n.kinds || {}, always: n.always === true };
  }

  enabled(kind) {
    const c = this.cfg();
    return c.on && (kind == null || c.kinds[kind] !== false);
  }

  #api() { return window.__TAURI__?.notification || null; }

  async permission() {
    try {
      const api = this.#api();
      if (api?.isPermissionGranted) return (await api.isPermissionGranted()) ? 'granted' : 'default';
      if (window.__TAURI__) return (await invoke('plugin:notification|is_permission_granted')) ? 'granted' : 'default';
      return typeof Notification === 'function' ? Notification.permission : 'unavailable';
    } catch { return 'unavailable'; }
  }

  async request() {
    try {
      const api = this.#api();
      const r = api?.requestPermission ? await api.requestPermission() : window.__TAURI__ ? await invoke('plugin:notification|request_permission') : await Notification.requestPermission();
      return r === 'granted' || r === true;
    } catch { return false; }
  }

  /** Shows a notification of one kind (see NOTIFY_KINDS) unless you're already looking at Sway. */
  async send(kind, title, body = '') {
    if (!this.enabled(kind)) return;
    if (!this.cfg().always && document.hasFocus()) return;
    // The same note twice within a few seconds is noise.
    const key = `${kind}:${title}`;
    if (Date.now() - (this.last.get(key) || 0) < 8000) return;
    this.last.set(key, Date.now());
    body = String(body || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    try {
      if ((await this.permission()) !== 'granted' && !(await this.request())) return;
      const api = this.#api();
      if (api?.sendNotification) api.sendNotification({ title, body });
      else if (window.__TAURI__) await invoke('plugin:notification|notify', { options: { title, body } });
      else new Notification(title, { body });
    } catch { /* notifications are best-effort; the flash below still happens */ }
    try { await window.__TAURI__?.window?.getCurrentWindow?.().requestUserAttention(2); } catch {}
    this.app.activity?.log('info', `Notified: ${title}`, body);
  }
}
