// Private mode: PIN lock screen with an on-screen keypad, first-run setup (PIN → confirm → models),
// switching in and out, and idle auto-lock. The backend (private.rs) keeps all private data apart.

import { invoke } from './bridge.js';
import { h, toast, confirmDialog, inputDialog, modal, topModal } from './ui.js';
import { groupedChecklist } from './modelui.js';
import { keyOf } from './router.js';

const MIN_PIN = 4;
const MAX_PIN = 12;
export const SWITCH_KEY = 'pi-app.mode-switch';

export const LOCK_ICON = '<svg viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/><circle cx="12" cy="15.5" r="1.3"/></svg>';
export const SHIELD_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/><rect x="9" y="11" width="6" height="5" rx="1.2"/><path d="M10.3 11V9.6a1.7 1.7 0 0 1 3.4 0V11"/></svg>';
const BACK_ICON = '<svg viewBox="0 0 24 24"><path d="M9 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-6-6z"/><path d="m12.5 10 4 4m0-4-4 4"/></svg>';
const GO_ICON = '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

/**
 * Full-window lock screen. Resolves with the PIN that passed `check`, or null if cancelled.
 * opts: { title, subtitle, step?, check(pin) -> Promise<string|null> (error text or null), cancellable, footer? }
 */
function keypad(opts) {
  return new Promise((resolve) => {
    let pin = '';
    let busy = false;
    let lockTimer = 0;
    const dots = h('div.pk-dots', { 'aria-live': 'polite' });
    const msg = h('div.pk-msg', { role: 'status' });
    const card = h('div.pk-card');
    const keys = [];

    const drawDots = () => {
      const n = Math.max(MIN_PIN, pin.length + (pin.length < MAX_PIN && pin.length >= MIN_PIN ? 1 : 0));
      dots.replaceChildren(...Array.from({ length: n }, (_, i) => h('i' + (i < pin.length ? '.on' : '') + (i >= MIN_PIN && i >= pin.length ? '.ghost' : ''))));
      dots.setAttribute('aria-label', `${pin.length} digits entered`);
      go.disabled = busy || pin.length < MIN_PIN;
    };
    const setMsg = (text, kind = '') => { msg.textContent = text || ''; msg.className = 'pk-msg' + (kind ? ' ' + kind : ''); };
    const press = (d) => {
      if (busy || card.classList.contains('locked') || pin.length >= MAX_PIN) return;
      pin += d;
      setMsg('');
      drawDots();
    };
    const back = () => { if (busy) return; pin = pin.slice(0, -1); drawDots(); };
    const shake = () => { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); };
    const lockFor = (ms) => {
      clearInterval(lockTimer);
      const until = Date.now() + ms;
      card.classList.add('locked');
      const tick = () => {
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left <= 0) { clearInterval(lockTimer); card.classList.remove('locked'); setMsg(''); return; }
        setMsg(`Too many wrong PINs. Try again in ${left}s.`, 'err');
      };
      tick();
      lockTimer = setInterval(tick, 500);
    };
    const submit = async () => {
      if (busy || pin.length < MIN_PIN || card.classList.contains('locked')) return;
      busy = true;
      card.classList.add('busy');
      drawDots();
      setMsg('Checking…');
      let err = null;
      try { err = await opts.check(pin); } catch (e) { err = String(e?.message || e); }
      busy = false;
      card.classList.remove('busy');
      if (!err) { finish(pin); return; }
      pin = '';
      drawDots();
      shake();
      setMsg(err, 'err');
      if (opts.lockState) {
        const st = await opts.lockState().catch(() => null);
        if (st?.lockedForMs > 0) lockFor(st.lockedForMs);
      }
    };

    const key = (label, onClick, cls = '', aria) => {
      const b = h('button.pk-key' + cls, { type: 'button', 'aria-label': aria || label, on: { click: onClick } });
      if (label.startsWith('<svg')) b.innerHTML = label; else b.append(h('span', label));
      keys.push(b);
      return b;
    };
    const go = key(GO_ICON, submit, '.go', 'Unlock');
    const grid = h('div.pk-grid',
      ...'123456789'.split('').map((d) => key(d, () => press(d))),
      key(BACK_ICON, back, '.fn', 'Delete'),
      key('0', () => press('0')),
      go);

    card.append(...[
      h('div.pk-lock', { html: LOCK_ICON }),
      opts.step ? h('div.pk-step', opts.step) : null,
      h('h2.pk-title', opts.title),
      opts.subtitle ? h('p.pk-sub', opts.subtitle) : null,
      dots, msg, grid,
      h('div.pk-foot',
        opts.cancellable !== false ? h('button.pk-link', { type: 'button', on: { click: () => finish(null) } }, opts.cancelLabel || 'Cancel') : null,
        opts.footer || null),
    ].filter(Boolean));
    const root = h('div.pk-screen', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.title }, h('div.pk-glow'), card);

    const onKey = (e) => {
      if (topModal() || root.classList.contains('under')) return; // a dialog above the keypad has focus
      if (/^[0-9]$/.test(e.key)) { e.preventDefault(); press(e.key); flash(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); back(); }
      else if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'Escape' && opts.cancellable !== false) { e.preventDefault(); finish(null); }
      e.stopPropagation();
    };
    const flash = (d) => {
      const b = keys.find((k) => k.textContent === d);
      if (!b) return;
      b.classList.add('press');
      setTimeout(() => b.classList.remove('press'), 120);
    };
    function finish(v) {
      clearInterval(lockTimer);
      document.removeEventListener('keydown', onKey, true);
      root.classList.add('out');
      setTimeout(() => root.remove(), 180);
      resolve(v);
    }
    document.addEventListener('keydown', onKey, true);
    document.body.append(root);
    drawDots();
    if (opts.initialLockMs > 0) lockFor(opts.initialLockMs);
    requestAnimationFrame(() => root.classList.add('in'));
  });
}

