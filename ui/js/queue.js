// Task queue: line up several tasks and Sway works through them one after another, each with the full
// quality loop. By default it waits for your sign-off before the next one; in unattended mode it moves on
// when the brain passes the work and leaves the sign-offs for you to review later.
//
// Night shift: unattended, plus it never gives up on quota. When every model is out of quota, the task sleeps
// until the first one resets (Sway reads the reset times from the providers' errors), then carries on where it
// stopped. The PC is kept awake while work is waiting, and a morning report sums it all up.
import { invoke } from './bridge.js';
import { h, toast, modeKey, modal } from './ui.js';
import { keyOf, isFree, isAccountLimit, errorKind } from './router.js';

// Per mode: tasks queued in private mode are never visible in normal mode (and vice versa).
const KEY = () => modeKey('sway.queue.v1');
const STATUS = {
  waiting: ['Waiting', 'var(--muted)'],
  running: ['Working', 'var(--c-start)'],
  review: ['Needs your sign-off', 'var(--c-warn)'],
  done: ['Done', 'var(--c-ok)'],
  failed: ['Needs attention', 'var(--c-err)'],
  sleeping: ['Waiting for a quota reset', 'var(--c-warn)'],
  skipped: ['Skipped', 'var(--faint)'],
};
const uid = () => Math.random().toString(36).slice(2, 10);

