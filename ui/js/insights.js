// Insights: what every model actually did for you. The brain uses the track record to route,
// the Stats page shows it (and what free and subscription models saved), and the Usage meter
// shows today's tokens, every account and when each benched model comes back.

import { h, modal, toast, modeKey } from './ui.js';
import { keyOf, isFree } from './router.js';
import { isSubscription } from './modelui.js';

// Per mode: private mode's track record and usage never mix with normal mode's.
const OUT_KEY = () => modeKey('sway.outcomes.v1');
const USE_KEY = () => modeKey('sway.usage.v1');
const MONTH_KEY = () => modeKey('sway.spend.months');
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') || d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* full or blocked */ } };
const fmtTok = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);
const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`; };
// Price used to estimate what a task would have cost on a pay-per-token frontier model.
const REF = { input: 5, output: 25, name: 'a pay-per-token frontier model' };

export class Insights {
  constructor(app) { this.app = app; this.out = load(OUT_KEY(), {}); this.use = load(USE_KEY(), {}); this.months = load(MONTH_KEY(), {}); }

  /** One finished task: did the model's work hold up, how long, how many tokens. */
  record(model, { ok, ms = 0, tokens = 0, kind = 'task' } = {}) {
    if (!model) return;
    const k = typeof model === 'string' ? model : keyOf(model);
    const m = (this.out[k] ||= { name: model.name || k, kinds: {} });
    if (model.name) m.name = model.name;
    const r = (m.kinds[kind] ||= { ok: 0, fail: 0, ms: 0, tokens: 0, n: 0 });
    ok ? r.ok++ : r.fail++;
    r.n++; r.ms += ms; r.tokens += tokens;
    save(OUT_KEY(), this.out);
  }

  /** Tokens and cost per model per day, from every assistant message. */
  usage(msg, model) {
    if (!msg?.usage) return;
    const d = day();
    const u = (this.use[d] ||= {});
    const k = model ? keyOf(model) : `${msg.provider}/${msg.model}`;
    const e = (u[k] ||= { name: model?.name || msg.model, input: 0, output: 0, cost: 0, n: 0, free: !!(model && (isFree(model) || isSubscription(model))) });
    e.input += msg.usage.input || 0; e.output += msg.usage.output || 0; e.n++;
    e.cost += msg.usage.cost?.total || 0;
    // Monthly spend on pay-per-token models, for the budget (kept for a year).
    if (!e.free && msg.usage.cost?.total) {
      const mo = new Date().toISOString().slice(0, 7);
      this.months[mo] = (this.months[mo] || 0) + msg.usage.cost.total;
      for (const key of Object.keys(this.months).sort().slice(0, -12)) delete this.months[key];
      save(MONTH_KEY(), this.months);
      this.app.checkBudget?.();
    }
    // Keep two weeks.
    for (const key of Object.keys(this.use).sort().slice(0, -14)) delete this.use[key];
    save(USE_KEY(), this.use);
  }

  /** Short track record lines for the brain's prompt (only models with history). */
  summaryFor(models, kind) {
    const lines = [];
    for (const m of models) {
      const rec = this.out[keyOf(m)]; if (!rec) continue;
      const r = rec.kinds[kind] && rec.kinds[kind].n >= 2 ? rec.kinds[kind] : Object.values(rec.kinds).reduce((a, x) => ({ ok: a.ok + x.ok, fail: a.fail + x.fail, ms: a.ms + x.ms, n: a.n + x.n }), { ok: 0, fail: 0, ms: 0, n: 0 });
      if (r.n < 2) continue;
      lines.push(`${m.name || m.id}: ${r.ok}/${r.n} succeeded, avg ${fmtDur(r.ms / r.n)}${rec.kinds[kind] && rec.kinds[kind].n >= 2 ? ` on ${kind} tasks` : ''}`);
    }
    return lines.slice(0, 12);
  }

  /** Success rate (0..1) for ranking, or null with no history. */
  rate(model) {
    const rec = this.out[keyOf(model)]; if (!rec) return null;
    let ok = 0, n = 0; for (const r of Object.values(rec.kinds)) { ok += r.ok; n += r.n; }
    return n >= 3 ? ok / n : null;
  }

  totals() {
    const rows = []; let saved = 0, spent = 0, freeTasks = 0, tasks = 0;
    const all = this.app.modelsCache?.all || [];
    for (const [k, rec] of Object.entries(this.out)) {
      let ok = 0, n = 0, ms = 0, tok = 0;
      for (const r of Object.values(rec.kinds)) { ok += r.ok; n += r.n; ms += r.ms; tok += r.tokens; }
      const model = all.find((m) => keyOf(m) === k);
      const free = model ? isFree(model) || isSubscription(model) : false;
      tasks += n; if (free) freeTasks += n;
      rows.push({ k, name: rec.name, ok, n, ms, tok, free });
    }
    for (const u of Object.values(this.use)) for (const e of Object.values(u)) {
      if (!e.free) spent += e.cost;
      if (e.free) saved += (e.input * REF.input + e.output * REF.output) / 1e6;
    }
    // Leaderboard order: success rate smoothed toward 50% for models with few tasks (so one lucky task doesn't
    // win), then speed.
    for (const r of rows) r.score = (r.ok + 1) / (r.n + 2);
    rows.sort((a, b) => (b.n >= 2) - (a.n >= 2) || b.score - a.score || (a.ms / Math.max(1, a.n)) - (b.ms / Math.max(1, b.n)));
    return { rows, saved, spent, freeTasks, tasks };
  }

  showStats() {
    const t = this.totals();
    const pct = t.tasks ? Math.round((t.freeTasks / t.tasks) * 100) : 0;
    const card = (big, small, cls = '') => h('div.in-card' + cls, h('div.in-big', big), h('div.in-small', small));
    const body = h('div.modal-body',
      h('div.in-cards',
        card(`$${t.saved.toFixed(2)}`, `saved by free & subscription models (vs ${REF.name})`, '.good'),
        card(t.tasks ? `${pct}%` : '—', t.tasks ? `of ${t.tasks} task${t.tasks === 1 ? '' : 's'} done without paying per token` : 'tasks done without paying per token (none yet)'),
        card(`$${t.spent.toFixed(2)}`, 'spent on pay-per-token models (last 14 days)')),
      t.rows.length ? h('table.in-table',
        h('thead', h('tr', h('th', 'Model'), h('th', 'Tasks'), h('th', 'Success'), h('th', 'Avg time'), h('th', 'Tokens'))),
        h('tbody', t.rows.map((r, i) => h('tr',
          h('td', r.n >= 2 && i < 3 ? h('span.in-medal', ['🥇', '🥈', '🥉'][i] + ' ') : null, r.name, r.free ? h('span.in-free', 'free / plan') : null),
          h('td', String(r.n)),
          h('td', h('span.in-bar', h('i', { style: { width: `${Math.round((r.ok / Math.max(1, r.n)) * 100)}%` } })), ` ${Math.round((r.ok / Math.max(1, r.n)) * 100)}%`),
          h('td', fmtDur(r.ms / Math.max(1, r.n))),
          h('td', fmtTok(r.tok))))))
        : h('div.help', { style: { marginTop: '14px' } }, 'No tasks recorded yet. The brain learns from every task it routes: which models finish the job, how fast, and how much they use.'),
      h('div.help', { style: { marginTop: '12px' } }, 'The local brain reads this track record when it picks a model, so routing gets better the more you use Sway.'));
    const m = modal({ title: 'Leaderboard', subtitle: 'Which models actually do best on your own work (ranked by tasks finished, then speed)', body, wide: true,
      footer: [h('button.btn', { on: { click: () => { if (confirm('Clear all recorded stats?')) { this.out = {}; this.use = {}; save(OUT_KEY(), {}); save(USE_KEY(), {}); m.close(); toast('Stats cleared.', 'info'); } } } }, 'Reset'), h('span.spacer'), h('button.btn.primary', { on: { click: () => m.close() } }, 'Done')] });
  }

  /** Once a week: what Sway did for you in the last 7 days. */
  async maybeWeekly() {
    const key = modeKey('sway.weekly.last');
    const last = Number(localStorage.getItem(key) || 0);
    if (Date.now() - last < 7 * 86400e3) return;
    try { localStorage.setItem(key, String(Date.now())); } catch { /* ignore */ }
    if (!last) return; // start counting from the first launch
    const { weekRecap } = await import('./money.js');
    const w = weekRecap(this.use, this.out, REF);
    if (!w.calls) return;
    const card = (big, small) => h('div.in-card', h('div.in-big', big), h('div.in-small', small));
    const body = h('div.modal-body', h('div.in-cards',
      card(String(w.calls), 'model calls made for you'),
      card(fmtTok(w.tokens), 'tokens of work'),
      card(`$${w.saved.toFixed(2)}`, 'saved by free and subscription models'),
      card(`$${w.spent.toFixed(2)}`, 'spent on pay-per-token models')));
    const m = modal({ title: 'Your week with Sway', subtitle: 'The last 7 days', body, wide: true, footer: [h('button.btn', { on: { click: () => { m.close(); this.showStats(); } } }, 'Leaderboard'), h('span.spacer'), h('button.btn.primary', { on: { click: () => m.close() } }, 'Nice')] });
  }

  async showUsage() {
    const app = this.app;
    await app.refreshAccounts?.().catch?.(() => {});
    const today = this.use[day()] || {};
    const all = app.modelsCache?.all || await app.getModels?.().catch(() => []) || [];
    const benched = [...(app.router.cooldown?.entries?.() || [])].filter(([k, until]) => until > Date.now() && !k.startsWith('acct:'));
    const acctBench = [...(app.router.cooldown?.entries?.() || [])].filter(([k, until]) => until > Date.now() && k.startsWith('acct:'));
    const name = (k) => all.find((m) => keyOf(m) === k)?.name || k;
    const rows = Object.entries(today).sort((a, b) => (b[1].input + b[1].output) - (a[1].input + a[1].output));
    const max = Math.max(1, ...rows.map(([, e]) => e.input + e.output));
    const sec = (title, kids) => h('div.us-sec', h('div.us-title', title), kids);
    const accounts = Array.isArray(app.accounts) ? app.accounts : [];
    const body = h('div.modal-body',
      sec('Today', rows.length ? rows.map(([k, e]) => h('div.us-row',
        h('div.us-name', e.name || name(k), e.free ? h('span.in-free', 'free / plan') : null),
        h('div.us-meter', h('i', { style: { width: `${Math.round(((e.input + e.output) / max) * 100)}%` } })),
        h('div.us-num', `${fmtTok(e.input + e.output)} tok${e.cost && !e.free ? ` · $${e.cost.toFixed(2)}` : ''}`)))
        : h('div.help', 'Nothing used yet today.')),
      sec('Out right now', benched.length ? benched.map(([k, until]) => h('div.us-row',
        h('div.us-name', name(k)), h('div.us-meter.bad', h('i', { style: { width: '100%' } })), h('div.us-num', `back in ${fmtDur(until - Date.now())}`)))
        : h('div.help', 'Every model is available.')),
      sec('Accounts', accounts.some((a) => a.accounts?.length) ? accounts.flatMap((a) => { const prov = a.provider; return (a.accounts || []).map((acc) => {
        const b = acctBench.find(([k]) => k === `acct:${prov}:${acc.id}`);
        return h('div.us-row', h('div.us-name', `${prov} · ${acc.label || acc.id}`, a.active === acc.id ? h('span.in-free', 'in use') : null),
          h('div.us-meter' + (b ? '.bad' : '.ok'), h('i', { style: { width: '100%' } })), h('div.us-num', b ? `limited · back in ${fmtDur(b[1] - Date.now())}` : 'ready'));
      }); }) : h('div.help', 'One account per provider. Add more in Providers → Accounts to switch on limits.')),
      h('div.help', { style: { marginTop: '10px' } }, 'Providers don\'t report remaining quota, so Sway shows what it has seen: tokens used, limits hit and when each one resets.'));
    const m = modal({ title: 'Usage', subtitle: 'Tokens, limits and resets across all your models and accounts', body, wide: true,
      footer: [h('button.btn', { on: { click: () => { m.close(); this.showStats(); } } }, 'Brain stats'), h('span.spacer'), h('button.btn.primary', { on: { click: () => m.close() } }, 'Done')] });
  }
}
