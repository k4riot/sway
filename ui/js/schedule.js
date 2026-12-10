// Scheduled tasks: "every weekday at 9am, fix the failing tests". When one is due, Sway puts the task in the queue
// (in that schedule's folder) and starts it, so it runs unattended with routing and failover like any queued task.
// Schedules run while Sway is open; one missed while it was closed runs once when Sway opens (within 12 hours).

import { invoke, isTauri } from './bridge.js';
import { h, modal, toast, confirmDialog, baseName } from './ui.js';
import { nextRun, lastDue, describe, parseWhen, parseScheduleCommand, KINDS } from './schedule-core.js';

const CATCH_UP_MS = 12 * 3600e3;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const uid = () => Math.random().toString(36).slice(2, 10);

export class Scheduler {
  constructor(app) {
    this.app = app;
    this.timer = null;
  }

  get list() { return Array.isArray(this.app.settings.schedules) ? this.app.settings.schedules : []; }

  async save(list) {
    await this.app.updateSettings({ schedules: list });
    this.render?.();
  }

  /** Starts the clock. Runs anything missed while Sway was closed (recently enough), then checks every 30s. */
  start() {
    clearInterval(this.timer);
    const now = Date.now();
    let changed = false;
    const list = this.list.map((s) => {
      if (!s.enabled) return s;
      const due = lastDue(s.rule, now);
      const missed = due && due > (s.lastRun || s.created || 0) && now - due < CATCH_UP_MS;
      // Whatever happened while Sway was closed, the regular clock restarts from now.
      if (missed || !s.nextAt || s.nextAt <= now) { changed = true; return { ...s, pendingCatchUp: !!missed, nextAt: nextRun(s.rule, now + 1000) }; }
      return s;
    });
    if (changed) this.app.updateSettings({ schedules: list }).then(() => setTimeout(() => this.tick(true), 6000));
    this.timer = setInterval(() => this.tick(), 30e3);
  }

  tick(catchUp = false) {
    const now = Date.now();
    const due = this.list.filter((s) => s.enabled && (s.pendingCatchUp || (s.nextAt && now >= s.nextAt)));
    if (!due.length) return;
    for (const s of due) this.fire(s, catchUp && s.pendingCatchUp);
  }

  fire(s, late = false) {
    const q = this.app.queue;
    q.add(s.task, { cwd: s.cwd, schedule: s.id, quiet: true });
    const list = this.list.map((x) => (x.id === s.id ? { ...x, lastRun: Date.now(), nextAt: nextRun(x.rule, Date.now() + 60e3), pendingCatchUp: false, runs: (x.runs || 0) + 1 } : x));
    this.save(list);
    this.app.activity?.log('start', `Scheduled task${late ? ' (missed while Sway was closed)' : ''}: ${s.task.slice(0, 100)}`, describe(s.rule));
    this.app.notify?.send?.('queue', 'Sway · Scheduled task started', s.task.slice(0, 120));
    toast(`Scheduled task started: ${s.task.slice(0, 80)}${s.task.length > 80 ? '…' : ''}`, 'info', { timeout: 6000 });
    if (!q.running) q.start();
  }

  async add({ task, rule, cwd }) {
    const s = { id: uid(), task, rule: rule.kind === 'hours' ? { ...rule, anchor: rule.anchor || Date.now() } : rule, cwd: cwd || this.app.state.cwd, enabled: true, created: Date.now(), lastRun: 0, runs: 0 };
    s.nextAt = nextRun(s.rule, Date.now() + 1000);
    await this.save([...this.list, s]);
    return s;
  }

  /** `/schedule` (opens the window) or `/schedule every weekday at 9am: fix the tests`. */
  async command(arg) {
    const a = String(arg || '').trim();
    if (!a) { this.show(); return; }
    const p = parseScheduleCommand(a);
    if (!p) { this.show({ task: a }); return; }
    const s = await this.add(p);
    toast(`Scheduled: ${describe(s.rule).toLowerCase()} in ${baseName(s.cwd) || 'this folder'}. Next run ${when(s.nextAt)}.`, 'success', { timeout: 7000, actions: [{ label: 'Schedules', run: () => this.show() }] });
  }

  // ---- window -------------------------------------------------------------------------------------------