export class TaskQueue {
  constructor(app) {
    this.app = app;
    this.items = [];
    this.running = false;
    this.current = null;
    this.sleepTimer = null;
    this.awake = false;
    try { const s = JSON.parse(localStorage.getItem(KEY()) || '{}'); this.items = (s.items || []).map((i) => (i.status === 'running' ? { ...i, status: 'waiting' } : i)); this.shift = s.shift || null; } catch {}
    this.#build();
    // Sway was closed or restarted during a night shift: pick it back up.
    const sleeping = this.items.find((i) => i.status === 'sleeping');
    if (sleeping && this.cfg().nightShift) setTimeout(() => { this.running = true; this.#keepAwake(true); this.#scheduleWake(sleeping); this.save(); }, 4000);
  }

  cfg() {
    const q = this.app.settings.queue && typeof this.app.settings.queue === 'object' ? this.app.settings.queue : {};
    const nightShift = q.nightShift === true;
    return { fresh: q.fresh !== false, unattended: q.unattended === true || nightShift, nightShift, keepAwake: q.keepAwake !== false };
  }

  save() { try { localStorage.setItem(KEY(), JSON.stringify({ items: this.items.slice(-100), shift: this.shift })); } catch {} this.render(); this.#badge(); }

  #badge() {
    const n = this.items.filter((i) => i.status === 'waiting' || i.status === 'running').length;
    const b = document.getElementById('btn-queue');
    if (b) { b.dataset.count = n ? String(n) : ''; b.classList.toggle('on', !!this.open); b.classList.toggle('busy', this.running); }
  }

  /** Adds a task. `cwd`: run it in that folder (scheduled tasks); `quiet`: no toast. */
  add(text, { cwd = null, schedule = null, quiet = false } = {}) {
    text = String(text || '').trim();
    if (!text) return;
    this.items.push({ id: uid(), text, status: 'waiting', added: Date.now(), ...(cwd ? { cwd } : {}), ...(schedule ? { schedule } : {}) });
    this.save();
    // The open drawer already shows the new task; a toast would only cover the input.
    if (!this.open && !quiet) toast(`Queued (${this.items.filter((i) => i.status === 'waiting').length} waiting).`, 'success', { timeout: 1800, actions: this.running ? [] : [{ label: 'Start', run: () => this.start() }] });
  }

  start() {
    if (!this.items.some((i) => i.status === 'waiting' || i.status === 'sleeping')) { toast('Nothing waiting in the queue.', 'info'); return; }
    this.running = true;
    if (this.cfg().nightShift) {
      this.shift = { started: Date.now(), sleeps: 0, sleptMs: 0 };
      this.#keepAwake(true);
    }
    this.save();
    const sleeping = this.items.find((i) => i.status === 'sleeping');
    if (sleeping) { this.wake(sleeping); return; }
    this.next();
  }

  pause() {
    this.running = false;
    clearTimeout(this.sleepTimer);
    this.sleepTimer = null;
    this.#keepAwake(false);
    this.save();
  }

  async #keepAwake(on) {
    on = on && this.cfg().keepAwake;
    if (on === this.awake) return;
    try { this.awake = await invoke('keep_awake', { on }); } catch { this.awake = false; }
  }

  /** Starts the next waiting task when Sway is idle. */
  async next() {
    if (!this.running || this.current || this.app.state.isStreaming) return;
    if (this.items.some((i) => i.status === 'sleeping')) return; // every model is out: wait for the reset
    const item = this.items.find((i) => i.status === 'waiting');
    if (!item) {
      this.running = false;
      this.#keepAwake(false);
      const done = this.items.filter((i) => i.finishedInRun);
      const sum = `${done.filter((i) => i.status === 'done').length} done · ${done.filter((i) => i.status === 'review').length} to review · ${done.filter((i) => i.status === 'failed').length} need attention`;
      const report = this.cfg().nightShift && this.shift ? nightReport(done, this.shift, this.oauthProviders) : null;
      this.items.forEach((i) => delete i.finishedInRun);
      this.shift = null;
      this.save();
      toast(`Queue finished: ${sum}`, 'success', { timeout: 8000, actions: report ? [{ label: 'Night shift report', run: () => this.showReport(report) }] : [] });
      this.app.notify?.send('queue', report ? 'Sway · Night shift finished' : 'Sway · Queue finished', report ? `${sum} · ${report.costLine}` : sum);
      this.app.activity?.log('ok', report ? 'Night shift finished' : 'Queue finished', sum);
      if (report) { this.lastReport = report; this.showReport(report); }
      return;
    }
    this.current = item;
    item.status = 'running';
    item.started = Date.now();
    item.models = [];
    item.cost = 0;
    this.save();
    if (this.cfg().nightShift) this.#loadOauth();
    this.app.activity?.log('start', `Queue: ${item.text.slice(0, 120)}`);
    // A scheduled task runs in its own folder: switch to it first (a fresh chat there).
    const here = (p) => String(p || '').replace(/[\\/]+$/, '').toLowerCase();
    if (item.cwd && here(item.cwd) !== here(this.app.state.cwd)) {
      try { await this.app.openFolder(item.cwd); } catch (e) { this.finish('failed', `couldn't open ${item.cwd}: ${e.message || e}`); return; }
    } else if (this.cfg().fresh && this.app.state.sessionFile && this.ranOne) await this.app.newSession();
    this.ranOne = true;
    try { await this.app.sendPrompt(item.text, []); }
    catch (e) { this.finish('failed', String(e)); }
  }

  /** Called by the app when the current task reaches an end state. */
  event(kind, note = '') {
    const it = this.current;
    if (!it) return;
    const unattended = this.cfg().unattended;
    switch (kind) {
      case 'done': this.finish('done'); break; // quick answer, nothing to sign off
      case 'signoff': // passed the brain's check, waiting for you
        it.status = 'review'; it.note = ''; this.save();
        if (unattended) this.finish('review');
        break;
      case 'waiting': it.status = 'review'; it.note = 'waiting for your go-ahead'; this.save(); if (unattended) this.finish('review', it.note); break;
      case 'approved': this.finish('done'); break;
      case 'rejected': it.status = 'running'; this.save(); break; // goes round again with your notes
      case 'gaveup': this.finish('failed', note); break;
      case 'nomodel': this.outOfModels(note); break;
      case 'error':
        // Night shift: a quota error with every model benched isn't a failure, it's bedtime.
        if (this.cfg().nightShift && (errorKind(note) === 'limit' || isAccountLimit(note)) && this.app.modelsBackIn() > 0) { this.outOfModels(this.app.modelsBackIn()); break; }
        this.finish('failed', note); if (!unattended) this.pause(); break;
      case 'aborted': it.status = 'waiting'; this.current = null; this.pause(); toast('Queue paused (you stopped the task).', 'info'); break;
    }
  }

  /** Every model is out of quota. Night shift sleeps until the first reset; otherwise the task fails. */
  outOfModels(ms) {
    const it = this.current;
    if (!it) return;
    if (!this.cfg().nightShift) { this.finish('failed', 'every model is out of quota'); return; }
    ms = Math.max(60e3, Number(ms) || 30 * 60e3);
    it.status = 'sleeping';
    it.wakeAt = Date.now() + ms + 30e3; // a little after the reset, so it has really cleared
    it.resume = true;
    it.sleptAt = Date.now();
    it.note = `Every model is out of quota. Picks up again at ${new Date(it.wakeAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`;
    this.current = null;
    if (this.shift) this.shift.sleeps++;
    this.save();
    this.app.activity?.log('warn', 'Night shift: waiting for a quota reset', it.note);
    this.app.transcript?.notice('info', `<b>Night shift is waiting for a quota reset.</b> ${it.note} Leave Sway open; the PC stays awake.`);
    this.#scheduleWake(it);
  }

  #scheduleWake(it) {
    clearTimeout(this.sleepTimer);
    // Check every few minutes rather than one long timer: sleep/resume and clock changes can stretch timers.
    const tick = () => {
      if (!this.running || it.status !== 'sleeping') return;
      if (Date.now() >= (it.wakeAt || 0)) { this.wake(it); return; }
      this.sleepTimer = setTimeout(tick, Math.min(5 * 60e3, Math.max(5e3, it.wakeAt - Date.now())));
    };
    tick();
  }

