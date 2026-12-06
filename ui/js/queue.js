// Task queue: line up several tasks and Sway works through them one after another, each with the full
// quality loop. By default it waits for your sign-off before the next one; in unattended mode it moves on
// when the brain passes the work and leaves the sign-offs for you to review later.
import { h, toast, modeKey } from './ui.js';

// Per mode: tasks queued in private mode are never visible in normal mode (and vice versa).
const KEY = () => modeKey('sway.queue.v1');
const STATUS = {
  waiting: ['Waiting', 'var(--muted)'],
  running: ['Working', 'var(--c-start)'],
  review: ['Needs your sign-off', 'var(--c-warn)'],
  done: ['Done', 'var(--c-ok)'],
  failed: ['Needs attention', 'var(--c-err)'],
  skipped: ['Skipped', 'var(--faint)'],
};
const uid = () => Math.random().toString(36).slice(2, 10);

export class TaskQueue {
  constructor(app) {
    this.app = app;
    this.items = [];
    this.running = false;
    this.current = null;
    try { const s = JSON.parse(localStorage.getItem(KEY()) || '{}'); this.items = (s.items || []).map((i) => (i.status === 'running' ? { ...i, status: 'waiting' } : i)); } catch {}
    this.#build();
  }

  cfg() {
    const q = this.app.settings.queue && typeof this.app.settings.queue === 'object' ? this.app.settings.queue : {};
    return { fresh: q.fresh !== false, unattended: q.unattended === true };
  }

  save() { try { localStorage.setItem(KEY(), JSON.stringify({ items: this.items.slice(-100) })); } catch {} this.render(); this.#badge(); }

  #badge() {
    const n = this.items.filter((i) => i.status === 'waiting' || i.status === 'running').length;
    const b = document.getElementById('btn-queue');
    if (b) { b.dataset.count = n ? String(n) : ''; b.classList.toggle('on', !!this.open); b.classList.toggle('busy', this.running); }
  }

  add(text) {
    text = String(text || '').trim();
    if (!text) return;
    this.items.push({ id: uid(), text, status: 'waiting', added: Date.now() });
    this.save();
    // The open drawer already shows the new task; a toast would only cover the input.
    if (!this.open) toast(`Queued (${this.items.filter((i) => i.status === 'waiting').length} waiting).`, 'success', { timeout: 1800, actions: this.running ? [] : [{ label: 'Start', run: () => this.start() }] });
  }

  start() {
    if (!this.items.some((i) => i.status === 'waiting')) { toast('Nothing waiting in the queue.', 'info'); return; }
    this.running = true;
    this.save();
    this.next();
  }

  pause() { this.running = false; this.save(); }

  /** Starts the next waiting task when Sway is idle. */
  async next() {
    if (!this.running || this.current || this.app.state.isStreaming) return;
    const item = this.items.find((i) => i.status === 'waiting');
    if (!item) {
      this.running = false;
      const done = this.items.filter((i) => i.finishedInRun);
      const sum = `${done.filter((i) => i.status === 'done').length} done · ${done.filter((i) => i.status === 'review').length} to review · ${done.filter((i) => i.status === 'failed').length} need attention`;
      this.items.forEach((i) => delete i.finishedInRun);
      this.save();
      toast(`Queue finished: ${sum}`, 'success', { timeout: 8000 });
      this.app.notify?.send('queue', 'Sway · Queue finished', sum);
      this.app.activity?.log('ok', 'Queue finished', sum);
      return;
    }
    this.current = item;
    item.status = 'running';
    item.started = Date.now();
    this.save();
    this.app.activity?.log('start', `Queue: ${item.text.slice(0, 120)}`);
    if (this.cfg().fresh && this.app.state.sessionFile && this.ranOne) await this.app.newSession();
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
      case 'error': this.finish('failed', note); if (!unattended) this.pause(); break;
      case 'aborted': it.status = 'waiting'; this.current = null; this.pause(); toast('Queue paused (you stopped the task).', 'info'); break;
    }
  }

  finish(status, note = '') {
    const it = this.current;
    if (!it) return;
    it.status = status;
    it.note = note ? String(note).slice(0, 200) : it.note || '';
    it.ended = Date.now();
    it.finishedInRun = true;
    this.current = null;
    this.save();
    // Give the UI a moment (sign-off card, notifications) before starting the next one.
    setTimeout(() => this.next(), 1500);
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
    this.el.classList.toggle('running', this.running);
    const opt = (label, key, val, help) => h('label.qu-opt', { title: help },
      h('input', { type: 'checkbox', checked: val, on: { change: (e) => this.app.updateSettings({ queue: { ...(this.app.settings.queue || {}), [key]: e.target.checked } }).then(() => this.render()) } }), label);
    this.ctrl.replaceChildren(
      h('div.qu-row',
        this.running ? h('button.btn.sm', { on: { click: () => this.pause() } }, 'Pause after this task') : h('button.btn.sm.primary', { disabled: !waiting, on: { click: () => this.start() } }, waiting ? `Start (${waiting})` : 'Start'),
        h('span.spacer'),
        h('button.btn.sm', { title: 'Remove finished tasks', on: { click: () => { this.items = this.items.filter((i) => !['done', 'skipped'].includes(i.status)); this.save(); } } }, 'Clear done')),
      opt('Fresh chat for each task', 'fresh', cfg.fresh, 'Each task starts in a new chat so they don\'t crowd each other\'s context'),
      opt("Don't wait for my sign-off", 'unattended', cfg.unattended, 'Move on when the brain passes the work; review the sign-offs later. Good for overnight runs.'));
    if (!this.items.length) { this.list.replaceChildren(h('div.act-empty', 'Line up tasks here and Sway works through them one by one, each checked against what you asked.')); return; }
    this.list.replaceChildren(...this.items.map((it, idx) => {
      const [label, color] = STATUS[it.status] || STATUS.waiting;
      const move = (d) => { const j = idx + d; if (j < 0 || j >= this.items.length) return; [this.items[idx], this.items[j]] = [this.items[j], this.items[idx]]; this.save(); };
      return h('div.qu-item.s-' + it.status,
        h('div.qu-top', h('span.qu-dot', { style: { background: color } }), h('span.qu-status', { style: { color } }, label),
          it.ended && it.started ? h('span.act-ms', `${Math.round((it.ended - it.started) / 60000) || '<1'} min`) : null, h('span.spacer'),
          it.status === 'waiting' ? h('button.icon-btn.sm', { title: 'Move up', on: { click: () => move(-1) } }, '↑') : null,
          it.status === 'waiting' ? h('button.icon-btn.sm', { title: 'Move down', on: { click: () => move(1) } }, '↓') : null,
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