export class PrivateMode {
  constructor(app, status) {
    this.app = app;
    this.status = status || { configured: false, active: false };
    this.active = !!this.status.active;
    this.lastActivity = Date.now();
    this.locked = false;
  }

  /** Called once at startup: theme + idle auto-lock. */
  init() {
    document.documentElement.toggleAttribute('data-private', this.active);
    this.renderButton();
    if (!this.active) return;
    const bump = () => { this.lastActivity = Date.now(); };
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'pointermove']) window.addEventListener(ev, bump, { passive: true, capture: true });
    setInterval(() => this.checkIdle(), 15_000);
  }

  renderButton() {
    const btn = document.getElementById('btn-private');
    if (!btn) return;
    btn.classList.toggle('on', this.active);
    btn.querySelector('span').textContent = this.active ? 'Leave private mode' : 'Private mode';
    btn.title = this.active ? 'Back to normal mode (private data stays locked away)' : 'Private mode: a separate, PIN-locked workspace';
    const lock = document.getElementById('btn-lock');
    if (lock) lock.hidden = !this.active;
    const badge = document.getElementById('private-badge');
    if (badge) badge.hidden = !this.active;
  }

  async toggle() {
    if (this.active) return this.leave();
    return this.open();
  }

  async refreshStatus() {
    try { this.status = await invoke('private_status'); } catch { /* keep */ }
    return this.status;
  }

  /** Normal → private: unlock (or first-run setup), then switch the backend and reload. */
  async open() {
    const st = await this.refreshStatus();
    if (this.app.state.isStreaming && !(await confirmDialog({ title: 'Switch to private mode?', message: 'pi is still working; the current run will be stopped.', okLabel: 'Switch' }))) return;
    if (!st.configured) return this.setup();
    const pin = await keypad({
      title: 'Private mode',
      subtitle: 'Enter your PIN',
      initialLockMs: st.lockedForMs,
      check: async (p) => { try { await invoke('private_enter', { pin: p }); return null; } catch (e) { return String(e); } },
      lockState: () => invoke('private_status').then((s) => ({ lockedForMs: s.lockedForMs })),
      footer: h('button.pk-link.dim', { type: 'button', on: { click: () => this.forgot() } }, 'Forgot PIN?'),
    });
    if (pin) this.reloadInto(true);
  }

  async setup() {
    let pin = null;
    for (;;) {
      const first = await keypad({
        step: 'Step 1 of 3',
        title: 'Create a PIN',
        subtitle: `Choose ${MIN_PIN}–${MAX_PIN} digits. You'll need it every time you open private mode.`,
        check: async () => null,
      });
      if (!first) return;
      const again = await keypad({
        step: 'Step 2 of 3',
        title: 'Confirm your PIN',
        subtitle: 'Enter the same PIN again.',
        cancelLabel: 'Start over',
        check: async (p) => (p === first ? null : "PINs don't match. Try again."),
      });
      if (again) { pin = first; break; }
    }
    const models = await this.pickModels({ step: 'Step 3 of 3', initial: this.app.state.model ? [keyOf(this.app.state.model)] : [] });
    if (!models) return;
    try {
      await invoke('private_setup', { pin, models });
      await invoke('private_enter', { pin });
    } catch (e) { toast(`Couldn't set up private mode: ${e}`, 'error'); return; }
    this.reloadInto(true, { welcome: true });
  }

  /** Model chooser used by setup and by Settings → Private mode. Resolves with keys or null. */
  async pickModels({ step, initial = [], title = 'Models for private mode' } = {}) {
    let models = [];
    try { models = await this.app.getModels(true, { all: true }); } catch (e) { toast(`Couldn't load models: ${e.message}`, 'error'); return null; }
    if (!models.length) { toast('pi has no models configured yet. Log in or add a provider first.', 'warning'); return null; }
    const selected = new Set(initial.filter((k) => models.some((m) => keyOf(m) === k)));
    return new Promise((resolve) => {
      const count = h('span.pm-count');
      const ok = h('button.btn.primary.private-cta', { type: 'button' }, step ? 'Create private mode' : 'Save');
      const sync = () => {
        count.textContent = selected.size ? `${selected.size} selected` : 'Pick at least one';
        ok.disabled = !selected.size;
      };
      const list = groupedChecklist({ models, selected, height: '46vh', badge: (k) => h('span', this.app.isUncensored(k) ? h('span.cap', { style: { marginLeft: '6px', color: '#e07a4f' } }, 'uncensored') : null, [...selected][0] === k ? h('span.cap', { style: { marginLeft: '6px', color: 'var(--accent)' } }, 'default') : null), onToggle: (k, on) => { if (on) selected.add(k); else selected.delete(k); sync(); } });
      let done = false;
      const m = modal({
        title: step ? `${step} · ${title}` : title,
        subtitle: 'Only these models are used in private mode. Abliterated/uncensored ones (marked) are tried first; tick a few of your smartest normal models too, as the fallback. You can change this later in Settings.',
        wide: true,
        className: 'private-modal',
        body: h('div.modal-body', list.el),
        footer: [count, h('span.spacer'), h('button.btn', { type: 'button', on: { click: () => m.close() } }, 'Cancel'), ok],
        onClose: () => { if (!done) resolve(null); },
      });
      ok.addEventListener('click', () => {
        if (!selected.size) return;
        done = true;
        // Keep the order the user ticked them in (Set preserves insertion order).
        resolve([...selected]);
        m.close();
      });
      sync();
    });
  }

  async leave() {
    if (this.app.state.isStreaming && !(await confirmDialog({ title: 'Leave private mode?', message: 'pi is still working; the current run will be stopped.', okLabel: 'Leave' }))) return;
    try { await invoke('private_leave'); } catch (e) { toast(String(e), 'error'); return; }
    this.reloadInto(false);
  }

  /** Remembers the folder across the reload, plays the transition and reloads the UI. */
  reloadInto(priv, extra = {}) {
    try { sessionStorage.setItem(SWITCH_KEY, JSON.stringify({ cwd: this.app.state.cwd, private: priv, ...extra })); } catch { /* ignore */ }
    const veil = h('div.mode-veil' + (priv ? '.to-private' : '.to-normal'), h('div.mv-icon', { html: priv ? SHIELD_ICON : '<svg viewBox="0 0 24 24"><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/></svg>' }), h('div.mv-text', priv ? 'Private mode' : 'Normal mode'));
    document.body.append(veil);
    requestAnimationFrame(() => veil.classList.add('in'));
    setTimeout(() => location.reload(), 420);
  }

  // ---------------------------------------------------------------- auto-lock
  checkIdle() {
    const mins = Number(this.app.settings.autoLockMinutes ?? 15);
    if (!this.active || this.locked || !mins) return;
    if (Date.now() - this.lastActivity >= mins * 60_000) this.lock();
  }

  async lock() {
    if (!this.active || this.locked) return;
    this.locked = true;
    document.documentElement.classList.add('private-locked');
    const pin = await keypad({
      title: 'Private mode is locked',
      subtitle: 'Enter your PIN to continue. pi keeps working in the background.',
      cancelLabel: 'Leave private mode',
      check: async (p) => { try { await invoke('private_unlock', { pin: p }); return null; } catch (e) { return String(e); } },
      lockState: () => invoke('private_status').then((s) => ({ lockedForMs: s.lockedForMs })),
    });
    this.locked = false;
    this.lastActivity = Date.now();
    if (!pin) { this.leave(); return; }
    document.documentElement.classList.remove('private-locked');
  }

  // ---------------------------------------------------------------- PIN management
  async changePin() {
    const old = await keypad({ title: 'Change PIN', subtitle: 'Enter your current PIN', check: async (p) => { try { await invoke('private_unlock', { pin: p }); return null; } catch (e) { return String(e); } }, lockState: () => invoke('private_status').then((s) => ({ lockedForMs: s.lockedForMs })) });
    if (!old) return;
    for (;;) {
      const next = await keypad({ title: 'New PIN', subtitle: `${MIN_PIN}–${MAX_PIN} digits`, check: async () => null });
      if (!next) return;
      const again = await keypad({ title: 'Confirm new PIN', subtitle: 'Enter it once more', cancelLabel: 'Start over', check: async (p) => (p === next ? null : "PINs don't match.") });
      if (!again) continue;
      try { await invoke('private_change_pin', { oldPin: old, newPin: next }); toast('PIN changed.', 'success'); } catch (e) { toast(String(e), 'error'); }
      return;
    }
  }

  async forgot() {
    const screen = document.querySelector('.pk-screen');
    screen?.classList.add('under');
    const typed = await inputDialog({
      title: 'Reset private mode?',
      placeholder: 'Type RESET to confirm',
      okLabel: 'Erase private mode',
      help: 'There is no way to recover a forgotten PIN. Resetting permanently erases private mode: its chats, Pi Brain memory, settings and PIN. Normal mode is not affected.',
    });
    screen?.classList.remove('under');
    if (typed == null) return;
    if (typed.trim() !== 'RESET') { toast('Not reset: you need to type RESET exactly.', 'info'); return; }
    try {
      await invoke('private_reset');
      document.querySelector('.pk-screen .pk-link')?.click();
      toast('Private mode was erased. Click Private mode to set it up again.', 'success', { timeout: 7000 });
    } catch (e) { toast(String(e), 'error'); }
  }
}