  /** Back from a quota reset: carry on with the task where it stopped. */
  async wake(it) {
    if (this.current || this.app.state.isStreaming) { this.sleepTimer = setTimeout(() => this.wake(it), 15e3); return; }
    if (this.shift && it.sleptAt) this.shift.sleptMs += Math.max(0, Date.now() - it.sleptAt);
    delete it.sleptAt;
    // Give every benched model a fresh chance: the reset has come round.
    for (const m of this.app.modelsCache?.all || []) if (this.app.router.cooldownLeft(keyOf(m)) < 2 * 60e3) this.app.router.clearCooldown(keyOf(m));
    this.current = it;
    it.status = 'running';
    it.note = '';
    this.save();
    this.app.activity?.log('start', `Night shift: back to work on ${it.text.slice(0, 100)}`);
    const msg = it.resume
      ? `Continue this task from where you stopped (it paused because every model was out of quota; the quotas have reset). Check what is already done first, then finish it:\n\n${it.text}`
      : it.text;
    try { await this.app.sendPrompt(msg, []); }
    catch (e) { this.finish('failed', String(e)); }
  }

  /** The app reports each model it switches to, for the morning report. */
  noteModel(m) {
    const it = this.current;
    if (!it || !m) return;
    const k = keyOf(m);
    it.models ||= [];
    if (!it.models.some((x) => x.key === k)) it.models.push({ key: k, name: m.name || m.id, free: isFree(m), provider: m.provider });
  }