  show(prefill = {}) {
    const listEl = h('div.sch-list');
    const task = h('textarea.sch-task', { rows: 2, placeholder: 'What should Sway do? e.g. Run the tests and fix anything that fails', spellcheck: false }, prefill.task || '');
    const kind = h('select.sch-kind', ...Object.entries(KINDS).map(([k, label]) => h('option', { value: k }, label)));
    const time = h('input.sch-time', { type: 'time', value: '09:00' });
    const day = h('select.sch-day', ...DAYS.map((d, i) => h('option', { value: String(i), selected: i === 1 }, d)));
    const every = h('select.sch-every', ...[1, 2, 3, 4, 6, 8, 12].map((n) => h('option', { value: String(n), selected: n === 3 }, n === 1 ? 'hour' : `${n} hours`)));
    const words = h('input.sch-words', { placeholder: 'or type it: every weekday at 9am', spellcheck: false });
    let folder = this.app.state.cwd || '';
    const folderBtn = h('button.btn.sm', { title: folder, on: { click: async () => { const p = await invoke('pick_folder', { start: folder || null }).catch(() => null); if (p) { folder = p; folderBtn.textContent = baseName(p); folderBtn.title = p; } } } }, baseName(folder) || 'Pick a folder');
    const sync = () => {
      const k = kind.value;
      time.hidden = k === 'hours';
      day.hidden = k !== 'weekly';
      every.hidden = k !== 'hours';
    };
    kind.addEventListener('change', sync);
    words.addEventListener('input', () => {
      const r = parseWhen(words.value);
      words.classList.toggle('bad', !!words.value.trim() && !r);
      if (!r) return;
      kind.value = r.kind;
      if (r.time) time.value = r.time;
      if (r.day != null) day.value = String(r.day);
      if (r.every) every.value = String([1, 2, 3, 4, 6, 8, 12].reduce((a, b) => (Math.abs(b - r.every) < Math.abs(a - r.every) ? b : a)));
      sync();
    });
    sync();
    const addBtn = h('button.btn.primary', { on: { click: async () => {
      const t = task.value.trim();
      if (!t) { task.focus(); return; }
      if (!folder) { toast('Pick the folder it should work in.', 'info'); return; }
      const k = kind.value;
      const rule = k === 'hours' ? { kind: k, every: Number(every.value) } : k === 'weekly' ? { kind: k, day: Number(day.value), time: time.value } : { kind: k, time: time.value };
      await this.add({ task: t, rule, cwd: folder });
      task.value = '';
      words.value = '';
      toast('Scheduled.', 'success', { timeout: 1800 });
    } } }, 'Add schedule');

    this.render = () => {
      if (!listEl.isConnected && this.rendered) return;
      this.rendered = true;
      const list = this.list;
      listEl.replaceChildren(...(list.length ? list.map((s) => this.row(s)) : [h('div.sch-empty', 'No scheduled tasks yet. Add one below: for example, every weekday at 9am, "run the tests and fix anything that fails".')]));
    };
    this.rendered = false;
    this.render();
    // Ready-made recurring jobs: one click fills in the form.
    const presets = [
      ['Morning test run', 'Run all the tests. If anything fails, find the cause and fix it, then run them again. Summarise what you fixed.', 'weekdays', '08:30'],
      ['Nightly dependency update', 'Update the project\'s dependencies to their latest safe versions, fix anything that breaks, and run the tests. Don\'t do major-version upgrades without telling me.', 'daily', '02:00'],
      ['Weekly docs refresh', 'Read the code and bring the README and docs up to date with how it works now. Don\'t describe features that don\'t exist.', 'weekly', '17:00'],
      ['Weekly code health', 'Look for bugs, dead code and risky patterns added in the last week (git log). Fix the small, safe ones and list the rest for me.', 'weekly', '10:00'],
    ];
    const presetRow = h('div.sch-presets', h('span.sch-label', 'Quick start:'), ...presets.map(([label, t, k, tm]) => h('button.btn.sm', { on: { click: () => { task.value = t; kind.value = k; time.value = tm; if (k === 'weekly') day.value = '5'; sync(); task.focus(); } } }, label)));
    const body = h('div.modal-body.sch-body',
      listEl,
      h('div.sch-new',
        h('div.sch-h', 'New scheduled task'),
        presetRow,
        task,
        h('div.sch-when', kind, day, time, h('span.sch-every-wrap', every), words),
        h('div.sch-when', h('span.sch-label', 'In'), folderBtn, h('span.spacer'), addBtn)),
      h('small.sch-tip', 'Scheduled tasks run through the queue, unattended, while Sway is open. If Sway was closed at the time, the task runs once when you open it (within 12 hours). Turn on Night shift in the queue to have them wait out quota limits.'),
      isTauri && /Windows/i.test(navigator.userAgent) ? this.autostartToggle() : null);
    modal({ title: 'Scheduled tasks', subtitle: 'Sway does recurring jobs for you: tests, dependency updates, reports…', body, wide: true, onClose: () => { this.render = null; } });
  }

  row(s) {
    const toggle = h('input', { type: 'checkbox', checked: !!s.enabled, title: s.enabled ? 'On' : 'Off', on: { change: (e) => this.save(this.list.map((x) => (x.id === s.id ? { ...x, enabled: e.target.checked, nextAt: nextRun(x.rule, Date.now() + 1000) } : x))) } });
    return h('div.sch-row' + (s.enabled ? '' : '.off'),
      h('label.sch-switch', toggle),
      h('div.sch-main',
        h('div.sch-title', s.task),
        h('div.sch-meta', describe(s.rule), ' · in ', h('b', { title: s.cwd }, baseName(s.cwd) || s.cwd), s.enabled ? ` · next ${when(s.nextAt)}` : ' · paused', s.lastRun ? ` · last ran ${when(s.lastRun)}` : '')),
      h('button.btn.sm', { title: 'Run it now', on: { click: () => this.fire(s) } }, 'Run now'),
      h('button.icon-btn.sch-del', { title: 'Delete', 'aria-label': 'Delete', on: { click: async () => { if (await confirmDialog({ title: 'Delete this schedule?', message: s.task.slice(0, 200), okLabel: 'Delete', danger: true })) this.save(this.list.filter((x) => x.id !== s.id)); } } }, '✕'));
  }

  autostartToggle() {
    const box = h('input', { type: 'checkbox' });
    invoke('autostart_get').then((on) => { box.checked = !!on; }).catch(() => {});
    box.addEventListener('change', () => invoke('autostart_set', { on: box.checked }).then(() => toast(box.checked ? 'Sway will open when you sign in to Windows.' : 'Sway won\'t open by itself anymore.', 'success', { timeout: 2500 })).catch((e) => { box.checked = !box.checked; toast(String(e), 'error'); }));
    return h('label.sch-autostart', box, h('span', h('b', 'Open Sway when I sign in to Windows'), ' so scheduled tasks don\'t get missed'));
  }
}

function when(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return `today ${t}`;
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow ${t}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `yesterday ${t}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${t}`;
}