  async #loadOauth() {
    try { this.oauthProviders = new Set((await invoke('auth_status')).filter((a) => a.kind === 'oauth').map((a) => a.provider)); } catch { this.oauthProviders = new Set(); }
  }

  finish(status, note = '') {
    const it = this.current;
    if (!it) return;
    it.status = status;
    it.note = note ? String(note).slice(0, 200) : it.note || '';
    it.ended = Date.now();
    it.finishedInRun = true;
    this.current = null;
    // Fresh chat per task, so the session's cost is this task's cost.
    this.app.pi?.send({ type: 'get_session_stats' }).then((st) => { it.cost = Number(st?.cost) || 0; this.save(); }).catch(() => {});
    this.save();
    // Give the UI a moment (sign-off card, notifications) before starting the next one.
    setTimeout(() => this.next(), 1500);
  }

  showReport(r = this.lastReport) {
    if (!r) { toast('No night shift report yet.', 'info'); return; }
    const stat = (n, label) => h('div.ns-stat', h('b', String(n)), h('span', label));
    const body = h('div.modal-body.ns-body',
      h('div.ns-stats', stat(r.done, 'done'), stat(r.review, 'to review'), stat(r.failed, 'need attention'), stat(fmtDur(r.ended - r.started), 'start to finish')),
      h('div.ns-cost' + (r.extra > 0 ? '' : '.free'), r.extra > 0 ? `💳 ${r.costLine}` : `🧾 ${r.costLine}`),
      r.sleeps ? h('p.ns-p', `Every model ran out of quota ${r.sleeps === 1 ? 'once' : `${r.sleeps} times`}; Sway waited ${fmtDur(r.sleptMs)} in total for the resets and carried on by itself.`) : null,
      r.models.length ? h('p.ns-p', 'Models that did the work: ', ...r.models.map((m, i) => h('span', i ? ', ' : '', h('b', m.name), m.free ? ' (free)' : ''))) : null,
      h('div.ns-list', ...r.items.map((i) => h('div.ns-item.s-' + i.status,
        h('span.ns-dot'), h('span.ns-text', i.text.length > 140 ? i.text.slice(0, 140) + '…' : i.text),
        h('span.ns-meta', [STATUS[i.status]?.[0] || i.status, i.mins ? `${i.mins} min` : ''].filter(Boolean).join(' · '))))));
    const m = modal({ title: 'Night shift report', body, footer: [h('button.btn', { on: { click: () => { m.close(); this.toggle(true); } } }, 'Open the queue'), h('button.btn.primary', { on: { click: () => m.close() } }, 'Nice')] });
  }

  /** A sign-off for an earlier queue item you approve later just marks it done. */
  approveLater(id) { const it = this.items.find((i) => i.id === id); if (it) { it.status = 'done'; this.save(); } }

  // ---------------------------------------------------------------- UI
  #build() {
    this.input = h('textarea.q-add', { rows: 2, placeholder: 'Add a task… (Enter to add, Shift+Enter for a new line)', spellcheck: 'true' });
    this.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.add(this.input.value); this.input.value = ''; } });
    this.list = h('div.qu-list');
    this.ctrl = h('div.qu-ctrl');
    this.el = h('aside.activity.queue', { hidden: true },
      h('div.act-head', h('div.act-title', h('span.act-live'), 'Queue'), h('div.act-tools', h('button.icon-btn.act-x', { title: 'Close', on: { click: () => this.toggle(false) } }, '✕'))),
      this.ctrl, this.list, h('div.qu-foot', this.input));
    document.body.append(this.el);
    this.#badge();
  }

  get open() { return this.el && !this.el.hidden; }

  toggle(force) {
    const on = force ?? this.el.hidden;
    if (on && this.app.activity?.open) this.app.activity.toggle(false);
    this.el.hidden = !on;
    document.body.classList.toggle('activity-open', on || !!this.app.activity?.open);
    if (on) { this.render(); this.input.focus(); }
    this.#badge();
  }

  render() {
    if (!this.open) return;
    const cfg = this.cfg();
    const waiting = this.items.filter((i) => i.status === 'waiting').length;
    const sleepingNow = this.items.some((i) => i.status === 'sleeping');
    this.el.classList.toggle('running', this.running);
    const opt = (label, key, val, help) => h('label.qu-opt', { title: help },
      h('input', { type: 'checkbox', checked: val, on: { change: (e) => this.app.updateSettings({ queue: { ...(this.app.settings.queue || {}), [key]: e.target.checked } }).then(() => this.render()) } }), label);
    this.ctrl.replaceChildren(...[
      h('div.qu-row',
        this.running ? h('button.btn.sm', { on: { click: () => this.pause() } }, sleepingNow ? 'Stop waiting' : 'Pause after this task') : h('button.btn.sm.primary', { disabled: !waiting && !sleepingNow, on: { click: () => this.start() } }, cfg.nightShift ? (waiting ? `Start night shift (${waiting})` : 'Start night shift') : waiting ? `Start (${waiting})` : 'Start'),
        h('span.spacer'),
        h('button.btn.sm', { title: 'Recurring tasks: every morning, every weekday at 9, every few hours…', on: { click: () => this.app.scheduler?.show() } }, `Schedules${(this.app.settings.schedules || []).filter((x) => x.enabled).length ? ` (${(this.app.settings.schedules || []).filter((x) => x.enabled).length})` : ''}`),
        h('button.btn.sm', { title: 'Remove finished tasks', on: { click: () => { this.items = this.items.filter((i) => !['done', 'skipped'].includes(i.status)); this.save(); } } }, 'Clear done')),
      h('label.qu-opt.ns-toggle', { title: 'Unattended, and never gives up on quota: when every model is out, it waits for the first reset and carries on. Keeps the PC awake and leaves you a morning report.' },
        h('input', { type: 'checkbox', checked: cfg.nightShift, on: { change: (e) => this.app.updateSettings({ queue: { ...(this.app.settings.queue || {}), nightShift: e.target.checked } }).then(() => { if (!e.target.checked) this.#keepAwake(false); this.render(); }) } }),
        h('span', '🌙 ', h('b', 'Night shift'), ': waits out quota limits and keeps going')),
      cfg.nightShift ? opt('Keep the PC awake while work is waiting', 'keepAwake', cfg.keepAwake, 'Stops Windows from sleeping while Night shift has tasks left (the screen can still turn off)') : null,
      opt('Fresh chat for each task', 'fresh', cfg.fresh, 'Each task starts in a new chat so they don\'t crowd each other\'s context'),
      cfg.nightShift ? null : opt("Don't wait for my sign-off", 'unattended', cfg.unattended, 'Move on when the brain passes the work; review the sign-offs later.'),
      this.lastReport ? h('button.cx-link.ns-last', { on: { click: () => this.showReport() } }, 'Last night shift report') : null].filter(Boolean));
    if (!this.items.length) { this.list.replaceChildren(h('div.act-empty', 'Line up tasks here and Sway works through them one by one, each checked against what you asked.')); return; }
    this.list.replaceChildren(...this.items.map((it, idx) => {
      const [label, color] = STATUS[it.status] || STATUS.waiting;
      const move = (d) => { const j = idx + d; if (j < 0 || j >= this.items.length) return; [this.items[idx], this.items[j]] = [this.items[j], this.items[idx]]; this.save(); };
      return h('div.qu-item.s-' + it.status,
        h('div.qu-top', h('span.qu-dot', { style: { background: color } }), h('span.qu-status', { style: { color } }, label),
          it.ended && it.started ? h('span.act-ms', `${Math.round((it.ended - it.started) / 60000) || '<1'} min`) : null, h('span.spacer'),
          it.status === 'waiting' ? h('button.icon-btn.sm', { title: 'Move up', on: { click: () => move(-1) } }, '↑') : null,
          it.status === 'waiting' ? h('button.icon-btn.sm', { title: 'Move down', on: { click: () => move(1) } }, '↓') : null,
          it.status === 'sleeping' ? h('button.icon-btn.sm', { title: 'Try now instead of waiting', on: { click: () => { it.wakeAt = Date.now(); this.running = true; this.wake(it); } } }, '▶') : null,
          ['failed', 'skipped', 'review'].includes(it.status) ? h('button.icon-btn.sm', { title: 'Run again', on: { click: () => { it.status = 'waiting'; it.note = ''; this.save(); } } }, '↻') : null,
          it.status !== 'running' ? h('button.icon-btn.sm', { title: 'Remove', on: { click: () => { this.items.splice(idx, 1); this.save(); } } }, '✕') : null),
        h('div.qu-text', { title: it.status === 'review' ? 'Show its sign-off in the chat' : '', style: it.status === 'review' ? { cursor: 'pointer' } : null, on: { click: () => {
          const card = document.querySelector(`.signoff[data-q="${it.id}"]`);
          if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 1200); }
          else if (it.status === 'review') toast('Its sign-off is in an earlier chat (fresh chat per task). Open that chat from the sidebar.', 'info');
        } } }, it.text),
        it.note ? h('div.qu-note', it.note) : null);
    }));
  }
}

// ------------------------------------------------------------------ night shift report

const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

/** Sums up a night shift: what got done, how long it took, which models did the work and what it cost. */
export function nightReport(items, shift, oauth = new Set()) {
  const count = (st) => items.filter((i) => i.status === st).length;
  const models = new Map();
  for (const it of items) for (const m of it.models || []) models.set(m.key, m);
  const used = [...models.values()];
  // Free models and subscriptions you already pay for cost nothing extra; only pay-as-you-go keys do.
  const paid = used.filter((m) => !m.free && !oauth.has(m.provider));
  const cost = items.reduce((s, i) => s + (Number(i.cost) || 0), 0);
  const extra = paid.length ? cost : 0;
  return {
    started: shift.started,
    ended: Date.now(),
    done: count('done'),
    review: count('review'),
    failed: count('failed'),
    sleeps: shift.sleeps || 0,
    sleptMs: shift.sleptMs || 0,
    models: used,
    extra,
    costLine: extra > 0 ? `about $${extra.toFixed(2)} in pay-as-you-go API costs` : '$0 extra: free models and your subscriptions only',
    items: items.map((i) => ({ text: i.text, status: i.status, note: i.note || '', mins: i.ended && i.started ? Math.max(1, Math.round((i.ended - i.started) / 60000)) : null })),
  };
}
